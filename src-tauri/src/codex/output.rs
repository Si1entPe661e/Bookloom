use super::{wire::image_mime, Client, WireError, WireEvent, WireResult};
use serde_json::{json, Value};
use std::collections::HashSet;
use tauri::ipc::Channel;

pub(super) fn emit(channel: &Channel<WireEvent>, event: WireEvent) -> Result<(), WireError> {
    channel.send(event).map_err(|_| WireError::disconnected())
}

pub(super) struct Output<'a> {
    events: &'a Channel<WireEvent>,
    client: &'a Client,
    thread: &'a str,
    turn: &'a str,
    images: bool,
    result: WireResult,
    messages: HashSet<String>,
    emitted: HashSet<String>,
    error: Option<WireError>,
}

fn final_message(item: &Value) -> bool {
    item["type"] == "agentMessage" && (item["phase"].is_null() || item["phase"] == "final_answer")
}

impl<'a> Output<'a> {
    pub fn new(
        client: &'a Client,
        thread: &'a str,
        turn: &'a str,
        images: bool,
        events: &'a Channel<WireEvent>,
    ) -> Self {
        Self {
            client,
            thread,
            turn,
            images,
            events,
            result: WireResult::default(),
            messages: HashSet::new(),
            emitted: HashSet::new(),
            error: None,
        }
    }

    pub async fn receive(&mut self, method: &str, params: &Value) -> Result<(), WireError> {
        let item = &params["item"];
        match method {
            "item/started" if final_message(item) => {
                if let Some(id) = item["id"].as_str() {
                    self.messages.insert(id.to_owned());
                }
            }
            "item/agentMessage/delta" => {
                if self
                    .messages
                    .contains(params["itemId"].as_str().unwrap_or_default())
                {
                    if let Some(delta) = params["delta"].as_str() {
                        self.result.text.push_str(delta);
                        emit(
                            self.events,
                            WireEvent::Text {
                                delta: delta.into(),
                            },
                        )?;
                    }
                }
            }
            "item/completed" => self.item(item).await?,
            "thread/tokenUsage/updated" => {
                // One ephemeral thread per turn. The latest total already includes all tool rounds.
                let usage = &params["tokenUsage"];
                if let Some(tokens) = usage["total"]
                    .as_object()
                    .or_else(|| usage["last"].as_object())
                {
                    let count = |key: &str| tokens.get(key).and_then(Value::as_u64);
                    self.result.usage = Some(json!({"inputTokens":count("inputTokens"),
                        "outputTokens":count("outputTokens"),"totalTokens":count("totalTokens")}));
                }
            }
            "error" if params["willRetry"] == false => {
                self.error = Some(WireError::failed(&params["error"]))
            }
            _ => {}
        }
        Ok(())
    }

    async fn item(&mut self, item: &Value) -> Result<(), WireError> {
        if final_message(item) {
            if let Some(text) = item["text"].as_str() {
                self.result.text = text.into();
            }
        }
        if !self.images || item["type"] != "imageGeneration" {
            return Ok(());
        }
        if item["failure"]["type"] == "usageLimitExceeded" {
            self.error = Some(WireError::quota());
            return Ok(());
        }
        let id = item["id"].as_str().ok_or_else(WireError::image)?;
        if self.emitted.len() >= 4 || !self.emitted.insert(id.into()) {
            return Ok(());
        }
        let image;
        let data = if let Some(result) = item["result"].as_str().filter(|s| !s.is_empty()) {
            result
        } else if item["fileId"].is_string() {
            image = self
                .client
                .call(
                    "thread/images/read",
                    json!({
                        "threadId":self.thread,"turnId":self.turn,"itemId":id,"index":0
                    }),
                )
                .await?;
            image["result"]
                .as_str()
                .or_else(|| image["url"].as_str())
                .ok_or_else(WireError::image)?
        } else {
            return Err(WireError::image());
        };
        let data = data
            .strip_prefix("data:image/png;base64,")
            .or_else(|| data.strip_prefix("data:image/jpeg;base64,"))
            .unwrap_or(data);
        image_mime(data)?;
        emit(self.events, WireEvent::Image { data: data.into() })
    }

    pub async fn finish(mut self, turn: &Value) -> Result<WireResult, WireError> {
        if turn["status"] == "interrupted" {
            return Err(WireError::cancelled());
        }
        if let Some(items) = turn["items"].as_array() {
            for item in items {
                self.item(item).await?;
            }
        }
        if let Some(error) = self.error {
            return Err(error);
        }
        if turn["status"] != "completed" {
            return Err(WireError::failed(&turn["error"]));
        }
        Ok(self.result)
    }
}
