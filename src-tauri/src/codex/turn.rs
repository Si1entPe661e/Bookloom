use super::{
    output::{emit, Output},
    wire::validate,
    Client, WireAnswer, WireError, WireEvent, WireResult, WireTurn,
};
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::ipc::Channel;
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::{sleep_until, Duration, Instant},
};

const TOOL_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Default)]
pub struct CodexState {
    pub(super) current: tokio::sync::Mutex<Option<Arc<Client>>>,
    jobs: Mutex<HashMap<String, Job>>,
}

struct Job {
    cancel: Option<oneshot::Sender<()>>,
    answers: mpsc::UnboundedSender<Answer>,
}

struct Answer {
    call: String,
    value: WireAnswer,
    accepted: oneshot::Sender<Result<(), WireError>>,
}

impl CodexState {
    pub(super) fn require_idle(&self) -> Result<(), WireError> {
        if self.jobs.lock().unwrap().is_empty() {
            Ok(())
        } else {
            Err(WireError::busy())
        }
    }
}

pub fn cancel(state: &CodexState, turn: String) -> Result<(), WireError> {
    if let Some(job) = state.jobs.lock().unwrap().get_mut(&turn) {
        if let Some(cancel) = job.cancel.take() {
            let _ = cancel.send(());
        }
    }
    Ok(())
}

pub async fn answer(
    state: &CodexState,
    turn: String,
    call: String,
    value: WireAnswer,
) -> Result<(), WireError> {
    validate(&value.content)?;
    let (accepted, result) = oneshot::channel();
    state
        .jobs
        .lock()
        .unwrap()
        .get(&turn)
        .ok_or_else(WireError::invalid)?
        .answers
        .send(Answer {
            call,
            value,
            accepted,
        })
        .map_err(|_| WireError::cancelled())?;
    result.await.map_err(|_| WireError::cancelled())?
}

pub async fn run(
    state: &CodexState,
    turn: WireTurn,
    events: Channel<WireEvent>,
) -> Result<WireResult, WireError> {
    let limit = Duration::from_secs_f64(turn.minutes.clamp(1., 30.) * 60.);
    run_with_limits(state, turn, events, limit, TOOL_TIMEOUT).await
}

pub(super) async fn run_with_limits(
    state: &CodexState,
    turn: WireTurn,
    events: Channel<WireEvent>,
    limit: Duration,
    tool_limit: Duration,
) -> Result<WireResult, WireError> {
    let deadline = Instant::now() + limit;
    if turn.id.is_empty()
        || turn.model.is_empty()
        || turn.model.contains('/')
        || turn.input.is_empty()
    {
        return Err(WireError::invalid());
    }
    let (cancel, cancelled) = oneshot::channel();
    let (answers, receive) = mpsc::unbounded_channel();
    {
        let mut jobs = state.jobs.lock().unwrap();
        if jobs.len() >= 4 || jobs.contains_key(&turn.id) {
            return Err(WireError::busy());
        }
        jobs.insert(
            turn.id.clone(),
            Job {
                cancel: Some(cancel),
                answers,
            },
        );
    }
    let _registration = Registration(state, &turn.id);
    validate(&turn.input)?;
    tokio::select! {
        biased;
        _ = cancelled => Err(WireError::cancelled()),
        _ = sleep_until(deadline) => Err(WireError::timeout()),
        result = async {
            let client = state.client().await?;
            execute(client,&turn,events,receive,tool_limit).await
        } => result,
    }
}

struct Registration<'a>(&'a CodexState, &'a str);
impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.0.jobs.lock().unwrap().remove(self.1);
    }
}

