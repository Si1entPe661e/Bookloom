# Local protocol fixture, used only by Rust tests. It never calls a provider.
import json, pathlib, sys
logged = False
calls = pathlib.Path(__file__).with_suffix('.calls')
def emit(value):
    print(json.dumps(value), flush=True)
def notification(method, params):
    emit({'method': method, 'params': params})
def completed(status='completed'):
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
        for feature in ['shell_tool','unified_exec','plugins','apps','hooks','image_generation','browser_use','multi_agent']:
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
        result = {'config':{'mcp_servers':{'fixture':{'command':'never-execute'}}}}
    elif method == 'thread/start':
        assert params['modelProvider'] == 'openai' and params['allowProviderModelFallback'] is False
        assert params['approvalPolicy'] == 'never' and params['ephemeral'] is True
        assert params['config']['mcp_servers']['fixture']['enabled'] is False
        assert params['config']['web_search'] == 'disabled'
        assert params['permissions'] == 'bookloom_analysis' and 'sandbox' not in params
        assert params['config']['permissions']['bookloom_analysis']['filesystem'][':minimal'] == 'read'
        result = {'thread':{'id':'fixture-thread'}}
    elif method == 'turn/start':
        assert 'permissions' not in params and 'sandboxPolicy' not in params
        if MODE == 'rejected':
            emit({'id':request['id'],'error':{'code':-32602,'message':'invalid sandbox access params private credential fixture'}})
            continue
        result = {'turn':{'id':'fixture-turn'}}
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
    if method == 'turn/interrupt':
        completed('interrupted')
