# Stdio fixture for the desktop host. Each input text selects a scenario.
import base64
import json
import os
from pathlib import Path
import sys
import time

log = Path(__file__).with_suffix(".calls")
signed_in = MODE != "login"
threads = {}
pending = {}
picture = base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(24)).decode()
private = "fixture-private"


def record(data):
    with log.open("a") as output:
        output.write(json.dumps(data) + "\n")


def emit(data):
    print(json.dumps(data), flush=True)


def notify(method, thread, **params):
    emit({"method": method, "params": dict(params, threadId=thread, turnId="turn-" + thread)})


def finish(thread, text="", status="completed", code=None, items=None):
    if items is None:
        items = [{"type": "agentMessage", "phase": "final_answer", "id": "final", "text": text},
                 {"type": "agentMessage", "phase": "commentary", "text": private}]
    error = {"message": private, "codexErrorInfo": code} if code else None
    notify("turn/completed", thread, turn={"id": "turn-" + thread, "status": status,
                                           "error": error, "items": items})


def tool(thread, call, name="lookup", method="item/tool/call"):
    rpc = thread + "/" + call
    pending[rpc] = (thread, call)
    emit({"method": method, "id": rpc, "params": {
        "threadId": thread, "turnId": "turn-" + thread, "callId": call,
        "tool": name, "arguments": {"key": threads[thread]}}})


def response(request):
    thread, call = pending.pop(request["id"])
    scenario = threads[thread]
    if scenario == "denied":
        assert request["error"]["code"] == -32601
        if call == "unknown":
            tool(thread, "approval", method="item/commandExecution/requestApproval")
        else:
            finish(thread, "denied")
    elif "result" in request:
        items = request["result"]["contentItems"]
        if scenario == "tools":
            if call == "first":
                tool(thread, "second", "picture")
            else:
                stream(thread)
        elif scenario == "parallel":
            assert items[0]["text"] == call
            assert request["result"]["success"] == (call == "first")
            if not pending:
                finish(thread, "both")
        elif scenario == "expire":
            assert request["result"]["success"] is False
            assert items[0]["type"] == "inputText" and items[0]["text"]
            finish(thread, "expired")
        else:
            finish(thread, scenario + "-" + items[0]["text"])


def stream(thread):
    for phase in ("commentary", "partial_answer", "final_answer"):
        item = {"type": "agentMessage", "phase": phase, "id": phase}
        notify("item/started", thread, item=item)
        notify("item/reasoning/textDelta", thread, itemId=phase, delta=private)
        text = "done" if phase == "final_answer" else private
        for delta in (text[:2], text[2:]):
            notify("item/agentMessage/delta", thread, itemId=phase, delta=delta)
        notify("item/completed", thread, item=dict(item, text=text))
    for n in (1, 3):
        notify("thread/tokenUsage/updated", thread, tokenUsage={
            "total": {"inputTokens": n, "outputTokens": 2, "totalTokens": n+2, "other": private},
            "last": {"totalTokens": 1}})
    finish(thread, items=[])


def start(thread, scenario):
    if scenario == "die":
        sys.exit(0)
    elif scenario == "oversized":
        emit({"padding": "x" * (33 * 1024 * 1024)})
    elif scenario == "parallel":
        tool(thread, "first")
        tool(thread, "second")
    elif scenario == "tools":
        tool(thread, "first")
    elif scenario == "denied":
        tool(thread, "unknown", "shell")
    elif scenario in ("left", "right", "third", "fourth", "expire", "stuck"):
        tool(thread, "shared")
        if scenario == "stuck":
            time.sleep(600)
    elif scenario == "pictures":
        items = []
        for i in range(5):
            item = {"type": "imageGeneration", "id": str(i), "savedPath": private}
            notify("item/started", thread, item=item)
            item.update({"fileId": private} if i == 0 else {"result": picture})
            items.append(item)
            notify("item/completed", thread, item=item)
        notify("item/completed", thread, item={"type": "agentMessage", "text": "after"})
        finish(thread, items=items)
    elif scenario in ("bad-image", "image-quota"):
        item = {"type": "imageGeneration", "id": "pic", "result": private}
        if scenario == "image-quota":
            item["failure"] = {"type": "usageLimitExceeded"}
        notify("item/completed", thread, item=item)
        finish(thread)
    elif scenario in ("usageLimitExceeded", "rateLimitExceeded", "other", "unauthorized"):
        finish(thread, status="failed", code=scenario)
    elif scenario not in ("wait", "slow"):
        notify("thread/tokenUsage/updated", thread, tokenUsage={"last": {"outputTokens": 7}})
        finish(thread, scenario)


