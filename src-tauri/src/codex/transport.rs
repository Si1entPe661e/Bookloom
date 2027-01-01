use super::{chrono_id, executable, WireError};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot},
    time::{timeout, Duration},
};

const RPC_TIMEOUT: Duration = Duration::from_secs(30);
const WRITE_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 10 });
const MAX_FRAME: u64 = 32 * 1024 * 1024;
const DISABLED_FEATURES: &[&str] = &[
    "shell_tool",
    "unified_exec",
    "code_mode",
    "apps",
    "plugins",
    "hooks",
    "browser_use",
    "computer_use",
    "multi_agent",
    "view_image",
    "sleep_tool",
    "request_permissions_tool",
];
type Reply = oneshot::Sender<Result<Value, WireError>>;

pub(super) struct Client {
    outbound: mpsc::UnboundedSender<Value>,
    child: Mutex<Child>,
    alive: AtomicBool,
    pending: Mutex<HashMap<u64, Reply>>,
    pub threads: Mutex<HashMap<String, mpsc::UnboundedSender<Value>>>,
    next_id: AtomicU64,
    pub path: String,
    pub directory: PathBuf,
    pub login_result: Mutex<Option<bool>>,
}

impl Client {
    pub async fn start(path: String) -> Result<Arc<Self>, WireError> {
        let directory = std::env::temp_dir().join(format!(
            "bookloom-codex-{}-{}",
            std::process::id(),
            chrono_id()
        ));
        std::fs::create_dir(&directory).map_err(|_| WireError::disconnected())?;
        let mut command = Command::new(&path);
        command
            .args([
                "app-server",
                "--listen",
                "stdio://",
                "-c",
                "cli_auth_credentials_store=\"keyring\"",
                "-c",
                "model_provider=\"openai\"",
                "-c",
                "analytics.enabled=false",
            ])
            .current_dir(&directory)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        for feature in DISABLED_FEATURES {
            command.args(["--disable", feature]);
        }
        command.args(["--enable", "code_mode_host", "--enable", "image_generation"]);
        command.env_remove("CODEX_API_KEY");
        for (key, _) in std::env::vars_os() {
            if key
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("OPENAI_")
            {
                command.env_remove(key);
            }
        }
        if let Some(value) = executable::path_for(Path::new(&path)) {
            command.env("PATH", value);
        }
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command.spawn().map_err(|_| {
            let _ = std::fs::remove_dir(&directory);
            WireError::new("notInstalled", "无法启动 Codex CLI，请检查可执行文件。")
        })?;
        let mut stdin = child.stdin.take().ok_or_else(WireError::disconnected)?;
        let stdout = child.stdout.take().ok_or_else(WireError::disconnected)?;
        let (outbound, mut messages) = mpsc::unbounded_channel();
        let client = Arc::new(Self {
            outbound,
            child: Mutex::new(child),
            alive: AtomicBool::new(true),
            pending: Mutex::default(),
            threads: Mutex::default(),
            next_id: AtomicU64::new(1),
            path,
            directory,
            login_result: Mutex::new(None),
        });

        // A cancelled caller must never leave half a JSON line on the shared pipe.
        let weak = Arc::downgrade(&client);
        tokio::spawn(async move {
            while let Some(message) = messages.recv().await {
                let mut line = message.to_string().into_bytes();
                line.push(b'\n');
                if !matches!(
                    timeout(WRITE_TIMEOUT, stdin.write_all(&line)).await,
                    Ok(Ok(()))
                ) {
                    if let Some(client) = weak.upgrade() {
                        client.stop();
                    }
                    break;
                }
            }
        });
        let weak = Arc::downgrade(&client);
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut frame = Vec::new();
                let read = (&mut reader)
                    .take(MAX_FRAME + 1)
                    .read_until(b'\n', &mut frame)
                    .await;
                if !matches!(read, Ok(n) if n > 0 && n <= MAX_FRAME as usize) {
                    break;
                }
                let Some(client) = weak.upgrade() else { return };
                if let Ok(message) = serde_json::from_slice(&frame) {
                    client.dispatch(message);
                }
            }
            if let Some(client) = weak.upgrade() {
                client.stop();
            }
        });
        client.call("initialize", json!({
            "clientInfo": {"name":"bookloom","title":"Bookloom","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":true}
        })).await?;
        client.send(json!({"method":"initialized","params":{}}))?;
        Ok(client)
    }

    fn dispatch(&self, mut message: Value) {
        let Some(method) = message["method"].as_str() else {
            if let Some(id) = message["id"].as_u64() {
                if let Some(reply) = self.pending.lock().unwrap().remove(&id) {
                    let result = if message.get("error").is_some() {
                        Err(WireError::rpc(&message["error"]))
                    } else {
                        Ok(message["result"].take())
                    };
                    let _ = reply.send(result);
                }
            }
            return;
        };
        let request = message.get("id");
        if request.is_none() && method == "account/login/completed" {
            *self.login_result.lock().unwrap() = message["params"]["success"].as_bool();
            return;
        }
        let thread = message["params"]["threadId"].as_str();
        if request.is_none() || method == "item/tool/call" {
            let threads = self.threads.lock().unwrap();
            if let Some(sender) = thread.and_then(|id| threads.get(id)) {
                if !sender.is_closed() {
                    let _ = sender.send(message);
                    return;
                }
            }
        }
        if let Some(id) = request {
            self.refuse(id);
        }
    }

    pub fn refuse(&self, id: &Value) {
        let _ = self.send(json!({"id":id,"error":{"code":-32601,"message":"Tool unavailable."}}));
    }

    pub fn send(&self, message: Value) -> Result<(), WireError> {
        if !self.alive.load(Ordering::Acquire) {
            return Err(WireError::disconnected());
        }
        self.outbound
            .send(message)
            .map_err(|_| WireError::disconnected())
    }

    // Cleanup requests do not need a reply. An already finished turn may never
    // acknowledge an interrupt.
    pub fn cleanup(&self, method: &str, params: Value) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let _ = self.send(json!({"id":id,"method":method,"params":params}));
    }

    pub async fn call(&self, method: &str, params: Value) -> Result<Value, WireError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, sender);
        let _pending = Pending(self, id);
        self.send(json!({"id":id,"method":method,"params":params}))?;
        timeout(RPC_TIMEOUT, receiver)
            .await
            .map_err(|_| WireError::timeout())?
            .map_err(|_| WireError::disconnected())?
    }

    pub fn usable(&self) -> bool {
        self.alive.load(Ordering::Acquire)
            && matches!(self.child.lock().unwrap().try_wait(), Ok(None))
    }

    pub fn stop(&self) {
        self.alive.store(false, Ordering::Release);
        let _ = self.child.lock().unwrap().start_kill();
        self.pending.lock().unwrap().clear();
        self.threads.lock().unwrap().clear();
    }
}

struct Pending<'a>(&'a Client, u64);
impl Drop for Pending<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().unwrap().remove(&self.1);
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.directory);
    }
}
