from fastapi import FastAPI,HTTPException,Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path
import game1
import json,os,uuid,sys,subprocess,time,shutil,threading,math,secrets
from concurrent.futures import ThreadPoolExecutor
from starlette.responses import Response

here=Path(__file__).resolve().parent
app=FastAPI(title='RinkVision')
@app.middleware('http')
async def auth(request:Request,call_next):
    password=os.getenv('RV_PASSWORD')
    if not request.url.path.startswith('/internal/') and password and request.url.path!='/api/health':
        import base64
        expected='Basic '+base64.b64encode(('demo:'+password).encode()).decode()
        if not secrets.compare_digest(request.headers.get('authorization','').encode(),expected.encode()):
            return Response(status_code=401,headers={'WWW-Authenticate':'Basic realm="RinkVision"'})
    return await call_next(request)
with open("/secrets/rv/config") as config_file:os.environ.update(json.load(config_file))
import re,modal,hashlib
from fastapi.responses import StreamingResponse
from google.cloud import storage,firestore
from google.api_core.exceptions import PreconditionFailed
from google.auth.transport.requests import Request as Refresh
import google.auth
assert os.environ['RV_PASSWORD']
store=storage.Client().bucket(os.environ['BUCKET'])
db=firestore.Client(database='rinkvision').collection('matches')
def obj(k,name):return store.blob(k+'/'+name)
def ref(k):
    if not re.fullmatch('[a-f0-9]{32}',k):raise HTTPException(404)
    return db.document(k)
def lookup(k):
    d=ref(k).get().to_dict()
    if not d:raise HTTPException(404)
    return d
def public(d):
    return {k:d[k] for k in ('id','created','a','b','state','message','progress')}
@app.get('/api/health')
def health():return {'status':'up'}
@app.get('/api/matches')
def history():
    return [public(x.to_dict()) for x in db.order_by('created',direction='DESCENDING').limit(100).stream() if x.get('state')!='uploading']
@app.get('/api/matches/{key}')
def job(key:str):
    if key=='demo':return json.loads((here/'demo/meta.json').read_text())
    return public(lookup(key))
@app.post('/api/matches')
def begin(body:dict,request:Request):
    origin=request.headers.get('origin','')
    if origin!='https://'+request.headers['host']:raise HTTPException(403,'Open the Cloud Run URL directly.')
    a,b=[str(body.get(k,'')).strip() for k in ('a','b')]
    size=body.get('size')
    filename=str(body.get('filename',''))
    if not a or not b or max(len(a),len(b))>24:raise HTTPException(400,'Check team names')
    if not filename.lower().endswith('.mp4') or type(size)!=int or size<=0:raise HTTPException(400,'Select an MP4.')
    if game1.matches(filename):
        if size!=game1.SIZE:raise HTTPException(400,'Select the original game1.mp4.')
    elif size>300*1024**2:raise HTTPException(413,'Choose a clip up to 300 MB.')
    try:cuts=[float(x) for x in body.get('cuts','').split(',') if x.strip()]
    except Exception:raise HTTPException(400,'Invalid cut times')
    if len(cuts)>100 or not all(math.isfinite(x) and x>0 for x in cuts):raise HTTPException(400,'Check cut times')
    k=uuid.uuid4().hex
    url=obj(k,'input.mp4').create_resumable_upload_session(content_type='video/mp4',size=size,origin=origin,if_generation_match=0)
    ref(k).create(dict(id=k,a=a,b=b,size=size,filename=filename,cuts=cuts,scoring=bool(body.get('scoring')),created=time.time(),state='uploading',message='Uploading',progress=0,origin=origin))
    return dict(id=k,url=url)
@app.post('/api/matches/{key}/finish')
def finish(key:str):
    d=lookup(key)
    if d['state']!='uploading':return public(d)
    src=obj(key,'input.mp4')
    src.reload()
    if src.size!=d['size']:raise HTTPException(400,'Incomplete upload')
    creds,_=google.auth.default()
    creds.refresh(Refresh())
    def sign(name,method):
        return obj(key,name).generate_signed_url(version='v4',expiration=86400,method=method,service_account_email=os.environ['SIGNER'],access_token=creds.token)
    token=secrets.token_hex(32)
    task=dict(d,token=token,callback=d['origin']+'/internal/'+key,source=sign('input.mp4','GET'))
    for name in ('video.mp4','timeline.json'):task[name]=sign(name,'PUT')
    try:obj(key,'start').upload_from_string('1',if_generation_match=0)
    except PreconditionFailed:return public(lookup(key))
    ref(key).update(dict(state='processing',message='Waiting for GPU',digest=hashlib.sha256(token.encode()).hexdigest()))
    try:
        call=modal.Function.from_name('rinkvision-production','process').spawn(task)
        ref(key).update(dict(call=call.object_id))
    except Exception:
        ref(key).update(dict(state='failed',message='Could not confirm GPU start. Check Modal.'))
    return public(lookup(key))
@app.post('/internal/{key}')
def progress(key:str,body:dict,request:Request):
    d=lookup(key)
    if not secrets.compare_digest(d.get('digest',''),hashlib.sha256(request.headers.get('x-job-key','').encode()).hexdigest()):raise HTTPException(403)
    if d['state']!='ready':
        ref(key).update({k:body[k] for k in ('progress','message','state')})
    return {'ok':True}
@app.get('/api/matches/{key}/{asset}')
def content(key:str,asset:str,request:Request):
    if asset not in ('timeline.json','video.mp4'):raise HTTPException(404)
    if key=='demo':return FileResponse(here/'demo'/asset)
    if lookup(key)['state']!='ready':raise HTTPException(409)
    blob=obj(key,asset);blob.reload()
    size=blob.size;start=0;end=size-1;code=200
    headers={'Accept-Ranges':'bytes','Cache-Control':'private, no-store'}
    raw=request.headers.get('range')
    if raw:
        m=re.fullmatch(r'bytes=(\d+)-(\d*)',raw)
        if not m:raise HTTPException(416)
        start=int(m[1]);end=min(end,int(m[2] or end),start+8*1024**2-1)
        if start>end:raise HTTPException(416)
        headers['Content-Range']=f'bytes {start}-{end}/{size}'
        headers['Content-Length']=str(end-start+1)
        code=206
    def stream():
        for i in range(start,end+1,4194304):
            yield blob.download_as_bytes(start=i,end=min(end,i+4194303))
    return StreamingResponse(stream(),status_code=code,headers=headers,media_type='video/mp4' if asset.endswith('.mp4') else 'application/json')
@app.get('/film.mp4')
def film():return FileResponse(here/'demo/film.mp4')
app.mount('/',StaticFiles(directory=here/'frontend/dist',html=True))
