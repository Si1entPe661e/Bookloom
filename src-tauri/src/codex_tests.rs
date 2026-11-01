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
    // The interrupted turn ends the request at once; a second interrupt to the
    // finished turn would wait for a reply that never comes.
    let result = tokio::time::timeout(Duration::from_secs(5), handle)
        .await
        .expect("pausing waited for an unanswered interrupt");
    assert_eq!(result.unwrap().err().unwrap().code, "cancelled");
    assert_eq!(
        fixture
            .calls()
            .iter()
            .filter(|c| c["method"] == "turn/interrupt")
            .count(),
        1
    );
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
async fn oversized_frame_stops_the_cli_and_reconnect_starts_a_new_one() {
    let fixture = Fixture::new("oversized");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let first = client(&state).await.unwrap();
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
        "connectionFailed"
    );
    timeout(Duration::from_secs(5), async {
        while matches!(first.child.lock().await.try_wait(), Ok(None)) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the CLI without a reader is stopped");
    let reconnected = timeout(
        Duration::from_secs(10),
        connect(&state, Some(fixture.executable.clone())),
    )
    .await
    .expect("reconnecting does not wait on the stopped client")
    .unwrap();
    assert_eq!(reconnected.account_type.as_deref(), Some("chatgpt"));
    let second = client(&state).await.unwrap();
    assert!(!Arc::ptr_eq(&first, &second));
    second.stop().await;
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

#[tokio::test]
async fn image_generation_stops_after_one_result_and_never_reads_saved_paths() {
    let fixture = Fixture::new("image");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let result = generate(
        &state,
        "image-request".into(),
        "fixture-model".into(),
        "Draw one character".into(),
        vec![],
    )
    .await
    .unwrap();
    assert_eq!(result.image_calls, 1);
    assert!(image_data(&result.image_base64, 1024).is_ok());
    assert!(result.usage.is_none());
    let calls = fixture.calls();
    assert_eq!(
        calls.iter().filter(|c| c["method"] == "turn/start").count(),
        1
    );
    assert!(calls.iter().any(|c| c["method"] == "turn/interrupt"));
    assert_eq!(
        calls
            .iter()
            .find(|c| c["method"] == "thread/start")
            .unwrap()["params"]["config"]["features"]["image_generation"],
        true
    );
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
async fn image_limits_and_invalid_results_never_become_candidates() {
    for (mode, code) in [
        ("image-double", "imageLimit"),
        ("image-invalid", "invalidImage"),
    ] {
        let fixture = Fixture::new(mode);
        let state = CodexState::default();
        connect(&state, Some(fixture.executable.clone()))
            .await
            .unwrap();
        let error = generate(
            &state,
            "image-request".into(),
            "fixture-model".into(),
            "Draw one character".into(),
            vec![],
        )
        .await
        .err()
        .unwrap();
        assert_eq!(error.code, code);
        assert!(!error.message.contains("private-token"));
        client(&state).await.unwrap().stop().await;
    }
}

#[tokio::test]
async fn rejects_invalid_references_before_submitting_a_model_request() {
    let fixture = Fixture::new("image");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let error = generate(
        &state,
        "image-request".into(),
        "fixture-model".into(),
        "Draw one character".into(),
        vec!["file:///private/credentials".into()],
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error.code, "invalidImage");
    assert!(!fixture.calls().iter().any(|c| c["method"] == "turn/start"));
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
async fn image_review_supplies_pixels_without_enabling_image_generation_or_host_tools() {
    let fixture = Fixture::new("normal");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=";
    analyse_with_images(
        &state,
        "review-request".into(),
        "fixture-model".into(),
        "Review this illustration against the supplied passage".into(),
        json!({}),
        vec![image.into()],
    )
    .await
    .unwrap();
    let calls = fixture.calls();
    let thread = calls
        .iter()
        .find(|c| c["method"] == "thread/start")
        .unwrap();
    assert_eq!(
        thread["params"]["config"]["features"]["image_generation"],
        false
    );
    let turn = calls.iter().find(|c| c["method"] == "turn/start").unwrap();
    assert_eq!(
        turn["params"]["input"][1],
        json!({"type":"image", "url":image})
    );
    assert!(calls
        .iter()
        .any(|c| c["id"] == 900 && c["error"]["code"] == -32601));
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
async fn image_review_rejects_file_urls_before_submitting() {
    let fixture = Fixture::new("normal");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let error = analyse_with_images(
        &state,
        "review-request".into(),
        "fixture-model".into(),
        "Review".into(),
        json!({}),
        vec!["file:///private/credentials".into()],
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error.code, "invalidImage");
    assert!(!fixture.calls().iter().any(|c| c["method"] == "turn/start"));
    client(&state).await.unwrap().stop().await;
}

#[tokio::test]
#[ignore = "User-authorized subscription verification; submits one image generation request"]
async fn live_subscription_image() {
    let state = CodexState::default();
    let connection = connect(&state, None).await.unwrap();
    assert_eq!(connection.account_type.as_deref(), Some("chatgpt"));
    let model = connection
        .models
        .iter()
        .find(|m| m.is_default)
        .unwrap()
        .id
        .clone();
    let result = generate(&state, format!("live-image-{}", chrono_id()), model.clone(), "使用 image_gen.imagegen 生成且仅生成一张虚构小说人物主参考图。人物林舟，成年男性，灰色旧外套，短黑发，椭圆脸。半身正面，简洁米白背景，柔和墨色水彩。脸型与发色是已确认艺术选择。无文字、无标签。不要使用其他工具，不要制作多张。".into(), vec![]).await.unwrap();
    let bytes = image_data(&result.image_base64, 20 * 1024 * 1024).unwrap();
    let root = PathBuf::from("../output/codex-protocol");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("live-reference.png"), &bytes).unwrap();
    std::fs::write(root.join("live-image-metadata.json"), serde_json::to_vec_pretty(&json!({"model":model,"threadId":result.thread_id,"turnId":result.turn_id,"usage":result.usage,"imageCalls":result.image_calls,"bytes":bytes.len()})).unwrap()).unwrap();
    println!(
        "Live subscription image: bytes={}, calls={}, tokens={}",
        bytes.len(),
        result.image_calls,
        result
            .usage
            .as_ref()
            .and_then(|v| v["totalTokens"].as_u64())
            .map(|n| n.to_string())
            .unwrap_or_else(|| "unknown".into())
    );
    client(&state).await.unwrap().stop().await;
}

#[test]
fn simultaneous_fixtures_have_independent_executables_and_lifetimes() {
    let handles: Vec<_> = (0..64)
        .map(|_| std::thread::spawn(|| Fixture::new("normal")))
        .collect();
    let mut fixtures: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    assert_eq!(
        fixtures
            .iter()
            .map(|f| &f.root)
            .collect::<HashSet<_>>()
            .len(),
        fixtures.len()
    );
    let survivor = fixtures.pop().unwrap();
    drop(fixtures);
    assert!(std::fs::read_to_string(&survivor.executable)
        .unwrap()
        .contains("MODE = \"normal\""));
}

#[tokio::test]
async fn cancelling_an_image_targets_its_worker_and_shares_the_analysis_limit() {
    let fixture = Fixture::new("image-cancel");
    let state = Arc::new(CodexState::default());
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let working = state.clone();
    let handle = tokio::spawn(async move {
        generate(
            &working,
            "image-cancel-request".into(),
            "fixture-model".into(),
            "draw one".into(),
            vec![],
        )
        .await
    });
    for _ in 0..200 {
        let main = client(&state).await.unwrap();
        let worker = main.image_client.lock().await.clone();
        if let Some(worker) = worker {
            if worker
                .jobs
                .lock()
                .await
                .get("image-cancel-request")
                .is_some_and(|j| j.remote.is_some())
            {
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(
        analyse(
            &state,
            "text-request".into(),
            "fixture-model".into(),
            "source".into(),
            json!({})
        )
        .await
        .err()
        .unwrap()
        .code,
        "busy"
    );
    cancel_analysis(&state, "image-cancel-request".into())
        .await
        .unwrap();
    assert_eq!(handle.await.unwrap().err().unwrap().code, "cancelled");
    client(&state).await.unwrap().stop().await;
}
