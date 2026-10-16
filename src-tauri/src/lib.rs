mod codex;

#[tauri::command]
async fn codex_connect(
    state: tauri::State<'_, codex::CodexState>,
    path: Option<String>,
) -> Result<codex::Connection, codex::BridgeError> {
    codex::connect(&state, path).await
}
#[tauri::command]
async fn codex_login(
    app: tauri::AppHandle,
    state: tauri::State<'_, codex::CodexState>,
) -> Result<serde_json::Value, codex::BridgeError> {
    use tauri_plugin_opener::OpenerExt;
    let login = codex::login(&state).await?;
    app.opener()
        .open_url(login["authUrl"].as_str().unwrap_or_default(), None::<&str>)
        .map_err(|_| {
            codex::BridgeError::new(
                "browserFailed",
                "无法打开浏览器，请检查默认浏览器后重新登录。",
            )
        })?;
    Ok(serde_json::json!({"loginId": login["loginId"]}))
}
#[tauri::command]
async fn codex_cancel_login(
    state: tauri::State<'_, codex::CodexState>,
    login_id: String,
) -> Result<(), codex::BridgeError> {
    codex::cancel_login(&state, login_id).await
}
#[tauri::command]
async fn codex_analyse(
    state: tauri::State<'_, codex::CodexState>,
    request_id: String,
    model: String,
    prompt: String,
    schema: serde_json::Value,
    references: Option<Vec<String>>,
) -> Result<codex::AnalysisResult, codex::BridgeError> {
    match references {
        Some(images) if !images.is_empty() => {
            codex::analyse_with_images(&state, request_id, model, prompt, schema, images).await
        }
        _ => codex::analyse(&state, request_id, model, prompt, schema).await,
    }
}
#[tauri::command]
async fn codex_generate(
    state: tauri::State<'_, codex::CodexState>,
    request_id: String,
    model: String,
    prompt: String,
    references: Vec<String>,
) -> Result<codex::ImageResult, codex::BridgeError> {
    codex::generate(&state, request_id, model, prompt, references).await
}
#[tauri::command]
async fn codex_cancel_analysis(
    state: tauri::State<'_, codex::CodexState>,
    request_id: String,
) -> Result<(), codex::BridgeError> {
    codex::cancel_analysis(&state, request_id).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(codex::CodexState::default())
        .invoke_handler(tauri::generate_handler![
            codex_connect,
            codex_login,
            codex_cancel_login,
            codex_analyse,
            codex_generate,
            codex_cancel_analysis
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Bookloom");
}
