use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Debug, Serialize)]
pub struct WireError {
    pub code: &'static str,
    pub message: &'static str,
}

impl WireError {
    pub fn new(code: &'static str, message: &'static str) -> Self {
        Self { code, message }
    }
    pub fn not_connected() -> Self {
        Self::new("notConnected", "请先连接 Codex。")
    }
    pub fn disconnected() -> Self {
        Self::new("disconnected", "Codex 连接中断，请重新连接。")
    }
    pub fn login() -> Self {
        Self::new("loginFailed", "无法开始登录，请重新连接 Codex。")
    }
    pub fn sign_in() -> Self {
        Self::new("notSignedIn", "请先登录 ChatGPT 订阅账户。")
    }
    pub fn busy() -> Self {
        Self::new("busy", "请等待当前任务完成，或取消任务后重试。")
    }
    pub fn cancelled() -> Self {
        Self::new("cancelled", "任务已取消。")
    }
    pub fn timeout() -> Self {
        Self::new("timeout", "等待超时，请检查连接后重试。")
    }
    pub fn quota() -> Self {
        Self::new("quota", "订阅额度不足，请等待额度恢复后重试。")
    }
    pub fn invalid() -> Self {
        Self::new("invalidInput", "请求内容无效，请检查后重试。")
    }
    pub fn image() -> Self {
        Self::new(
            "invalidImage",
            "图片无效，请使用 8 MB 以内的 PNG 或 JPEG 图片。",
        )
    }
    fn rejected() -> Self {
        Self::new("rejected", "Codex 拒绝了请求，请检查模型和输入内容。")
    }
    pub fn rpc(error: &Value) -> Self {
        Self::classify(&error["data"]["codexErrorInfo"]).unwrap_or_else(Self::rejected)
    }
    pub fn failed(error: &Value) -> Self {
        Self::classify(&error["codexErrorInfo"])
            .unwrap_or_else(|| Self::new("failed", "任务未完成，请稍后重试。"))
    }
    fn classify(info: &Value) -> Option<Self> {
        match info.as_str()? {
            "usageLimitExceeded"
            | "rateLimitExceeded"
            | "sessionBudgetExceeded"
            | "apiKeySpendLimitExceeded"
            | "projectSpendLimitExceeded"
            | "organizationSpendLimitExceeded"
            | "gatewaySpendLimitExceeded" => Some(Self::quota()),
            "unauthorized" => Some(Self::sign_in()),
            "badRequest" | "modelNotFound" | "contextWindowExceeded" => Some(Self::rejected()),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
pub struct WireTurn {
    pub id: String,
    pub model: String,
    pub effort: Option<String>,
    pub instructions: String,
    pub input: Vec<WireContent>,
    pub tools: Vec<WireTool>,
    pub images: bool,
    pub schema: Option<Map<String, Value>>,
    pub minutes: f64,
}

#[derive(Deserialize)]
pub struct WireTool {
    pub name: String,
    pub description: String,
    pub parameters: Map<String, Value>,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WireContent {
    Text { text: String },
    Image { url: String },
}

#[derive(Deserialize)]
pub struct WireAnswer {
    pub ok: bool,
    pub content: Vec<WireContent>,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WireEvent {
    Text {
        delta: String,
    },
    Tool {
        call: String,
        name: String,
        arguments: Value,
    },
    Image {
        data: String,
    },
}

#[derive(Debug, Default, Serialize)]
pub struct WireResult {
    pub text: String,
    pub usage: Option<Value>,
}

const MAX_IMAGE: usize = 8 * 1024 * 1024;
const MAX_TEXT: usize = 400_000;

pub fn image_mime(data: &str) -> Result<&'static str, WireError> {
    if data.len() > MAX_IMAGE.div_ceil(3) * 4 {
        return Err(WireError::image());
    }
    let bytes = STANDARD.decode(data).map_err(|_| WireError::image())?;
    if bytes.len() > MAX_IMAGE {
        return Err(WireError::image());
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("data:image/png;base64")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Ok("data:image/jpeg;base64")
    } else {
        Err(WireError::image())
    }
}

pub fn validate(content: &[WireContent]) -> Result<(), WireError> {
    let mut images = 0;
    let mut bytes = 0;
    for item in content {
        match item {
            WireContent::Text { text } => {
                bytes += text.len();
                if bytes > MAX_TEXT {
                    return Err(WireError::new(
                        "invalidInput",
                        "文字超过 400 KB，请缩短后重试。",
                    ));
                }
            }
            WireContent::Image { url } => {
                images += 1;
                if images > 6 {
                    return Err(WireError::new(
                        "invalidImage",
                        "每次最多使用 6 张图片，请减少图片。",
                    ));
                }
                let (mime, data) = url.split_once(',').ok_or_else(WireError::image)?;
                if mime != image_mime(data)? {
                    return Err(WireError::image());
                }
            }
        }
    }
    Ok(())
}

impl WireAnswer {
    pub fn response(self, id: Value) -> Value {
        let items: Vec<_> = self
            .content
            .into_iter()
            .map(|item| match item {
                WireContent::Text { text } => json!({"type":"inputText","text":text}),
                WireContent::Image { url } => json!({"type":"inputImage","imageUrl":url}),
            })
            .collect();
        json!({"id":id,"result":{"success":self.ok,"contentItems":items}})
    }
}
