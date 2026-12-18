"""Analyze a cleaned gameplay clip. All public times are seconds in video.mp4."""
from pathlib import Path
import argparse, json, tempfile, csv, os, shutil
import numpy as np, pandas as pd, cv2 as cv
from sklearn.cluster import KMeans
from infer import normalize, detect
import vision as V

def report(p,msg):
    print(json.dumps(dict(progress=p,message=msg)),flush=True)

def samples(path):
    cap=cv.VideoCapture(str(path/'video.mp4'))
    try:
        i=0
        while cap.grab():
            if i%3==0:
                yield cv.resize(cap.retrieve()[1],(1920,1080))
            i+=1
    finally:cap.release()

def xy(M,x,y):
    if M is None:return None
    a,b=V.project(M,[[x/3,y/3]])[0]
    return [round(a,2),round(b,2)] if V.inside(a,b) else None

def screen_events(readings,cuts=()):
    # Require two consecutive readings of the new value. Timestamp is the first observation.
    events=[]
    for key,kind in [('score','goal'),('shots','shot')]:
        for team in 'AB':
            last=prev=None
            for i,(t,row) in enumerate(readings):
                if i and any(readings[i-1][0]<cut<=t for cut in cuts):last=prev=None
                val=row.get(key+'_'+team)
                if not val:prev=None;continue
                n=int(val)
                if prev==n and n!=last:
                    if last is not None and n==last+1:
                        events.append(dict(time=readings[i-1][0],type=kind,team=team,source='scoreboard estimate',count=n))
                    if last is None or n>=last:last=n
                prev=n
    return events