for line in sys.stdin:
    request = json.loads(line)
    record(request)
    method = request.get("method")
    params = request.get("params", {})
    if not method:
        response(request)
        continue
    if "id" not in request:
        continue
    result = {}
    if method == "initialize":
        assert not any(k.startswith("OPENAI_") or k == "CODEX_API_KEY" for k in os.environ)
        assert 'cli_auth_credentials_store="keyring"' in sys.argv
        assert 'model_provider="openai"' in sys.argv
        assert 'analytics.enabled=false' in sys.argv
        for flag in ("code_mode_host", "image_generation"):
            assert sys.argv[sys.argv.index(flag)-1] == "--enable"
        for flag in ("shell_tool", "unified_exec", "code_mode", "apps", "plugins", "hooks",
                     "browser_use", "computer_use", "multi_agent", "view_image", "sleep_tool",
                     "request_permissions_tool"):
            assert sys.argv[sys.argv.index(flag)-1] == "--disable"
    elif method == "account/read":
        result = {"account": {"type": "apiKey" if MODE == "api" else "chatgpt",
                              "accountId": private, "workspaceName": private} if signed_in else None}
    elif method == "account/logout":
        signed_in = False
    elif method == "account/login/start":
        signed_in = MODE != "fail"
        url = "https://auth.openai.com.evil.invalid/" if MODE == "url" else "https://auth.openai.com/"
        result = {"loginId": "login", "authUrl": url, "token": private}
    elif method == "model/list":
        if not params.get("cursor"):
            result = {"data": [{"id": "external/a", "model": "a"}, {"model": "external/b"}],
                      "nextCursor": "next"}
        else:
            result = {"data": [{"model": "local", "displayName": "Local", "isDefault": True,
                                "supportedReasoningEfforts": [{"reasoningEffort": "low"}]}]}
    elif method == "modelProvider/capabilities/read":
        result = {"imageGeneration": True, "other": private}
    elif method == "account/rateLimits/read":
        result = {"rateLimitsByLimitId": {private: {"limitName": "main", "credits": private,
                  "primary": {"usedPercent": 12, "accountId": private}}}}
    elif method == "config/read":
        result = {"config": {"mcp_servers": {"a": {}, "b": {"enabled": True}}}}
    elif method == "thread/start":
        assert params["approvalPolicy"] == "never" and params["ephemeral"]
        assert params["modelProvider"] == "openai" and not params["allowProviderModelFallback"]
        assert params["environments"] == [] and not list(Path.cwd().iterdir())
        config = params["config"]
        assert config["web_search"] == "disabled"
        assert config["mcp_servers"] == {"a": {"enabled": False}, "b": {"enabled": False}}
        profile = config["permissions"][params["permissions"]]
        assert not profile["network"]["enabled"]
        assert profile["filesystem"] == {":minimal": "read", params["cwd"]: "read"}
        thread = str(len(threads) + 1)
        threads[thread] = None
        result = {"thread": {"id": thread}}
    elif method == "turn/start":
        assert "permissions" not in params and "sandboxPolicy" not in params
        thread = params["threadId"]
        scenario = threads[thread] = params["input"][0]["text"]
        if scenario == "rejected":
            emit({"id": request["id"], "error": {"code": -32602, "message": private}})
            continue
        if scenario == "slow":
            time.sleep(0.3)
        result = {"turn": {"id": "turn-" + thread}}
    elif method == "thread/images/read":
        assert params["index"] == 0 and params["itemId"] == "0"
        assert params["turnId"] == "turn-" + params["threadId"]
        result = {"url": "data:image/png;base64," + picture}
    elif method == "turn/interrupt":
        assert params["turnId"] == "turn-" + params["threadId"]
        finish(params["threadId"], status="interrupted")
    elif method == "unanswered":
        continue
    emit({"id": request["id"], "result": result})
    if method == "account/login/start":
        emit({"method": "account/login/completed", "params": {"success": signed_in, "error": private}})
    if method == "turn/start":
        start(thread, scenario)
