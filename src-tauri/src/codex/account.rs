use super::{executable::executable, Client, CodexState, WireError};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WireConnection {
    pub executable: String,
    pub account_type: Option<String>,
    // Shown so the user can tell which ChatGPT account and plan is signed in.
    pub email: Option<String>,
    pub plan: Option<String>,
    pub models: Vec<Model>,
    pub image_generation: Option<bool>,
    pub rate_limits: Option<Value>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub efforts: Vec<String>,
}

impl CodexState {
    // Serialize process replacement with turn registration and sign-out.
    pub(super) async fn client(&self) -> Result<Arc<Client>, WireError> {
        let mut slot = self.current.lock().await;
        self.ensure_client(&mut slot).await
    }

    pub(super) async fn ensure_client(
        &self,
        slot: &mut Option<Arc<Client>>,
    ) -> Result<Arc<Client>, WireError> {
        let client = slot.as_ref().ok_or_else(WireError::not_connected)?;
        if client.usable() {
            return Ok(client.clone());
        }
        let fresh = Client::start(client.path.clone()).await?;
        *slot = Some(fresh.clone());
        Ok(fresh)
    }
}

pub async fn connect(
    state: &CodexState,
    requested: Option<String>,
) -> Result<WireConnection, WireError> {
    let path = executable(requested)?;
    let mut current = state.current.lock().await;
    if let Some(client) = current.as_ref() {
        if client.path != path {
            state.require_idle()?;
            client.stop();
            current.take();
        }
    }
    if !current.as_ref().is_some_and(|c| c.usable()) {
        *current = Some(Client::start(path).await?);
    }
    let client = current.as_ref().unwrap();
    let account = client
        .call("account/read", json!({"refreshToken": false}))
        .await?;
    if account["account"].is_null() && *client.login_result.lock().unwrap() == Some(false) {
        return Err(WireError::new(
            "loginFailed",
            "登录未完成，请检查系统凭证存储或重新登录。",
        ));
    }
    let models = models(client).await?;
    let advertised = client
        .call("modelProvider/capabilities/read", json!({}))
        .await
        .ok()
        .and_then(|result| result["imageGeneration"].as_bool());
    let account_type = account["account"]["type"].as_str().map(str::to_owned);
    let rate_limits = if account_type.as_deref() == Some("chatgpt") {
        client
            .call("account/rateLimits/read", json!({}))
            .await
            .ok()
            .map(|raw| sanitize_limits(&raw))
    } else {
        None
    };
    let text = |key: &str| account["account"][key].as_str().map(str::to_owned);
    let response = WireConnection {
        executable: client.path.clone(),
        email: text("email"),
        plan: text("planType"),
        account_type,
        models,
        image_generation: advertised,
        rate_limits,
    };

    Ok(response)
}

async fn models(client: &Client) -> Result<Vec<Model>, WireError> {
    let mut models = Vec::new();
    let mut cursor = None::<String>;
    loop {
        let page = client
            .call("model/list", json!({"includeHidden":false,"cursor":cursor}))
            .await?;
        for row in page["data"].as_array().into_iter().flatten() {
            let Some(id) = row["model"].as_str().or_else(|| row["id"].as_str()) else {
                continue;
            };
            if id.contains('/') || row["id"].as_str().is_some_and(|s| s.contains('/')) {
                continue;
            }
            let efforts = row["supportedReasoningEfforts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|item| item["reasoningEffort"].as_str().map(str::to_owned))
                .collect();
            models.push(Model {
                id: id.to_owned(),
                name: row["displayName"].as_str().unwrap_or(id).to_owned(),
                is_default: row["isDefault"].as_bool().unwrap_or(false),
                efforts,
            });
        }
        let Some(next) = page["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
            break;
        };
        if cursor.as_deref() == Some(next) {
            return Err(WireError::disconnected());
        }
        cursor = Some(next.to_owned());
    }
    Ok(models)
}

pub struct Login {
    pub auth_url: String,
    pub login_id: String,
}

pub async fn login(state: &CodexState) -> Result<Login, WireError> {
    let client = state.client().await?;
    *client.login_result.lock().unwrap() = None;
    let result = client
        .call("account/login/start", json!({"type":"chatgpt"}))
        .await
        .map_err(|e| {
            if e.code == "rejected" {
                WireError::login()
            } else {
                e
            }
        })?;
    let url = result["authUrl"]
        .as_str()
        .filter(|s| s.starts_with("https://auth.openai.com/"))
        .ok_or_else(WireError::login)?;
    let id = result["loginId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(WireError::login)?;
    Ok(Login {
        auth_url: url.into(),
        login_id: id.into(),
    })
}

pub async fn logout(state: &CodexState) -> Result<(), WireError> {
    let mut slot = state.current.lock().await;
    state.require_idle()?;
    let client = state.ensure_client(&mut slot).await?;
    client.call("account/logout", json!({})).await?;
    *client.login_result.lock().unwrap() = None;
    Ok(())
}

pub async fn cancel_login(state: &CodexState, login_id: String) -> Result<(), WireError> {
    state
        .client()
        .await?
        .call("account/login/cancel", json!({"loginId": login_id}))
        .await
        .map(|_| ())
}

fn sanitize_limits(raw: &Value) -> Value {
    let buckets = raw["rateLimitsByLimitId"]
        .as_object()
        .map(|rows| rows.values().collect::<Vec<_>>())
        .unwrap_or_else(|| {
            if raw["rateLimits"].is_object() {
                vec![&raw["rateLimits"]]
            } else {
                vec![]
            }
        });
    Value::Array(buckets.into_iter().map(|bucket| {
        let window = |key: &str| {
            let w = &bucket[key];
            if !w.is_object() { return Value::Null; }
            json!({"usedPercent": w["usedPercent"].as_f64().filter(|n| n.is_finite()), "windowDurationMins": w["windowDurationMins"].as_u64(), "resetsAt": w["resetsAt"].as_u64()})
        };
        json!({"name": bucket["limitName"].as_str(), "primary": window("primary"), "secondary": window("secondary")})
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_do_not_expose_account_or_credit_data_and_keep_unknowns() {
        let result = sanitize_limits(
            &json!({"accountId":"private", "rateLimits":{"credits":{"balance":"private"},"primary":{"usedPercent":null,"windowDurationMins":300,"resetsAt":123}}}),
        );
        assert!(result[0]["primary"]["usedPercent"].is_null());
        assert_eq!(result[0]["primary"]["windowDurationMins"], 300);
        assert!(!result.to_string().contains("private"));
        assert_eq!(sanitize_limits(&json!({})), json!([]));
    }
}