def process(out,a,b,cuts,scoring):
    raw=json.loads((out/'detections.json').read_text())
    rows=raw['rows'];duration=raw['duration']
    limits=sorted({0,len(rows),*[round(x*10) for x in cuts if 0<x<duration]})
    # Bound the memory used by the optical-flow cache.
    starts=[j for u,v in zip(limits,limits[1:]) for j in range(u,v,600)]
    spans=list(zip(starts,starts[1:]+[len(rows)]))
    it=samples(out);features=[];bright=[];readings=[]
    by={}
    for s,(u,v) in enumerate(spans):
        report(69+int(5*s/len(spans)),f'Jerseys and scoreboard {s+1}/{len(spans)}')
        boxes=[];feats=[];puck=[]
        for i in range(u,v):
            im=next(it)
            if scoring and i%10==0:
                readings.append((i/10,{k:V.read_field(im,k,'0123456789',r'\d{1,2}') for k in ['score_A','score_B','shots_A','shots_B']}))
            for k,c,x,y,r,z in rows[i]:
                if k in V.CLASSES:
                    ft,br=V.torso_feature(im,x,y,r,z)
                    boxes.append([i*6,V.CLASSES.index(k),c,x,y,r,z,br]);feats.append(ft)
                if k in ('puck','goal') and c>=V.PUCK_MIN:puck.append([i*6,int(k=='goal'),c,x,y,r,z])
        np.savez(V.det_path(s),arr=np.asarray(boxes,float).reshape(-1,8),feats=np.asarray(feats,np.float32).reshape(-1,384),puck=np.asarray(puck,float).reshape(-1,7))
        d,F=V.load_shot(s)
        ok=(d.cls=='player')&(d.quality>=V.Q_MIN)
        features.extend(F[ok]);bright.extend(d.bright[ok])
        by[s]={'f0':u*6,'f1':(v-1)*6}
    it.close()
    V.by_shot=pd.DataFrame.from_dict(by,orient='index')
    if len(features)<8:raise ValueError('Too few clear player observations. Use a wide gameplay clip with both teams.')
    if len(features)>24000:
        ix=np.linspace(0,len(features)-1,24000,dtype=int)
        features=[features[i] for i in ix];bright=[bright[i] for i in ix]
    km=KMeans(2,n_init=5,random_state=0).fit(np.array(features))
    order=np.argsort([-np.mean(np.array(bright)[km.labels_==i]) for i in range(2)])
    V.CENT=V.unit(km.cluster_centers_[order])
    report(74,'Learned two jersey groups')
    events=screen_events(readings,() if (out/'game1.verified').exists() else cuts);timeline=[];warnings=[]
    if not scoring:warnings.append('Scoreboard reading disabled')
    if V.CENT[0]@V.CENT[1]>.94:warnings.append('Jersey colours may be ambiguous')
    it=samples(out)
    for s,(u,v) in enumerate(spans):
        report(75+int(23*u/len(rows)),f'Mapping section {s+1}/{len(spans)}')
        answer=V.process_shot(s)
        t=answer[0] if answer else pd.DataFrame(columns='frame team shot'.split())
        t=t[t.team!='x']
        pk,_=V.build_track(s,np.load(V.det_path(s))['puck'])
        poss=V.estimate(s,t,pk)
        prev=None
        for team,i,j in V.team_spells(poss.state.to_numpy()):
            if prev and team!=prev[0] and (i-prev[1])*.1<=V.TURN_GAP_S:
                events.append(dict(type='turnover',team=str(team),time=(u+int(i))/10,source='estimated control change'))
            prev=team,j
        V.frames={i*6:cv.resize(next(it),(640,360),interpolation=cv.INTER_AREA) for i in range(u,v)}
        V.groups=dict(list(t.groupby('frame')))
        try:choices=V.calibrate(s)
        except (cv.error,ValueError,np.linalg.LinAlgError):
            choices={};warnings.append(f'Calibration failed in section {s+1}')
        for i in range(u,v):
            f=i*6;opts=sorted(choices.get(f,[]),key=lambda r:r[0]);M=opts[0][2] if opts else None
            if len(opts)>1:
                points=[[220,150],[420,150],[220,265],[420,265]]
                diff=np.median(np.linalg.norm(V.project(M,points)-V.project(opts[1][2],points),axis=1))
                if not np.isfinite(diff) or diff>6:M=None
            state=poss.state.iloc[i-u];people=[];puck=None;carrier=None;best=V.POSS_R
            for r in pk[pk.frame==f].itertuples():
                puck=dict(x=round(r.x,2),y=round(r.y,2),source=r.src,rink=xy(M,r.x,r.y))
            for r in V.groups.get(f,t.iloc[:0]).itertuples():
                if puck and state in ('A','B') and r.team==state:
                    dist=np.hypot(puck['x']-r.foot_x,puck['y']-r.foot_y)/max(1,r.box_h)
                    if dist<=best:best=dist;carrier=len(people)
                people.append(dict(id=r.player_id,team=r.team,kind=r.cls,box=[r.x1,r.y1,r.x2,r.y2],confidence=r.team_conf,rink=xy(M,r.foot_x,r.foot_y)))
            timeline.append(dict(t=i/10,section=s,people=people,puck=puck,carrier=carrier,state=state,mapped=M is not None))
        V.feats.cache_clear();V.frames.clear()
    it.close()
    result=dict(version=1,teams={'A':a,'B':b},width=1920,height=1080,duration=duration,hz=10,frames=timeline,events=sorted(events,key=lambda e:e['time']),warnings=warnings,readings=readings)
    tmp=out/'timeline.tmp'
    tmp.write_text(json.dumps(result,allow_nan=False,separators=(',',':')))
    os.replace(tmp,out/'timeline.json')
    report(100,'Ready')

def run():
    arg=argparse.ArgumentParser()
    arg.add_argument('--input',type=Path,required=True);arg.add_argument('--output',type=Path,required=True)
    arg.add_argument('--weights',type=Path,default=Path(__file__).parent/'models/best.pt')
    arg.add_argument('--team-a',default='Light');arg.add_argument('--team-b',default='Dark')
    arg.add_argument('--cuts',type=float,nargs='*',default=[])
    arg.add_argument('--scoring',action='store_true')
    arg.add_argument('--device',default='auto');arg.add_argument('--size',type=int,default=1280)
    arg.add_argument('--resume',action='store_true',help='Reuse detections in this output folder for the same clip')
    args=arg.parse_args();out=args.output;out.mkdir(parents=True,exist_ok=True)
    if not args.resume:
        if (out/'timeline.json').exists():raise ValueError('Choose a new output directory or use --resume')
        report(1,'Preparing replay' if (out/'game1.verified').exists() else 'Preparing clean replay');normalize(args.input,out)
        detect(out,args.weights,args.size,args.device,report)
    with tempfile.TemporaryDirectory() as temp:
        V.cache=Path(temp)
        process(out,args.team_a,args.team_b,args.cuts,args.scoring)
if __name__=='__main__':run()