async fn thread(client: &Client, turn: &WireTurn) -> Result<String, WireError> {
    let account = client
        .call("account/read", json!({"refreshToken":false}))
        .await?;
    if account["account"]["type"] != "chatgpt" {
        return Err(WireError::sign_in());
    }
    let config = client
        .call("config/read", json!({"includeLayers":false}))
        .await?;
    let servers = config["config"]["mcp_servers"]
        .as_object()
        .into_iter()
        .flat_map(|s| s.keys())
        .map(|name| (name.clone(), json!({"enabled":false})))
        .collect::<Map<_, _>>();
    let tools: Vec<_> = turn.tools.iter().map(|tool| json!({
        "type":"function", "name":tool.name, "description":tool.description, "inputSchema":tool.parameters
    })).collect();
    let result = client.call("thread/start",json!({
        "model": turn.model, "modelProvider":"openai", "allowProviderModelFallback":false,
        "cwd":client.directory, "ephemeral":true, "approvalPolicy":"never", "environments":[],
        "permissions":"bookloom_analysis",
        "config":{
            "mcp_servers": servers, "features":{"image_generation":turn.images},
            "web_search":"disabled", "default_permissions":"bookloom_analysis",
            "permissions":{"bookloom_analysis":{
                "filesystem":{":minimal":"read",client.directory.to_string_lossy().to_string():"read"},
                "network":{"enabled":false}
            }}
        },
        "baseInstructions":turn.instructions, "dynamicTools":tools
    })).await?;
    result["thread"]["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(WireError::disconnected)
}

struct Remote {
    client: Arc<Client>,
    thread: String,
    starting: Option<JoinHandle<Result<Value, WireError>>>,
    active: Option<String>,
    calls: HashMap<String, PendingCall>,
}

struct PendingCall {
    id: Value,
    expires: Instant,
}

impl Drop for Remote {
    fn drop(&mut self) {
        self.client.threads.lock().unwrap().remove(&self.thread);
        let client = self.client.clone();
        let thread = self.thread.clone();
        let finish = move |turn: Option<String>| {
            if let Some(id) = turn {
                client.cleanup("turn/interrupt", json!({"threadId":thread,"turnId":id}));
            }
            client.cleanup("thread/unsubscribe", json!({"threadId":thread}));
        };
        if let Some(starting) = self.starting.take() {
            // Cancellation can win before turn/start tells us which turn to interrupt.
            tokio::spawn(async move {
                let id = starting
                    .await
                    .ok()
                    .and_then(Result::ok)
                    .and_then(|r| r["turn"]["id"].as_str().map(str::to_owned));
                finish(id);
            });
        } else {
            finish(self.active.take());
        }
        for call in self.calls.values() {
            self.client.refuse(&call.id);
        }
    }
}

async fn execute(
    client: Arc<Client>,
    turn: &WireTurn,
    events: Channel<WireEvent>,
    mut answers: mpsc::UnboundedReceiver<Answer>,
    tool_limit: Duration,
) -> Result<WireResult, WireError> {
    let thread = thread(&client, turn).await?;
    let (sender, mut messages) = mpsc::unbounded_channel();
    client
        .threads
        .lock()
        .unwrap()
        .insert(thread.clone(), sender);
    let mut params =
        json!({"threadId":thread,"input":turn.input,"outputSchema":turn.schema,"environments":[]});
    if let Some(effort) = &turn.effort {
        params["effort"] = json!(effort);
    }
    let caller = client.clone();
    let mut remote = Remote {
        client,
        thread,
        calls: HashMap::new(),
        active: None,
        starting: Some(tokio::spawn(async move {
            caller.call("turn/start", params).await
        })),
    };
    let started = remote.starting.as_mut().unwrap().await;
    remote.starting.take();
    let start = started.map_err(|_| WireError::disconnected())??;
    let id = start["turn"]["id"]
        .as_str()
        .ok_or_else(WireError::disconnected)?;
    remote.active = Some(id.into());
    let mut output = Output::new(&remote.client, &remote.thread, id, turn.images, &events);

    loop {
        tokio::select! {
            biased;
            key = expired(&remote.calls) => {
                let call = remote.calls.remove(&key).unwrap();
                remote.client.send(json!({"id":call.id,"result":{
                    "success":false,"contentItems":[{"type":"inputText","text":"Tool timed out."}]
                }}))?;
            }
            Some(answer) = answers.recv() => {
                let result = match remote.calls.remove(&answer.call) {
                    Some(call) => remote.client.send(answer.value.response(call.id)),
                    None => Err(WireError::invalid()),
                };
                let _ = answer.accepted.send(result);
            }
            message = messages.recv() => {
                let message = message.ok_or_else(WireError::disconnected)?;
                let p = &message["params"];
                if message.get("id").is_some() {
                    forward(&remote.client, &mut remote.calls, &message, turn, id, &events, tool_limit)?;
                } else if message["method"] == "turn/completed" && p["turn"]["id"] == id {
                    remote.active = None;
                    return output.finish(&p["turn"]).await;
                } else if p["turnId"].is_null() || p["turnId"] == id {
                    output.receive(message["method"].as_str().unwrap_or_default(),p).await?;
                }
            }
        }
    }
}

async fn expired(calls: &HashMap<String, PendingCall>) -> String {
    let Some((key, call)) = calls.iter().min_by_key(|(_, call)| call.expires) else {
        return std::future::pending().await;
    };
    sleep_until(call.expires).await;
    key.clone()
}

fn forward(
    client: &Client,
    calls: &mut HashMap<String, PendingCall>,
    message: &Value,
    turn: &WireTurn,
    id: &str,
    events: &Channel<WireEvent>,
    limit: Duration,
) -> Result<(), WireError> {
    let p = &message["params"];
    let name = p["tool"].as_str().unwrap_or_default();
    let call = p["callId"].as_str().unwrap_or_default();
    if p["turnId"] != id
        || !p["namespace"].is_null()
        || call.is_empty()
        || calls.contains_key(call)
        || !turn.tools.iter().any(|tool| tool.name == name)
    {
        client.refuse(&message["id"]);
        return Ok(());
    }
    calls.insert(
        call.to_owned(),
        PendingCall {
            id: message["id"].clone(),
            expires: Instant::now() + limit,
        },
    );
    emit(
        events,
        WireEvent::Tool {
            call: call.into(),
            name: name.into(),
            arguments: p["arguments"].clone(),
        },
    )
}
