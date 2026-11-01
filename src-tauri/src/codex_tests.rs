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
async fn signing_out_lets_another_account_sign_in_and_restarts_workers() {
    let fixture = Fixture::new("image");
    let state = CodexState::default();
    let draw = || {
        generate(
            &state,
            "image-request".into(),
            "fixture-model".into(),
            "Draw one character".into(),
            vec![],
        )
    };
    let connection = connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    assert_eq!(connection.email.as_deref(), Some("reader@example.com"));
    assert_eq!(connection.plan.as_deref(), Some("plus"));
    draw().await.unwrap();

    logout(&state).await.unwrap();
    let signed_out = connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    assert!(signed_out.account_type.is_none() && signed_out.plan.is_none());
    assert_eq!(draw().await.err().unwrap().code, "notAuthenticated");

    login(&state).await.unwrap();
    assert_eq!(
        connect(&state, Some(fixture.executable.clone()))
            .await
            .unwrap()
            .account_type
            .as_deref(),
        Some("chatgpt")
    );
    draw().await.unwrap();
    // An image process keeps the account it started with: signing out and
    // signing in each start the next request on a new one.
    let image_processes = fixture
        .calls()
        .iter()
        .filter_map(|c| c["argv"].as_array())
        .filter(|argv| {
            argv.windows(2)
                .any(|w| w[0] == "--enable" && w[1] == "image_generation")
        })
        .count();
    assert_eq!(image_processes, 3);
    client(&state).await.unwrap().stop().await;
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
async fn book_tools_let_the_agent_search_and_read_only_the_supplied_text() {
    let fixture = Fixture::new("agent");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let block = |id: &str, chapter: &str, text: &str| BookBlock {
        block_id: id.into(),
        chapter: chapter.into(),
        text: text.into(),
    };
    let make_book = || {
        vec![
            block("b1", "第一章", "林舟有一双黑色眼睛。"),
            block("b2", "第一章", "林舟走进码头。"),
            block("b3", "第二章", "东岸与码头之间隔着一条河。"),
        ]
    };
    let book = make_book();
    // The fake agent searches for this query, then reads from b2 with one
    // following paragraph (see fake_codex.py).
    let (query, read_from, read_after) = ("码头", "b2", 1);
    let result = analyse_with_images(
        &state,
        "fixture-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
        vec![],
        None,
        Some(make_book()),
    )
    .await
    .unwrap();
    assert_eq!(result.output, json!({"facts":[]}));
    let calls = fixture.calls();
    let answer = |id: u64| {
        calls
            .iter()
            .find(|c| c["id"] == id && c.get("method").is_none())
            .unwrap_or_else(|| panic!("tool call {id} was not answered"))["result"]
            .clone()
    };
    // Paragraphs are cited by blockId, which the agent passes back to read_book.
    let cites = |text: &str, b: &BookBlock| text.contains(&format!("[{}]", b.block_id));
    let search = answer(901);
    assert_eq!(search["success"], true);
    let found = search["contentItems"][0]["text"].as_str().unwrap();
    for b in &book {
        assert_eq!(cites(found, b), b.text.contains(query), "{found}");
    }
    let read = answer(902);
    assert_eq!(read["success"], true);
    let passage = read["contentItems"][0]["text"].as_str().unwrap();
    let start = book.iter().position(|b| b.block_id == read_from).unwrap();
    for (i, b) in book.iter().enumerate() {
        let wanted = (start..=start + read_after).contains(&i);
        assert_eq!(passage.contains(&b.text), wanted, "{passage}");
        assert_eq!(cites(passage, b), wanted, "{passage}");
    }
    // Only the two book tools exist; anything else is refused.
    assert_eq!(answer(903)["success"], false);
    // Codex reaches client tools through its code-mode host. Only the reading
    // agent's own CLI process keeps it; the shared one has it disabled.
    let hosts: Vec<bool> = calls
        .iter()
        .filter_map(|c| c["argv"].as_array())
        .map(|argv| {
            !argv
                .windows(2)
                .any(|w| w[0] == "--disable" && w[1] == "code_mode_host")
        })
        .collect();
    assert_eq!(hosts, [false, true]);
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn a_turn_ends_on_time_even_when_the_cli_stops_reading() {
    let fixture = Fixture::new("wedged");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    let book: Vec<BookBlock> = (0..30)
        .map(|i| BookBlock {
            block_id: format!("b{i}"),
            chapter: "第一章".into(),
            text: "雨".repeat(4000),
        })
        .collect();
    // A two-second turn limit stands in for the real one.
    TURN_LIMIT_OVERRIDE.store(2, Ordering::SeqCst);
    let result = tokio::time::timeout(
        Duration::from_secs(20),
        analyse_with_images(
            &state,
            "fixture-request".into(),
            "fixture-model".into(),
            "source".into(),
            json!({}),
            vec![],
            None,
            Some(book),
        ),
    )
    .await;
    TURN_LIMIT_OVERRIDE.store(0, Ordering::SeqCst);
    let error = result
        .expect("the request hung after its turn limit")
        .err()
        .unwrap();
    assert_eq!(error.code, "unknown");
    client(&state).await.unwrap().stop().await;
}
#[tokio::test]
async fn reading_effort_is_sent_with_the_turn() {
    let fixture = Fixture::new("normal");
    let state = CodexState::default();
    connect(&state, Some(fixture.executable.clone()))
        .await
        .unwrap();
    for effort in [Some("low".to_owned()), None] {
        analyse_with_images(
            &state,
            "fixture-request".into(),
            "fixture-model".into(),
            "source".into(),
            json!({}),
            vec![],
            effort,
            None,
        )
        .await
        .unwrap();
    }
    let turns: Vec<_> = fixture
        .calls()
        .into_iter()
        .filter(|c| c["method"] == "turn/start")
        .collect();
    assert_eq!(turns[0]["params"]["effort"], "low");
    assert!(turns[1]["params"].get("effort").is_none());
    let error = analyse_with_images(
        &state,
        "fixture-request".into(),
        "fixture-model".into(),
        "source".into(),
        json!({}),
        vec![],
        Some("low\nhigh".into()),
        None,
    )
    .await
    .err()
    .unwrap();
    assert_eq!(error.code, "invalidInput");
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

// Serves the real bridge commands over local HTTP so the app running in a
// browser can make real subscription requests end to end; only the Tauri IPC
// is replaced. POST /invoke {cmd, args}; POST /stop ends it.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "User-authorized live end-to-end check; serves real subscription requests on 127.0.0.1:1437"]
async fn live_http_bridge() {
    use std::io::{BufRead, BufReader, Read, Write};
    let state = Arc::new(CodexState::default());
    let handle = tokio::runtime::Handle::current();
    let listener = std::net::TcpListener::bind("127.0.0.1:1437").unwrap();
    println!("bridge listening on 127.0.0.1:1437");
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let serving = stop.clone();
    tokio::task::spawn_blocking(move || {
        for stream in listener.incoming() {
            if serving.load(Ordering::SeqCst) {
                break;
            }
            let Ok(mut stream) = stream else { continue };
            let (state, handle, serving) = (state.clone(), handle.clone(), serving.clone());
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap_or_default();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap_or(0);
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap_or_default();
                let reply = if first.starts_with("OPTIONS") {
                    String::new()
                } else if first.starts_with("POST /stop") {
                    serving.store(true, Ordering::SeqCst);
                    "{}".into()
                } else {
                    let request: Value = serde_json::from_slice(&body).unwrap_or_default();
                    let args = &request["args"];
                    let text = |key: &str| args[key].as_str().unwrap_or_default().to_owned();
                    let strings = |key: &str| -> Vec<String> {
                        serde_json::from_value(args[key].clone()).unwrap_or_default()
                    };
                    let result: Result<Value, BridgeError> = handle.block_on(async {
                        match request["cmd"].as_str().unwrap_or_default() {
                            "codex_connect" => {
                                connect(&state, args["path"].as_str().map(str::to_owned))
                                    .await
                                    .map(|c| serde_json::to_value(c).unwrap())
                            }
                            "codex_analyse" => analyse_with_images(
                                &state,
                                text("requestId"),
                                text("model"),
                                text("prompt"),
                                args["schema"].clone(),
                                strings("references"),
                                args["effort"].as_str().map(str::to_owned),
                                serde_json::from_value(args["book"].clone()).ok(),
                            )
                            .await
                            .map(|r| serde_json::to_value(r).unwrap()),
                            "codex_generate" => generate(
                                &state,
                                text("requestId"),
                                text("model"),
                                text("prompt"),
                                strings("references"),
                            )
                            .await
                            .map(|r| serde_json::to_value(r).unwrap()),
                            "codex_cancel_analysis" => cancel_analysis(&state, text("requestId"))
                                .await
                                .map(|_| Value::Null),
                            other => Err(BridgeError {
                                code: "unsupported",
                                message: format!("{other} is not served by the test bridge."),
                                diagnostic: None,
                            }),
                        }
                    });
                    let reply = match result {
                        Ok(value) => json!({"ok": value}),
                        Err(error) => json!({"err": error}),
                    };
                    println!(
                        "{} -> {}",
                        request["cmd"],
                        if reply.get("ok").is_some() {
                            "ok"
                        } else {
                            "error"
                        }
                    );
                    reply.to_string()
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: content-type\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    if reply.is_empty() { "204 No Content" } else { "200 OK" },
                    reply.len(),
                    reply
                );
            });
        }
    });
    let deadline = std::time::Instant::now() + Duration::from_secs(40 * 60);
    while !stop.load(Ordering::SeqCst) && std::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    // Wake the accept loop so it sees the stop flag.
    let _ = std::net::TcpStream::connect("127.0.0.1:1437");
}

#[tokio::test]
#[ignore = "User-authorized live subscription verification; submits one reading-agent request with book tools"]
async fn live_book_agent() {
    // The request comes from the app itself (runCreation), captured into
    // output/codex-protocol/live-book-agent-request.json beforehand.
    let request: Value = serde_json::from_str(
        &std::fs::read_to_string("../output/codex-protocol/live-book-agent-request.json").unwrap(),
    )
    .unwrap();
    let book: Vec<BookBlock> = serde_json::from_value(request["book"].clone()).unwrap();
    let state = CodexState::default();
    let connection = connect(&state, None).await.unwrap();
    assert_eq!(connection.account_type.as_deref(), Some("chatgpt"));
    let start = std::time::Instant::now();
    let result = analyse_with_images(
        &state,
        format!("live-{}", chrono_id()),
        request["model"].as_str().unwrap().into(),
        request["prompt"].as_str().unwrap().into(),
        request["schema"].clone(),
        vec![],
        request["effort"].as_str().map(str::to_owned),
        Some(book),
    )
    .await;
    let seconds = start.elapsed().as_secs_f64();
    std::fs::write(
        "../output/codex-protocol/live-book-agent-result.json",
        serde_json::to_vec_pretty(&match &result {
            Ok(r) => json!({"seconds": seconds, "result": r}),
            Err(e) => json!({"seconds": seconds, "error": e}),
        })
        .unwrap(),
    )
    .unwrap();
    let result = result.unwrap();
    assert!(!result.output["observations"].as_array().unwrap().is_empty());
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
    // Codex calls its image tool through the code-mode host, so the image
    // process keeps it while the shared one has it disabled.
    let hosts: Vec<bool> = calls
        .iter()
        .filter_map(|c| c["argv"].as_array())
        .map(|argv| {
            !argv
                .windows(2)
                .any(|w| w[0] == "--disable" && w[1] == "code_mode_host")
        })
        .collect();
    assert_eq!(hosts, [false, true]);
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
        None,
        None,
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
        None,
        None,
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
