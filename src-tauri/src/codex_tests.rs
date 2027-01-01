use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{fs, os::unix::fs::PermissionsExt, sync::Arc};
use tauri::ipc::Channel;
use tokio::{
    sync::mpsc,
    time::{sleep, timeout, Duration},
};

const WAIT: Duration = Duration::from_secs(6);
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

struct Fixture {
    _root: tempfile::TempDir,
    path: String,
    state: Arc<CodexState>,
}
impl Fixture {
    async fn new(mode: &str) -> Self {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("codex");
        fs::write(
            &path,
            format!(
                "#!/usr/bin/env python3\nMODE = {mode:?}\n{}",
                include_str!("fake_codex.py")
            ),
        )
        .unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        let f = Self {
            _root: root,
            path: path.to_string_lossy().into_owned(),
            state: Arc::default(),
        };
        f.connect().await.unwrap();
        f
    }
    async fn connect(&self) -> Result<WireConnection, WireError> {
        connect(&self.state, Some(self.path.clone())).await
    }
    fn calls(&self, method: &str) -> Vec<Value> {
        fs::read_to_string(format!("{}.calls", self.path))
            .unwrap()
            .lines()
            .filter_map(|s| serde_json::from_str::<Value>(s).ok())
            .filter(|v| v["method"].as_str().unwrap_or_default() == method)
            .collect()
    }
    async fn wait_for(&self, method: &str) -> Value {
        timeout(WAIT, async {
            loop {
                if let Some(msg) = self.calls(method).pop() {
                    return msg;
                }
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap()
    }
    async fn request(&self, scenario: &str) -> Result<WireResult, WireError> {
        timeout(WAIT, run(&self.state, turn(scenario), channel().0))
            .await
            .unwrap()
    }
    fn spawn(
        &self,
        id: &str,
    ) -> (
        mpsc::UnboundedReceiver<Value>,
        tokio::task::JoinHandle<Result<WireResult, WireError>>,
    ) {
        let (events, rx) = channel();
        let state = self.state.clone();
        let request = turn(id);
        (
            rx,
            tokio::spawn(async move { timeout(WAIT, run(&state, request, events)).await.unwrap() }),
        )
    }
    async fn reply(&self, id: &str, call: &str, content: Value) -> Result<(), WireError> {
        let value = serde_json::from_value(json!({"ok":true,"content":content})).unwrap();
        answer(&self.state, id.into(), call.into(), value).await
    }
}

fn channel() -> (Channel<WireEvent>, mpsc::UnboundedReceiver<Value>) {
    let (send, rx) = mpsc::unbounded_channel();
    (
        Channel::new(move |body| {
            let _ = send.send(body.deserialize::<Value>().unwrap());
            Ok(())
        }),
        rx,
    )
}
fn turn(id: &str) -> WireTurn {
    serde_json::from_value(json!({
        "id":id,"model":"local","effort":"low","instructions":id,
        "input":[{"type":"text","text":id},{"type":"image","url":PNG}],
        "tools":[{"name":"lookup","description":"test","parameters":{"type":"object"}},
                 {"name":"picture","description":"test","parameters":{}}],
        "images":matches!(id,"pictures"|"bad-image"|"image-quota"),
        "schema":{"type":"object"},"minutes":1
    }))
    .unwrap()
}
fn text(s: &str) -> Value {
    json!([{"type":"text","text":s}])
}

#[tokio::test]
async fn connection_filters_routes_and_exposes_only_wire_fields() {
    let f = Fixture::new("normal").await;
    let c = serde_json::to_value(f.connect().await.unwrap()).unwrap();
    assert_eq!(
        c["models"],
        json!([{"id":"local","name":"Local","isDefault":true,"efforts":["low"]}])
    );
    assert_eq!(c["imageGeneration"], true);
    assert_eq!(
        c["rateLimits"],
        json!([{"name":"main","primary":{"usedPercent":12.0,"resetsAt":null,"windowDurationMins":null},"secondary":null}])
    );
    assert!(!c.to_string().contains("fixture-private"));
    assert_eq!(
        f.calls("initialize")[0]["params"]["clientInfo"]["version"],
        env!("CARGO_PKG_VERSION")
    );
}

#[tokio::test]
async fn login_refresh_cancel_and_logout_reuse_one_process() {
    let f = Fixture::new("login").await;
    assert_eq!(f.request("plain").await.unwrap_err().code, "notSignedIn");
    let id = login(&f.state).await.unwrap().login_id;
    assert_eq!(
        f.connect().await.unwrap().account_type.as_deref(),
        Some("chatgpt")
    );
    cancel_login(&f.state, id).await.unwrap();
    assert_eq!(
        f.calls("account/login/cancel")[0]["params"]["loginId"],
        "login"
    );
    logout(&f.state).await.unwrap();
    assert_eq!(f.request("plain").await.unwrap_err().code, "notSignedIn");
    assert_eq!(f.calls("initialize").len(), 1);
    assert!(f.calls("turn/start").is_empty());
}

#[tokio::test]
async fn rejects_non_subscription_accounts_unsafe_urls_and_failed_login() {
    let f = Fixture::new("api").await;
    assert_eq!(f.request("plain").await.unwrap_err().code, "notSignedIn");
    assert!(f.calls("thread/start").is_empty());
    let f = Fixture::new("url").await;
    assert_eq!(login(&f.state).await.err().unwrap().code, "loginFailed");
    let f = Fixture::new("fail").await;
    login(&f.state).await.unwrap();
    let error = f.connect().await.err().unwrap();
    assert_eq!(error.code, "loginFailed");
    assert!(!serde_json::to_string(&error)
        .unwrap()
        .contains("fixture-private"));
}

#[tokio::test]
async fn routes_tools_and_images_and_streams_only_the_final_answer() {
    let f = Fixture::new("normal").await;
    let (mut events, task) = f.spawn("tools");
    assert_eq!(
        events.recv().await.unwrap(),
        json!({"type":"tool","call":"first","name":"lookup","arguments":{"key":"tools"}})
    );
    f.reply("tools", "first", text("one")).await.unwrap();
    assert_eq!(events.recv().await.unwrap()["name"], "picture");
    f.reply("tools", "second", json!([{"type":"image","url":PNG}]))
        .await
        .unwrap();
    let result = task.await.unwrap().unwrap();
    assert_eq!(
        events.recv().await.unwrap(),
        json!({"type":"text","delta":"do"})
    );
    assert_eq!(
        events.recv().await.unwrap(),
        json!({"type":"text","delta":"ne"})
    );
    assert!(events.recv().await.is_none());
    assert_eq!(result.text, "done");
    assert_eq!(
        result.usage,
        Some(json!({"inputTokens":3,"outputTokens":2,"totalTokens":5}))
    );
    let replies = f.calls("");
    assert_eq!(
        replies[0]["result"],
        json!({"success":true,"contentItems":[{"type":"inputText","text":"one"}]})
    );
    assert_eq!(
        replies[1]["result"],
        json!({"success":true,"contentItems":[{"type":"inputImage","imageUrl":PNG}]})
    );
    let start = &f.calls("thread/start")[0]["params"];
    assert_eq!(start["baseInstructions"], "tools");
    assert_eq!(
        start["dynamicTools"][0],
        json!({"type":"function","name":"lookup","description":"test","inputSchema":{"type":"object"}})
    );
    assert_eq!(start["config"]["features"]["image_generation"], false);
    let submitted = &f.calls("turn/start")[0]["params"];
    assert_eq!(
        submitted["input"],
        serde_json::to_value(turn("tools").input).unwrap()
    );
    assert_eq!(submitted["effort"], "low");
    assert_eq!(submitted["outputSchema"], json!({"type":"object"}));
}

#[tokio::test]
async fn four_turns_share_call_ids_but_never_answers_or_interrupts() {
    let f = Fixture::new("normal").await;
    let other = Fixture::new("normal").await;
    let mut tasks = Vec::new();
    for id in ["left", "right", "third", "fourth"] {
        let (mut rx, task) = f.spawn(id);
        let event = rx.recv().await.unwrap();
        assert_eq!(event["call"], "shared");
        assert_eq!(event["arguments"]["key"], id);
        tasks.push(task);
    }
    assert_eq!(f.request("fifth").await.unwrap_err().code, "busy");
    assert_eq!(logout(&f.state).await.unwrap_err().code, "busy");
    assert_eq!(
        connect(&f.state, Some(other.path.clone()))
            .await
            .err()
            .unwrap()
            .code,
        "busy"
    );
    f.connect().await.unwrap();
    cancel(&f.state, "fourth".into()).unwrap();
    assert_eq!(
        timeout(Duration::from_secs(1), tasks.pop().unwrap())
            .await
            .unwrap()
            .unwrap()
            .unwrap_err()
            .code,
        "cancelled"
    );
    for (id, value) in [("third", "3"), ("right", "2"), ("left", "1")] {
        f.reply(id, "shared", text(value)).await.unwrap();
        assert_eq!(
            tasks.pop().unwrap().await.unwrap().unwrap().text,
            format!("{id}-{value}")
        );
    }
    assert_eq!(f.calls("turn/interrupt").len(), 1);
    assert_eq!(f.calls("turn/interrupt")[0]["params"]["threadId"], "4");
    assert_eq!(f.calls("initialize").len(), 1);
    assert_eq!(
        f.request("again").await.unwrap().usage,
        Some(json!({"inputTokens":null,"outputTokens":7,"totalTokens":null}))
    );
}

#[tokio::test]
async fn refuses_unoffered_tools_and_approvals_without_events() {
    let f = Fixture::new("normal").await;
    let (mut rx, task) = f.spawn("denied");
    assert_eq!(task.await.unwrap().unwrap().text, "denied");
    assert!(rx.recv().await.is_none());
    assert_eq!(f.calls("").len(), 2);
}

#[tokio::test]
async fn emits_four_distinct_images_including_deferred_results_and_keeps_running() {
    let f = Fixture::new("normal").await;
    f.request("plain").await.unwrap();
    let (mut rx, task) = f.spawn("pictures");
    assert_eq!(task.await.unwrap().unwrap().text, "after");
    let mut images = Vec::new();
    while let Some(event) = rx.recv().await {
        images.push(event)
    }
    assert_eq!(
        images,
        vec![json!({"type":"image","data":PNG.split_once(',').unwrap().1}); 4]
    );
    assert_eq!(f.calls("thread/images/read").len(), 1);
    assert_eq!(f.calls("initialize").len(), 1);
    assert_eq!(
        f.calls("thread/start")[1]["params"]["config"]["features"]["image_generation"],
        true
    );
    assert!(f.calls("turn/interrupt").is_empty());
}

#[tokio::test]
async fn errors_are_sanitized_and_use_wire_codes() {
    assert_eq!(
        run(&CodexState::default(), turn("plain"), channel().0)
            .await
            .unwrap_err()
            .code,
        "notConnected"
    );
    let f = Fixture::new("normal").await;
    for (scenario, code) in [
        ("usageLimitExceeded", "quota"),
        ("rateLimitExceeded", "quota"),
        ("unauthorized", "notSignedIn"),
        ("other", "failed"),
        ("rejected", "rejected"),
        ("image-quota", "quota"),
        ("bad-image", "invalidImage"),
    ] {
        let error = f.request(scenario).await.unwrap_err();
        assert_eq!(error.code, code);
        let data = serde_json::to_value(error).unwrap();
        assert_eq!(data.as_object().unwrap().len(), 2);
        assert!(!data.to_string().contains("fixture-private"));
    }
}

#[tokio::test]
async fn late_start_still_interrupts_after_cancellation() {
    let f = Fixture::new("normal").await;
    let (_, task) = f.spawn("slow");
    f.wait_for("turn/start").await;
    cancel(&f.state, "slow".into()).unwrap();
    assert_eq!(task.await.unwrap().unwrap_err().code, "cancelled");
    assert_eq!(
        f.wait_for("turn/interrupt").await["params"]["turnId"],
        "turn-1"
    );
}

#[tokio::test]
async fn tool_timeout_sends_failure_but_turn_timeout_interrupts() {
    let f = Fixture::new("normal").await;
    let result = turn::run_with_limits(
        &f.state,
        turn("expire"),
        channel().0,
        WAIT,
        Duration::from_millis(50),
    )
    .await
    .unwrap();
    assert_eq!(result.text, "expired");
    let err = turn::run_with_limits(
        &f.state,
        turn("wait"),
        channel().0,
        Duration::from_millis(300),
        WAIT,
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "timeout");
    assert_eq!(
        f.wait_for("turn/interrupt").await["params"]["turnId"],
        "turn-2"
    );
    assert_eq!(f.calls("turn/interrupt").len(), 1);
}

#[tokio::test]
async fn failed_reader_drops_pending_requests_and_restarts_without_replay() {
    let f = Fixture::new("normal").await;
    for scenario in ["die", "oversized"] {
        let client = f.state.client().await.unwrap();
        let waiting = tokio::spawn(async move { client.call("unanswered", json!({})).await });
        let error = f.request(scenario).await.unwrap_err();
        assert_eq!(error.code, "disconnected");
        assert_eq!(
            timeout(WAIT, waiting)
                .await
                .unwrap()
                .unwrap()
                .unwrap_err()
                .code,
            "disconnected"
        );
        assert_eq!(f.request("next").await.unwrap().text, "next");
    }
    assert_eq!(f.calls("initialize").len(), 3);
    assert_eq!(f.calls("turn/start").len(), 4);
}

#[tokio::test]
async fn stalled_writer_kills_the_process_and_the_next_run_recovers() {
    let f = Fixture::new("normal").await;
    let (mut rx, task) = f.spawn("stuck");
    rx.recv().await.unwrap();
    f.reply("stuck", "shared", text(&"x".repeat(400_000)))
        .await
        .unwrap();
    assert_eq!(task.await.unwrap().unwrap_err().code, "disconnected");
    f.request("next").await.unwrap();
    assert_eq!(f.calls("initialize").len(), 2);
}

#[tokio::test]
async fn validates_input_and_answer_bytes_before_sending_and_allows_corrected_answers() {
    let f = Fixture::new("normal").await;
    let (mut rx, task) = f.spawn("left");
    rx.recv().await.unwrap();
    for (content, code) in [
        (
            json!([{"type":"text","text":"中".repeat(133_333)},{"type":"text","text":"ab"}]),
            "invalidInput",
        ),
        (
            json!([{"type":"image","url":"file:///tmp/image.png"}]),
            "invalidImage",
        ),
        (
            json!([{"type":"image","url":PNG.replace("png","jpeg")}]),
            "invalidImage",
        ),
        (
            json!(vec![json!({"type":"image","url":PNG}); 7]),
            "invalidImage",
        ),
    ] {
        let mut t = turn("invalid");
        t.input = serde_json::from_value(content.clone()).unwrap();
        assert_eq!(run(&f.state, t, channel().0).await.unwrap_err().code, code);
        assert_eq!(
            f.reply("left", "shared", content).await.unwrap_err().code,
            code
        );
    }
    assert_eq!(f.calls("thread/start").len(), 1);
    assert!(f.calls("").is_empty());
    f.reply("left", "shared", text("ok")).await.unwrap();
    assert_eq!(task.await.unwrap().unwrap().text, "left-ok");
}

#[test]
fn accepts_six_images_and_checks_the_decoded_jpeg_boundary() {
    let mut bytes = vec![255; 8 * 1024 * 1024];
    bytes[1] = 216;
    assert!(wire::image_mime(&STANDARD.encode(&bytes)).is_ok());
    bytes.push(0);
    assert_eq!(
        wire::image_mime(&STANDARD.encode(bytes)).unwrap_err().code,
        "invalidImage"
    );
    let six = serde_json::from_value::<Vec<wire::WireContent>>(json!(vec![
        json!({"type":"image","url":PNG});
        6
    ]))
    .unwrap();
    assert!(wire::validate(&six).is_ok());
}

#[tokio::test]
async fn parallel_calls_in_one_turn_accept_reversed_answers_only_once() {
    let f = Fixture::new("normal").await;
    let (mut events, task) = f.spawn("parallel");
    for call in ["first", "second"] {
        assert_eq!(events.recv().await.unwrap()["call"], call);
    }
    let response = serde_json::from_value(json!({"ok":false,"content":text("second")})).unwrap();
    answer(&f.state, "parallel".into(), "second".into(), response)
        .await
        .unwrap();
    assert_eq!(
        f.reply("parallel", "second", text("duplicate"))
            .await
            .unwrap_err()
            .code,
        "invalidInput"
    );
    f.reply("parallel", "first", text("first")).await.unwrap();
    assert_eq!(task.await.unwrap().unwrap().text, "both");
}

#[tokio::test]
async fn deadline_includes_waiting_for_the_connection() {
    let f = Fixture::new("normal").await;
    let _refresh = f.state.current.lock().await;
    let result = timeout(
        WAIT,
        turn::run_with_limits(
            &f.state,
            turn("plain"),
            channel().0,
            Duration::from_millis(50),
            WAIT,
        ),
    )
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().code, "timeout");
    assert!(f.calls("turn/start").is_empty());
}
