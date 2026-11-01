# Local protocol fixture, used only by Rust tests. It never calls a provider.
import base64, json, pathlib, sys
logged = False
active = False
calls = pathlib.Path(__file__).with_suffix('.calls')
def emit(value):
    try:
        print(json.dumps(value), flush=True)
    except BrokenPipeError:
        pass  # Keep running like a CLI whose reader has gone away.
def notification(method, params):
    emit({'method': method, 'params': params})
def completed(status='completed'):
    global active
    active = False
    notification('turn/completed', {'threadId': 'fixture-thread', 'turn': {'id': 'fixture-turn', 'status': status, 'items': [{'type':'agentMessage','phase':'final_answer','text':'{"facts":[]}' }]}})
for line in sys.stdin:
    request = json.loads(line)
    with calls.open('a') as log:
        log.write(json.dumps(request) + '\n')
    method = request.get('method')
    params = request.get('params', {})
    if method is None:
        assert request['error']['code'] == -32601
        completed()
        continue
    if 'id' not in request:
        continue
    result = {}
    if method == 'initialize':
        assert 'cli_auth_credentials_store="keyring"' in sys.argv
        assert 'model_provider="openai"' in sys.argv
        for feature in ['shell_tool','unified_exec','plugins','apps','hooks','browser_use','multi_agent']:
            assert feature in sys.argv
    elif method == 'account/read':
        account_type = 'apiKey' if MODE == 'api' else 'chatgpt' if logged or MODE not in ['login','login-fail'] else None
        result = {'account': {'type':account_type} if account_type else None}
    elif method == 'model/list':
        result = {'data':[{'model':'fixture-model','displayName':'Fixture','isDefault':True,'supportedReasoningEfforts':[]}]}
    elif method == 'modelProvider/capabilities/read':
        result = {'imageGeneration':True}
    elif method == 'account/login/start':
        logged = MODE != "login-fail"
        result = {'loginId':'fixture-login','authUrl':'https://auth.openai.com/fixture'}
    elif method == 'config/read':
        if MODE == 'oversized':
            emit({'id':request['id'],'result':{'padding':'x' * (33 * 1024 * 1024)}})
            continue
        result = {'config':{'mcp_servers':{'fixture':{'command':'never-execute'}}}}
    elif method == 'thread/start':
        assert params['modelProvider'] == 'openai' and params['allowProviderModelFallback'] is False
        assert params['approvalPolicy'] == 'never' and params['ephemeral'] is True
        assert params['config']['mcp_servers']['fixture']['enabled'] is False
        assert params['config']['web_search'] == 'disabled'
        assert params['config']['features']['image_generation'] == MODE.startswith('image')
        assert params['permissions'] == 'bookloom_analysis' and 'sandbox' not in params
        assert params['config']['permissions']['bookloom_analysis']['filesystem'][':minimal'] == 'read'
        result = {'thread':{'id':'fixture-thread'}}
    elif method == 'turn/start':
        assert 'permissions' not in params and 'sandboxPolicy' not in params
        if MODE == 'rejected':
            emit({'id':request['id'],'error':{'code':-32602,'message':'invalid sandbox access params private credential fixture'}})
            continue
        result = {'turn':{'id':'fixture-turn'}}
        active = True
    elif method == 'turn/interrupt':
        # Like the app-server, an interrupt is answered when its turn stops;
        # one sent to a finished turn is never answered.
        if not active:
            continue
        completed('interrupted')
    elif method == 'private/error':
        emit({'id':request['id'],'error':{'code':-1,'message':'private-token-fixture'}})
        continue
    emit({'id':request['id'],'result':result})
    if method == 'account/login/start' and MODE == 'login-fail':
        notification('account/login/completed', {'success':False, 'error':'private credential fixture'})
    if method == 'turn/start':
        if MODE == 'die':
            sys.exit(0)
        if MODE == 'normal':
            emit({'id':900,'method':'item/tool/call','params':{'threadId':'fixture-thread','tool':'shell'}})
        if MODE.startswith('image'):
            assert params['outputSchema'] is None
            notification('item/started', {'threadId':'fixture-thread','item':{'type':'imageGeneration','id':'image-1','status':'in_progress','result':''}})
            if MODE == 'image-double':
                notification('item/started', {'threadId':'fixture-thread','item':{'type':'imageGeneration','id':'image-2','status':'in_progress','result':''}})
            elif MODE != "image-cancel":
                data = base64.b64encode(b'\x89PNG\r\n\x1a\n' + b'\0' * 24).decode() if MODE == 'image' else base64.b64encode(b'private-token-fixture').decode()
                notification('item/completed', {'threadId':'fixture-thread','item':{'type':'imageGeneration','id':'image-1','status':'completed','result':data,'savedPath':'/private/never-read-this-path'}})
