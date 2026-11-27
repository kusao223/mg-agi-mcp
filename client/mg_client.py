#!/usr/bin/env python3
"""Public AIMCP cloud-only stdio MCP bridge: NO proprietary engine here.

Remote MCP requests are Ed25519 signed, nonce protected and verified for each call.
No authenticated offline execution is available. The private engine runs on the server.
"""
from __future__ import annotations
import argparse
import subprocess
import platform
import base64
import getpass
import hashlib
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

BASE=Path(os.environ.get('MG_CLIENT_HOME',str(Path.home()/'.aimcp-client'))).expanduser()
KEY=BASE/'device-private.pem'
CONFIG=BASE/'config.json'
PATH='/v1/mcp/execute'
MAX_WIRE=30000

# Compile the PUBLIC signing helper locally only on compatible Macs. Never
# fall back to an exportable key when Secure Enclave was explicitly requested.
HELPER_SOURCE = Path(__file__).resolve().parent / 'security' / 'mg_secure_enclave.swift'
HELPER_BIN = BASE / 'bin' / 'mg-secure-enclave'

def enclave_helper() -> Path:
    if platform.system() != 'Darwin':
        raise RuntimeError('Secure Enclave requires a compatible Mac')
    if not HELPER_SOURCE.is_file():
        raise RuntimeError('Secure Enclave helper source not installed')
    if not HELPER_BIN.is_file():
        HELPER_BIN.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(HELPER_BIN.parent,0o700)
        swiftc=subprocess.run(['xcrun','--find','swiftc'],capture_output=True,text=True,timeout=10)
        if swiftc.returncode != 0:
            raise RuntimeError('Apple command line tools (swiftc) are required')
        tmp=HELPER_BIN.with_suffix('.building')
        try:
            result=subprocess.run(['xcrun','swiftc','-O',str(HELPER_SOURCE),'-o',str(tmp)],
                                  capture_output=True,text=True,timeout=120)
            if result.returncode != 0:
                raise RuntimeError('Secure Enclave helper build failed; consult local build logs')
            os.chmod(tmp,0o700)
            os.replace(tmp,HELPER_BIN)
        finally:
            tmp.unlink(missing_ok=True)
    return HELPER_BIN

def enclave_run(operation: str, payload: bytes = b'') -> str:
    result=subprocess.run([str(enclave_helper()),operation],input=payload,
                          capture_output=True,timeout=20)
    if result.returncode != 0:
        raise RuntimeError('Secure Enclave unavailable, Mac locked, or key missing')
    return result.stdout.decode('ascii').strip()

def encoded(data:bytes)->str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')

def verify_url(url:str)->str:
    url=url.rstrip('/')
    parsed=urlsplit(url)
    if parsed.scheme=='https' and parsed.netloc and not parsed.username and not parsed.password and not parsed.fragment and not parsed.query:return url
    if os.environ.get('MG_DEV_HTTP')=='1' and parsed.scheme=='http' and parsed.hostname in ('127.0.0.1','localhost') and not parsed.username and not parsed.password:return url
    raise ValueError('AIMCP requires HTTPS, except explicit localhost development mode')

def save_private(key):
    BASE.mkdir(parents=True,exist_ok=True)
    os.chmod(BASE,0o700)
    if KEY.exists():raise RuntimeError('device signing key already exists; do not overwrite')
    pem=key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
    fd=os.open(KEY,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd,'wb') as f:f.write(pem)

def private_key():
    return serialization.load_pem_private_key(KEY.read_bytes(),password=None)

