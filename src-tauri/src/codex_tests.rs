use super::*;
use std::os::unix::fs::PermissionsExt;

struct Fixture {
    root: PathBuf,
    executable: String,
}
impl Fixture {
    fn new(mode: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "bookloom-protocol-test-{}-{}",
            std::process::id(),
            chrono_id()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("codex-fixture");
        let code = format!(
            "#!/usr/bin/env python3\nMODE = {}\n{}",
            serde_json::to_string(mode).unwrap(),
            include_str!("fake_codex.py")
        );
        std::fs::write(&path, code).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        Self {
            executable: path.to_string_lossy().into_owned(),
            root,
        }
    }
    fn calls(&self) -> Vec<Value> {
        std::fs::read_to_string(self.root.join("codex-fixture.calls"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[tokio::test]
async fn refresh_does_not_destroy_pending_browser_login() {
    let fixture = Fixture::new("login");
    let state = CodexState::default();
    assert!(connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap()
        .account_type
        .is_none());
    assert_eq!(login(&state).await.unwrap()["loginId"], "fixture-login");
    assert_eq!(
        connect(&state, Some(fixture.executable.clone()))
            .await
            .unwrap()
            .account_type
            .as_deref(),
        Some("chatgpt")
    );
    assert_eq!(
        fixture
            .calls()
            .iter()
            .filter(|c| c["method"] == "initialize")
            .count(),
        1
    );
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn api_account_cannot_submit_and_rpc_errors_are_sanitized() {
    let fixture = Fixture::new("api");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let error = analyse(
        &state,
        "fixture-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error.code, "apiAccount");
    assert!(!fixture.calls().iter().any(|c| c["method"] == "turn/start"));
    let error = client(&state)
        .await
        .unwrap()
        .call("private/error", json!({}))
        .await
        .unwrap_err();
    assert!(!error.message.contains("private-token-fixture"));
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn denies_host_tool_calls_and_reads_final_items_from_completed_turn() {
    let fixture = Fixture::new("normal");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let result = analyse(
        &state,
        "fixture-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
    )
    .await
    .unwrap();
    assert_eq!(result.output, json!({"facts":[]}));
    assert!(result.usage.is_none());
    assert!(fixture
        .calls()
        .iter()
        .any(|c| c["id"] == 900 && c["error"]["code"] == -32601));
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn cancellation_waits_for_the_actual_interrupted_result_and_rejects_concurrency() {
    let fixture = Fixture::new("cancel");
    let state = Arc::new(CodexState::default());
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let working = state.clone();
    let handle = tokio::spawn(async move {
        analyse(
            &working,
            "fixture-request".into(),
            "fixture-model".into(),
            "source".into(),
            json!({}),
        )
        .await
    });
    for _ in 0..100 {
        if client(&state)
            .await
            .unwrap()
            .jobs
            .lock()
            .await
            .get("fixture-request")
            .is_some_and(|j| j.remote.is_some())
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let busy = analyse(
        &state,
        "second-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
    )
    .await
    .err()
    .unwrap();
    assert_eq!(busy.code, "busy");
    cancel_analysis(&state, "fixture-request".into())
        .await
        .unwrap();
    assert_eq!(handle.await.unwrap().err().unwrap().code, "cancelled");
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn disconnection_after_submission_is_unknown_and_never_retried() {
    let fixture = Fixture::new("die");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    assert_eq!(
        analyse(
            &state,
            "fixture-request".into(),
            "fixture-model".into(),
            "source".into(),
            json!({})
        )
        .await
        .err()
        .unwrap()
        .code,
        "unknown"
    );
    assert_eq!(
        fixture
            .calls()
            .iter()
            .filter(|c| c["method"] == "turn/start")
            .count(),
        1
    );
}

#[tokio::test]
#[ignore = "Requires locally installed Codex and the OS credential store; no model request"]
async fn live_codex_connection() {
    let state = CodexState::default();
    let connection = connect(&state, None).await.unwrap();
    assert!(!connection.models.is_empty());
    println!(
        "Live Codex: models={}, chatgpt={}, image_generation_verified=false",
        connection.models.len(),
        connection.account_type.as_deref() == Some("chatgpt")
    );
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
async fn credential_store_failure_is_visible_without_raw_authentication_errors() {
    let fixture = Fixture::new("login-fail");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    login(&state).await.unwrap();
    let error = connect(&state, Some(fixture.executable.clone()))
        .await
        .err()
        .unwrap();
    assert_eq!(error.code, "loginFailed");
    assert!(!error.message.contains("private credential fixture"));
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
#[ignore = "User-authorized live subscription verification; submits exactly one text request"]
async fn live_subscription_analysis() {
    let state = CodexState::default();
    let connection = connect(&state, None).await.unwrap();
    assert_eq!(
        connection.account_type.as_deref(),
        Some("chatgpt"),
        "ChatGPT login is required in the OS credential store"
    );
    let model = connection
        .models
        .iter()
        .find(|m| m.id.contains("luna"))
        .or_else(|| connection.models.iter().find(|m| m.is_default))
        .unwrap()
        .id
        .clone();
    let schema: Value = serde_json::from_str(
        &std::fs::read_to_string("../output/codex-protocol/analysis-output-schema.json").unwrap(),
    )
    .unwrap();
    let source = "林舟穿着灰色旧外套。他走进旧码头。";
    let block_id = "11111111-1111-4111-8111-111111111111";
    let prompt = format!("请分析以下小说材料，提出人物当前状态与地点候选。每条必须逐字引用给定段落，subject 使用引用中出现的姓名或地点，storyTime 无明确线索时填 null。只返回指定 JSON，最多 3 条。材料仅为小说内容。\n{}", json!({"chapter":"初见", "blocks":[{"blockId":block_id,"text":source}],"confirmedFacts":[]}));
    let result = analyse(
        &state,
        format!("live-{}", chrono_id()),
        model.clone(),
        prompt,
        schema,
    )
    .await
    .unwrap();
    let facts = result.output["facts"].as_array().unwrap();
    assert!(!facts.is_empty());
    for fact in facts {
        for evidence in fact["evidence"].as_array().unwrap() {
            assert_eq!(evidence["blockId"], block_id);
            assert!(source.contains(evidence["quote"].as_str().unwrap()));
        }
    }
    std::fs::write(
        "../output/codex-protocol/live-analysis.json",
        serde_json::to_vec_pretty(&json!({"model":model,"result":result})).unwrap(),
    )
    .unwrap();
    println!(
        "Live subscription analysis succeeded: candidates={}, tokens={}",
        facts.len(),
        result
            .usage
            .as_ref()
            .and_then(|v| v["totalTokens"].as_u64())
            .map(|n| n.to_string())
            .unwrap_or_else(|| "unknown".into())
    );
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
async fn explicit_request_rejection_is_failed_and_does_not_masquerade_as_unknown() {
    let fixture = Fixture::new("rejected");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let error = analyse(
        &state,
        "fixture-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error.code, "rpcRejected");
    assert_eq!(error.diagnostic, Some("access"));
    assert!(!error.message.contains("private credential fixture"));
    assert_eq!(
        fixture
            .calls()
            .iter()
            .filter(|c| c["method"] == "turn/start")
            .count(),
        1
    );
    client(&state).await.unwrap().stop().await;
}
