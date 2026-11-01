mod codex;
#[cfg(any(target_os = "macos", test))]
mod termination;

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
async fn codex_logout(
    state: tauri::State<'_, codex::CodexState>,
) -> Result<(), codex::BridgeError> {
    codex::logout(&state).await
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
    effort: Option<String>,
    book: Option<Vec<codex::BookBlock>>,
) -> Result<codex::AnalysisResult, codex::BridgeError> {
    codex::analyse_with_images(
        &state,
        request_id,
        model,
        prompt,
        schema,
        references.unwrap_or_default(),
        effort,
        book,
    )
    .await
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

// One expansion serves the app and the tests; a second one would embed the
// macOS Info.plist twice.
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .manage(codex::CodexState::default())
        .invoke_handler(tauri::generate_handler![
            codex_connect,
            codex_login,
            codex_logout,
            codex_cancel_login,
            codex_analyse,
            codex_generate,
            codex_cancel_analysis
        ]);
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(termination::Termination::new(termination::allow))
        .setup(|app| {
            termination::install(app.handle());
            Ok(())
        });
    let app = builder.build(context()).expect("Unable to start Bookloom");
    #[cfg(target_os = "macos")]
    app.run(termination::on_run_event);
    #[cfg(not(target_os = "macos"))]
    app.run(|_, _| {});
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
    use tauri::test::{mock_builder, MockRuntime, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{WebviewWindow, WebviewWindowBuilder};

    fn invoke(
        window: &WebviewWindow<MockRuntime>,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<InvokeResponseBody, serde_json::Value> {
        tauri::test::get_ipc_response(
            window,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
    }

    // App.tsx holds the close with Window.onCloseRequested and destroys the
    // window after saving, so the main window's capability must allow both.
    #[test]
    fn the_page_may_hold_and_then_destroy_a_closing_window() {
        let app = mock_builder().build(super::context()).unwrap();
        let window = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let listen = json!({
            "event": "tauri://close-requested",
            "target": {"kind": "Window", "label": "main"},
            "handler": 2
        });
        assert!(invoke(&window, "plugin:event|listen", listen).is_ok());
        let destroyed = invoke(&window, "plugin:window|destroy", json!({"label": "main"}));
        assert!(destroyed.is_ok(), "{destroyed:?}");
    }
}