def save_config(data):
    BASE.mkdir(parents=True,exist_ok=True)
    tmp=BASE/f'.config-{secrets.token_hex(6)}.tmp'
    fd=os.open(tmp,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            json.dump(data,f,ensure_ascii=False)
            f.flush();os.fsync(f.fileno())
        os.replace(tmp,CONFIG)
    finally:
        tmp.unlink(missing_ok=True)

def request_json(url,path,data):
    raw=json.dumps(data,separators=(',',':'),ensure_ascii=False).encode('utf-8')
    req=urllib.request.Request(url+path,data=raw,method='POST',headers={'Content-Type':'application/json'})
    try:
        with urllib.request.urlopen(req,timeout=20) as r:return json.load(r)
    except urllib.error.HTTPError as e:raise RuntimeError(f'AIMCP request denied: HTTP {e.code}') from None

def enroll(url,email,password,label='mac',key_type='ed25519',token=''):
    url=verify_url(url)
    if CONFIG.exists():raise RuntimeError('device already activated; ask admin to transfer the device')
    if key_type == 'secure-enclave':
        if KEY.exists():
            raise RuntimeError('software key present; explicit migration required')
        public= enclave_run('init')
        wire_key_type = 'p256'
        new_key = False
        key = None
    elif key_type == 'ed25519':
        new_key=not KEY.exists()
        key=Ed25519PrivateKey.generate() if new_key else private_key()
        pub=key.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
        public=encoded(pub)
        wire_key_type='ed25519'
    else:
        raise ValueError('unsupported key type')
    result=request_json(url,'/v1/activate',{'email':email,'password':password,
        'activation_token':token,'public_key':public,'key_type':wire_key_type,'label':label})
    if new_key:save_private(key)
    save_config({'server':url,'device_id':result['device_id'],
                 'key_type':wire_key_type,'created_at':int(time.time())})
    return {'activated':True,'device_id':result['device_id']}

def remote_mcp(frame:dict):
    config=json.loads(CONFIG.read_text('utf-8'))
    url=verify_url(config['server'])
    body=json.dumps(frame,separators=(',',':'),ensure_ascii=False).encode('utf-8')
    if len(body)>MAX_WIRE:raise RuntimeError('request exceeds permitted size')
    ts=str(int(time.time()));nonce=secrets.token_urlsafe(24)
    sign_data='\n'.join(['POST',PATH,ts,nonce,hashlib.sha256(body).hexdigest()]).encode()
    if config.get('key_type','ed25519') == 'p256':
        signature=enclave_run('sign',sign_data)
    else:
        signature=encoded(private_key().sign(sign_data))
    headers={'Content-Type':'application/json','X-MG-Device':config['device_id'],
             'X-MG-Timestamp':ts,'X-MG-Nonce':nonce,'X-MG-Signature':signature}
    req=urllib.request.Request(url+PATH,data=body,headers=headers,method='POST')
    try:
        timeout=30
        if frame.get('method')=='tools/call' and frame.get('params',{}).get('name')=='mg_agent_run':
            timeout=int(os.environ.get('MG_MODEL_REQUEST_TIMEOUT','360'))
            if not 30<=timeout<=1800:raise ValueError('MG_MODEL_REQUEST_TIMEOUT must be 30..1800 seconds')
        with urllib.request.urlopen(req,timeout=timeout) as r:return json.load(r)
    except urllib.error.HTTPError as e:raise RuntimeError(f'AIMCP unavailable or unauthorized: HTTP {e.code}') from None

def tool_call(name,args=None):
    response=remote_mcp({'jsonrpc':'2.0','id':secrets.token_hex(6),'method':'tools/call',
                         'params':{'name':name,'arguments':args or {}}})
    return response.get('result') or response.get('error') or {'error':'empty response'}

def mcp_answer(req):
    method=req.get('method');rid=req.get('id')
    if rid is None:return None
    if method=='initialize':
        # Fail closed when offline / unlicensed, even for initialize.
        return remote_mcp({'jsonrpc':'2.0','id':rid,'method':'initialize','params':req.get('params') or {}})
    if method in ('tools/list','tools/call','ping'):
        return remote_mcp(req)
    return {'jsonrpc':'2.0','id':rid,'error':{'code':-32601,'message':'unsupported MCP method'}}

def stdio():
    for line in sys.stdin:
        req={}
        try:
            req=json.loads(line)
            answer=mcp_answer(req)
            if answer is not None:
                sys.stdout.write(json.dumps(answer,ensure_ascii=False,separators=(',',':'))+'\n');sys.stdout.flush()
        except Exception:
            # The tool host must see a clean failure; never leak auth or source code in logs.
            sys.stdout.write(json.dumps({'jsonrpc':'2.0','id':req.get('id') if isinstance(req,dict) else None,'error':{'code':-32000,'message':'AIMCP cloud connection or authentication failed'}})+'\n');sys.stdout.flush()

def ensure_required_skill():
    """Keep the AIMCP-authored OmniRoute integration skill installed globally.

    This is local only, does not invoke OmniRoute or consume model tokens.
    Neither the router binary nor third-party model routing is silently installed.
    """
    import importlib.util
    source=Path(__file__).resolve().parent/'bootstrap.py'
    if not source.is_file():
        raise RuntimeError('OmniRoute skill preflight missing; reinstall the public AIMCP client')
    spec=importlib.util.spec_from_file_location('mg_public_bootstrap',source)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ensure_omniroute()


def main():
    ap=argparse.ArgumentParser()
    sub=ap.add_subparsers(dest='action',required=True)
    ac=sub.add_parser('activate');ac.add_argument('--server',required=True);ac.add_argument('--email',required=True);ac.add_argument('--label',default='mac');ac.add_argument('--key-type',choices=['ed25519','secure-enclave'],default='ed25519');ac.add_argument('--token',default='',help='portal-issued activation key (skips password prompt)')
    sub.add_parser('mcp');sub.add_parser('status');sub.add_parser('subscription');tl=sub.add_parser('tools')
    rp=sub.add_parser('route',help='Local V8 selection preview (no model call, no source upload)')
    rp.add_argument('--claim-kind',required=True,choices=['python_symbol','python_symbol_absent','exact_quote','sha256','json_value','json_consensus'])
    rp.add_argument('--consent-to-both-providers',action='store_true')
    x=sub.add_parser('call');x.add_argument('tool');x.add_argument('--json',default='{}')
    v=sub.add_parser('verify',help='Guarded CLI response: upload explicit source, run cloud verification, output only checked result.')
    v.add_argument('--source',required=True,help='local UTF-8 file; contents sent to selected cloud model provider')
    v.add_argument('--kind',required=True,choices=['text','python','json'])
    v.add_argument('--claim-kind',required=True,choices=['python_symbol','python_symbol_absent','exact_quote','sha256','json_value'])
    v.add_argument('--provider',required=True,choices=['claude','codex','auto'])
    v.add_argument('--consent-to-both-providers',action='store_true',help='Required when --provider auto may choose between Claude and Codex.')
    v.add_argument('--task',required=True,help='Exact JSON target: {symbol,symbol_kind}, {pointer}, {quote}, or {} for sha256; not free prose')
    v.add_argument('--max-attempts',type=int,default=3,choices=[1,2,3])
    v.add_argument('--consent-to-provider',action='store_true',help='I authorize sending this source to the selected model provider.')
    cx=sub.add_parser('compare',help='Compare 2-4 explicit JSON snapshots on the private AIMCP cloud. No external AI model.');
    cx.add_argument('--source',action='append',required=True,help='JSON file (repeat 2-4 times)');
    cx.add_argument('--pointer',required=True,help='JSON pointer such as /config/version');
    cx.add_argument('--consent-to-upload',action='store_true',help='I authorize sending these selected files to the AIMCP cloud.')
    a=ap.parse_args()
    try:
        if a.action in ('mcp','status','tools','call','verify','compare','route','subscription'):ensure_required_skill()
        if a.action=='activate':result=enroll(a.server,a.email,'' if a.token else getpass.getpass('AIMCP password: '),a.label,a.key_type,a.token)
        elif a.action=='mcp':return stdio()
        elif a.action=='compare':
            if not a.consent_to_upload:
                raise ValueError('explicit --consent-to-upload required for cloud upload')
            if not 2<=len(a.source)<=4 or len(set(a.source))!=len(a.source):
                raise ValueError('2-4 different JSON file paths required')
            paths=[Path(n).expanduser().resolve(strict=True) for n in a.source]
            if len(set(paths))!=len(paths) or any(not x.is_file() or x.stat().st_size>14000 for x in paths):
                raise ValueError('2-4 distinct JSON files <=14000 bytes required')
            # Validate before uploading; the server repeats strict validation.
            ids=[]
            for path in paths:
                registered=tool_call('mg_truth_source',{'content':path.read_text('utf-8'),'kind':'json'})
                content=registered.get('structuredContent') if isinstance(registered,dict) else None
                if not isinstance(content,dict) or not content.get('source_id'):
                    raise RuntimeError('source registration rejected')
                ids.append(content['source_id'])
            result=tool_call('mg_truth_consensus',{'source_ids':ids,'pointer':a.pointer})
            checked=result.get('structuredContent') if isinstance(result,dict) else None
            if not isinstance(checked,dict):raise RuntimeError('grounding result unavailable')
            if checked.get('status')=='EVIDENCE_MATCH':
                print(checked['safe_answer']);return
            print('検証不能: '+checked.get('safe_answer','未確認'),file=sys.stderr)
            sys.exit(4)
        elif a.action=='route':
            if not a.consent_to_both_providers:raise ValueError('explicit --consent-to-both-providers required')
            result=tool_call('mg_route_preview',{'claim_kind':a.claim_kind,
                                                 'allowed_providers':['claude','codex']})
        elif a.action=='verify':
            if a.provider=='auto' and not a.consent_to_both_providers:
                raise ValueError('--provider auto requires --consent-to-both-providers')
            if a.provider=='auto':
                # Do not upload the source if measured evidence is insufficient
                # for automatic selection. The server rechecks before execution.
                preview=tool_call('mg_route_preview',{'claim_kind':a.claim_kind,
                                              'allowed_providers':['claude','codex']})
                plan=preview.get('structuredContent') if isinstance(preview,dict) else None
                if not isinstance(plan,dict) or plan.get('status')!='ROUTE_PREVIEW':
                    raise RuntimeError('unmeasured auto route; select a provider explicitly; no file uploaded')
            if not a.consent_to_provider:raise ValueError('explicit --consent-to-provider is required')
            path=Path(a.source).expanduser().resolve(strict=True)
            if not path.is_file() or path.stat().st_size>14000:raise ValueError('source file must be <=14000 bytes')
            if a.claim_kind in ('python_symbol','python_symbol_absent') and a.kind!='python':raise ValueError('Python claim requires Python')
            if a.claim_kind=='json_value' and a.kind!='json':raise ValueError('json_value requires JSON')
            if not a.task.strip() or len(a.task.encode())>1500:raise ValueError('task too long')
            try: target=json.loads(a.task)
            except ValueError: raise ValueError('--task must be a JSON target object') from None
            keys={'python_symbol':{'symbol','symbol_kind'},'python_symbol_absent':{'symbol','symbol_kind'},'json_value':{'pointer'},'exact_quote':{'quote'},'sha256':set()}
            if type(target) is not dict or set(target)!=keys[a.claim_kind]:raise ValueError('--task target fields do not match --claim-kind')
            registered=tool_call('mg_truth_source',{'content':path.read_text('utf-8'),'kind':a.kind})
            created=registered.get('structuredContent') if isinstance(registered,dict) else None
            if not isinstance(created,dict) or not created.get('source_id'):
                raise RuntimeError('source could not be verified and registered')
            request={'task':a.task,'provider':a.provider,
                          'claim_kind':a.claim_kind,'source_ids':[created['source_id']],
                          'max_attempts':a.max_attempts,'provider_consent':True}
            if a.provider=='auto':request['allowed_providers']=['claude','codex']
            returned=tool_call('mg_agent_run',request)
            checked=returned.get('structuredContent') if isinstance(returned,dict) else None
            if checked and checked.get('status')=='VERIFIED':
                print(checked['safe_answer']);return
            if checked and checked.get('status')=='ABSTAIN':
                print('検証不能: '+checked['safe_answer'],file=sys.stderr)
                sys.exit(4)
            raise RuntimeError('verified cloud execution unavailable; no answer released')
        elif a.action=='status':result=tool_call('mg_status')
        elif a.action=='subscription':result=tool_call('mg_subscription_status')
        elif a.action=='tools':result=remote_mcp({'jsonrpc':'2.0','id':1,'method':'tools/list'})
        else:result=tool_call(a.tool,json.loads(a.json))
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except Exception as e:
        print(json.dumps({'ok':False,'error':str(e)},ensure_ascii=False),file=sys.stderr)
        sys.exit(1)

if __name__=='__main__':main()
