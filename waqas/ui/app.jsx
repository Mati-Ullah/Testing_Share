import React from 'react'
import {createRoot} from 'react-dom/client'
import {recover,valueAt} from './score.js'
import './style.css'
const {useState,useEffect,useRef,useMemo,useLayoutEffect}=React

/* ---------- helpers ---------- */
const pad=n=>String(n).padStart(2,'0')
const hms=s=>{s=Math.max(0,Math.floor((s||0)+1e-6));return pad(Math.floor(s/3600))+':'+pad(Math.floor(s%3600/60))+':'+pad(s%60)}
const tenth=s=>Math.floor(((s||0)+1e-6)*10)%10
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v))
const parseHms=str=>{const p=String(str).trim().split(':');if(!p.length||p.length>3||p.some(x=>x.trim()===''||isNaN(+x)))return null;return p.reduce((a,b)=>a*60+(+b),0)}
const secs=v=>v<60?v.toFixed(1)+' s':Math.floor(v/60)+'m '+pad(Math.floor(v%60))+'s'
const sAmt=v=>v<10?v.toFixed(1)+' s':Math.round(v).toLocaleString()+' s'
const int=v=>String(Math.round(v))
const metres=v=>v.toFixed(1)+' m'
const fmtSize=b=>b>=1e9?(b/1e9).toFixed(2)+' GB':(b/1e6).toFixed(1)+' MB'
const fmtLen=s=>s==null?'—':Math.floor(s/60)+':'+pad(Math.floor(s%60))
const fmtDate=sec=>new Date(sec*1000).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
const lowerBound=(a,x,key)=>{let lo=0,hi=a.length;while(lo<hi){const m=lo+hi>>1;if(key(a[m])<x)lo=m+1;else hi=m}return lo}
const mean=a=>[a.reduce((s,p)=>s+p[0],0)/a.length,a.reduce((s,p)=>s+p[1],0)/a.length]
const zone=x=>x<75?0:x>125?2:1
const reduced=()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){return false}}

/* Team colours: fixed class lookups, never built at runtime */
const TC={A:{dot:'bg-team-a',fill:'fill-team-a',stroke:'stroke-team-a'},B:{dot:'bg-team-b',fill:'fill-team-b',stroke:'stroke-team-b'}}
const MK={A:{f:'fill-team-a',s:'stroke-team-a'},B:{f:'fill-team-b',s:'stroke-team-b'},ref:{f:'fill-ref',s:'stroke-ref'},'?':{f:'fill-[#bccadb]',s:'stroke-[#bccadb]'}}
const RGB={A:[255,56,91],B:[25,207,114],puck:[0,218,250]}
const KIND={turnover:'Turnover',shot:'Shot on goal',goal:'Goal'}
const KINDS=[{k:'turnover',l:'Turnovers'},{k:'shot',l:'Shots'},{k:'goal',l:'Goals'}]
const ALL_LAYERS=['A','B','Officials','Puck','Carrier','Boxes','Names','Unknown']
const LEVELS=[{s:10,l:'10s'},{s:30,l:'30s'},{s:60,l:'1m'},{s:300,l:'5m'},{s:900,l:'15m'},{s:0,l:'Whole clip'}]
const RATES=[.25,.5,1,1.5,2]
const STEPS=[{l:'Waiting in queue',a:0,b:0},{l:'Preparing video',a:1,b:3},{l:'Finding players and puck',a:4,b:68},{l:'Identifying teams',a:69,b:74},{l:'Mapping the rink',a:75,b:99},{l:'Ready',a:100,b:100}]
const stepOf=p=>Math.max(0,STEPS.findIndex(s=>p>=s.a&&p<=s.b))

const BTN='inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950 disabled:opacity-50'
const PRI=BTN+' bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400'
const SEC=BTN+' border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'
const CARD='rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900'
const CB='grid size-9 shrink-0 place-items-center rounded-md text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40'

/* ---------- icons ---------- */
const ICONS={
 play:<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>,
 pause:<><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/></>,
 stepB:<><path d="M6 5v14"/><path d="M18 6v12l-9-6z" fill="currentColor" stroke="none"/></>,
 stepF:<><path d="M18 5v14"/><path d="M6 6v12l9-6z" fill="currentColor" stroke="none"/></>,
 back10:<><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 3.5V8h4.5"/><text x="12.5" y="15.3" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none">10</text></>,
 fwd10:<><path d="M20.5 12a8.5 8.5 0 1 1-2.5-6"/><path d="M21 3.5V8h-4.5"/><text x="11.5" y="15.3" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none">10</text></>,
 slower:<path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/>,
 faster:<path d="M5 6l6 6-6 6M13 6l6 6-6 6"/>,
 max:<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>,
 min:<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>,
 layers:<><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></>,
 download:<><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/></>,
 upload:<><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 20h16"/></>,
 scissors:<><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.2 8.2L20 20M8.2 15.8L20 4"/></>,
 search:<><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></>,
 plus:<path d="M12 5v14M5 12h14"/>,
 minus:<path d="M5 12h14"/>,
 x:<path d="M6 6l12 12M18 6L6 18"/>,
 check:<path d="M5 12.5l4.5 4.5L19 7"/>,
 sun:<><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
 moon:<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>,
 target:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></>,
 film:<><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></>,
 alert:<><path d="M12 3.5l9.5 17h-19z"/><path d="M12 10v4.5"/><path d="M12 17.5v.01"/></>,
 info:<><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8v.01"/></>,
 chevD:<path d="M6 9l6 6 6-6"/>,
 chevU:<path d="M6 15l6-6 6 6"/>,
 chevL:<path d="M15 6l-6 6 6 6"/>,
 replay:<><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3 3.5V8h4.5"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></>,
 spinner:<path d="M21 12a9 9 0 1 1-6.2-8.6"/>,
 monitor:<><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></>,
 phone:<><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/></>,
}
function Icon({n,className='size-4'}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{ICONS[n]}</svg>}
function Cap({kind,team,className='size-3'}){const f=team?TC[team].fill:'fill-current';return <svg viewBox="0 0 10 10" className={className} aria-hidden="true">{kind==='turnover'?<path d="M5 .6 9.4 5 5 9.4.6 5z" className={f}/>:kind==='shot'?<path d="M5 .8 9.4 9.2H.6z" className={f}/>:<circle cx="5" cy="5" r="3.9" className={f+' stroke-white dark:stroke-zinc-900'} strokeWidth="1.3"/>}</svg>}

function build(raw,job){
 raw={...raw,warnings:(raw.warnings||[]).map(w=>/^scoreboard /i.test(w)?'Scoreboard reading unavailable':w)}
 const d=recover(raw),n=d.frames.length,dur=d.duration
 const ctrl=[],pre=Array.from({length:4},()=>new Float64Array(n+1)),st=new Uint8Array(n)
 const sp={},tracks={A:[],B:[]}
 for(const k of ['A','B'])sp[k]=Object.fromEntries(['w','l','d','c'].map(c=>[c,new Float64Array(n+1)]))
 for(let i=0;i<n;i++){
  const f=d.frames[i],s=st[i]=({A:1,B:2,loose:3})[f.state]||0
  const end=Math.min(dur,f.t+.1)
  for(let v=0;v<4;v++)pre[v][i+1]=pre[v][i]+(s===v?end-f.t:0)
  if(s===1||s===2){
   if(i&&s===st[i-1]&&f.section===d.frames[i-1].section)ctrl.at(-1).e=end
   else ctrl.push({s:f.t,e:end,v:s})
  }
  for(const k of ['A','B']){
   const a=f.people.filter(p=>p.kind==='player'&&p.team===k&&p.rink).map(p=>p.rink),q=sp[k]
   for(const x of ['w','l','d','c'])q[x][i+1]=q[x][i]
   if(a.length<3)continue
   const xs=a.map(p=>p[0]),ys=a.map(p=>p[1])
   let dist=0
   for(let j=0;j<a.length;j++)for(let l=0;l<j;l++)dist+=Math.hypot(xs[j]-xs[l],ys[j]-ys[l])
   q.c[i+1]++;q.w[i+1]+=.3048*(Math.max(...ys)-Math.min(...ys));q.l[i+1]+=.3048*(Math.max(...xs)-Math.min(...xs));q.d[i+1]+=.6096*dist/(a.length*(a.length-1))
   tracks[k][i]=mean(a)
  }
 }
 return {...job,a:d.teams.A,b:d.teams.B,d,dur,n,pre,st,sp,ctrl,tracks,events:d.events,warnings:d.warnings}
}
function at(m,t){
 const i=clamp(Math.floor(t*10),0,m.n-1),f=m.d.frames[i]
 return {...f,state:m.st[i],rawPuck:f.puck,puck:f.puck?.rink}
}
function pair(m,t,kind){
 const a=valueAt(m.d,t,'A',kind),b=valueAt(m.d,t,'B',kind)
 return a||b?{A:a?.value??null,B:b?.value??null}:null
}
function spatial(m,l,r){
 const pts={A:[],B:[],puck:[]},zones={A:[0,0,0],B:[0,0,0],puck:[0,0,0]},path={A:[],B:[]}
 const add=(k,p)=>{if(p){pts[k].push(...p);zones[k][zone(p[0])]++}}
 const a=Math.floor(l*10),b=Math.min(m.n,Math.ceil(r*10))
 for(let i=a;i<b&&r>l;i++){
  const f=m.d.frames[i]
  for(const p of f.people)if(p.kind==='player'&&p.team in pts)add(p.team,p.rink)
  add('puck',f.puck?.rink)
 }
 for(const k of ['A','B']){
  let seg=[]
  const step=Math.max(1,Math.round((b-a)/1200))
  for(let i=a;i<b;i++){
   const p=m.tracks[k][i]
   if(!p||i>a&&m.d.frames[i-1].section!==m.d.frames[i].section){
    if(seg.length>1)path[k].push(seg)
    seg=[]
   }
   if(p&&(!seg.length||i%step===0))seg.push(p)
  }
  if(seg.length>1)path[k].push(seg)
 }
 return {pts:{A:new Float32Array(pts.A),B:new Float32Array(pts.B),puck:new Float32Array(pts.puck)},zones,path}
}
const endpoint=id=>'/api/matches/'+encodeURIComponent(id)
function VideoFrame({fr,layers,names}){
 const puck=fr.rawPuck
 return <svg viewBox="0 0 1920 1080" className="absolute inset-0 h-full w-full pointer-events-none">
 {fr.people.map(({team:k,box:[x,y,r,b]},i)=>{
 const mid=(x+r)/2,h=b-y,c=MK[k]||MK['?']
 return <g key={i}>
 {i===fr.carrier&&layers.includes('Carrier')&&<ellipse cx={mid} cy={b} rx={clamp(h*.82,68,195)} ry={clamp(h*.29,24,69)} fill="#2264ff40" stroke="#1655ff" strokeWidth="6"/>}
 {layers.includes(k==='ref'?'Officials':k==='?'?'Unknown':k)&&<>
 {layers.includes('Boxes')&&<rect x={x} y={y} width={r-x} height={h} fill="none" className={c.s} strokeWidth="4"/>}
 <circle cx={mid} cy={b} r="9" className={c.f} stroke="#132039" strokeWidth="3"/>
 {layers.includes('Names')&&<text x={mid} y={Math.max(28,y-8)} textAnchor="middle" fontSize="27" fontWeight="700" className={c.f} stroke="#111722" strokeWidth="6" paintOrder="stroke">{names[k]||k}</text>}</>}
 </g>})}
 {puck&&layers.includes('Puck')&&<circle cx={puck.x} cy={puck.y} r="20" fill="none" stroke="#ffa600" strokeDasharray={puck.source==='interp'?'10 5':''} strokeWidth="5"/>}
 </svg>
}
function Thumb({id}){return <video src={endpoint(id)+'/video.mp4#t=0.6'} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover"/>}
function save(m,kind,range){
 const csv=kind==='csv'
 const data=csv?['seconds,section,control,projected,puck_x_ft,puck_y_ft,puck_source,carrier_index',...m.d.frames.filter(f=>f.t+.1>range.from&&f.t<range.to).map(f=>[f.t,f.section,f.state,f.mapped,f.puck?.rink?.[0],f.puck?.rink?.[1],f.puck?.source,f.carrier].join(','))].join('\n'):JSON.stringify(m.d)
 const el=document.createElement('a')
 el.href=URL.createObjectURL(new Blob([data],{type:csv?'text/csv':'application/json'}))
 el.download=csv?'range.csv':'timeline.json';el.click();setTimeout(()=>URL.revokeObjectURL(el.href),30000)
}
/* window totals from prefix sums: O(1) for time, O(log n) for spans and events */
function summary(m,l,r){r=Math.max(l,r)

 const i0=clamp(Math.floor(l*10),0,m.n),i1=clamp(Math.ceil(r*10),0,m.n)
 const integral=(v,x)=>{const i=clamp(Math.floor(x*10),0,m.n);return m.pre[v][i]+(m.st[i]===v?Math.max(0,x-i/10):0)}
 const sec=v=>Math.max(0,integral(v,r)-integral(v,l))
 const sp={A:[],B:[]}
 for(let j=lowerBound(m.ctrl,l,x=>x.e);j<m.ctrl.length&&m.ctrl[j].s<r;j++){const x=m.ctrl[j],len=Math.min(x.e,r)-Math.max(x.s,l);if(len>.049)sp[x.v===1?'A':'B'].push(len)}
 const ev=m.events.slice(lowerBound(m.events,l,e=>e.time),lowerBound(m.events,r+1e-9,e=>e.time))

 const s0=i0,s1=l===r?i0:i1
 const shape=k=>{const q=m.sp[k],c=q.c[s1]-q.c[s0];return c?{w:(q.w[s1]-q.w[s0])/c,l:(q.l[s1]-q.l[s0])/c,d:(q.d[s1]-q.d[s0])/c}:null}
 return {A:sec(1),B:sec(2),loose:sec(3),unc:sec(0),sp,ev,shape:{A:shape('A'),B:shape('B')},goals:pair(m,r,'goal'),shots:pair(m,r,'shot')}}
function plainWarnings(ws){const out=new Set();for(const w of ws||[]){if(/scoreboard|reading/i.test(w))continue
 if(/colou?r|jersey|cluster|team/i.test(w))out.add('Team colours may be unreliable for this clip');else if(/map|rink|homograph/i.test(w))out.add('Rink map unavailable for part of this clip');else out.add('Part of this clip could not be analysed')}return [...out]}

/* ---------- small hooks ---------- */
function useThrottle(v,ms){const [x,setX]=useState(v),last=useRef(0),tm=useRef()
 useEffect(()=>{clearTimeout(tm.current);const wait=ms-(performance.now()-last.current)
  if(wait<=0){last.current=performance.now();setX(v)}else tm.current=setTimeout(()=>{last.current=performance.now();setX(v)},wait)},[v,ms])
 useEffect(()=>()=>clearTimeout(tm.current),[])
 return x}
function useTween(v,ms=220){const [x,setX]=useState(v),cur=useRef(v),raf=useRef()
 useEffect(()=>{cancelAnimationFrame(raf.current)
  if(v==null||cur.current==null||reduced()){cur.current=v;setX(v);return}
  const a=cur.current,t0=performance.now()
  const step=now=>{const p=Math.min(1,(now-t0)/ms),val=a+(v-a)*(1-(1-p)**3);cur.current=val;setX(val);if(p<1)raf.current=requestAnimationFrame(step)}
  raf.current=requestAnimationFrame(step);return()=>cancelAnimationFrame(raf.current)},[v])
 return x}

/* ---------- shared UI ---------- */
function Seg({value,onChange,options,label,sm}){return <div role="radiogroup" aria-label={label} className="inline-flex max-w-full rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
 {options.map(o=><button key={o.v} type="button" role="radio" aria-checked={value===o.v} onClick={()=>onChange(o.v)} className={'whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 '+(sm?'h-8 px-2.5 text-[13px] ':'h-9 px-3 text-sm ')+(value===o.v?'bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-white':'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100')}>{o.l}</button>)}</div>}
function Knob({on,player}){return <span className={'flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors '+(on?'bg-blue-600':player?'bg-zinc-600':'bg-zinc-300 dark:bg-zinc-600')}><span className={'size-4 rounded-full bg-white shadow transition-transform '+(on?'translate-x-4':'translate-x-0')}/></span>}
function Notice({tone,children,onClose}){const s=tone==='error'?'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200':'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-100'
 return <div role={tone==='error'?'alert':'status'} className={'flex items-start gap-3 rounded-xl border px-4 py-3 text-sm '+s}><Icon n={tone==='error'?'alert':'info'} className="mt-0.5 size-4 shrink-0"/><div className="flex-1">{children}</div>{onClose&&<button type="button" aria-label="Dismiss" onClick={onClose} className="-m-1 grid size-7 place-items-center rounded-md hover:bg-black/5 dark:hover:bg-white/10"><Icon n="x" className="size-3.5"/></button>}</div>}
function Bar({pct,className='mt-3 h-2'}){return <svg viewBox="0 0 100 2" preserveAspectRatio="none" className={'w-full overflow-hidden rounded-full '+className} aria-hidden="true"><rect width="100" height="2" className="fill-zinc-200 dark:fill-zinc-800"/><rect width={clamp(pct,0,100)} height="2" className="fill-blue-600 dark:fill-blue-500"/></svg>}

/* ---------- rink drawings ---------- */
function RinkBase(){return <rect x=".75" y=".75" width="198.5" height="83.5" rx="28" className="fill-zinc-50 dark:fill-zinc-950"/>}
function RinkLines(){const L='fill-none stroke-zinc-300 dark:stroke-zinc-700'
 return <g strokeWidth=".9">
  <rect x=".75" y=".75" width="198.5" height="83.5" rx="28" className={L} strokeWidth="1.3"/>
  {[11,189].map(x=><line key={x} x1={x} x2={x} y1="6" y2="79" className={L}/>)}
  {[75,125].map(x=><line key={x} x1={x} x2={x} y1=".75" y2="84.25" className="stroke-sky-400/70 dark:stroke-sky-500/50" strokeWidth="1.6"/>)}
  <line x1="100" x2="100" y1=".75" y2="84.25" className={L} strokeWidth="1.4" strokeDasharray="3 2"/>
  {[[100,42.5],[31,20.5],[31,64.5],[169,20.5],[169,64.5]].map(([x,y])=><g key={x+'-'+y}><circle cx={x} cy={y} r="15" className={L}/><circle cx={x} cy={y} r=".9" className="fill-zinc-400 dark:fill-zinc-600"/></g>)}
  <path d="M11 36.5a6 6 0 0 1 0 12M189 36.5a6 6 0 0 0 0 12" className={L}/>
 </g>}


async function getJson(path){
 const r=await fetch(path,{cache:'no-store'})
 if(!r.ok)throw Error('Unable to open this match.')
 return r.json()
}
function Match({id,go,say}){
 const [m,set]=useState(null),[error,bad]=useState(false)
 useEffect(()=>{
 let closed=false
 Promise.all([getJson(endpoint(id)),getJson(endpoint(id)+'/timeline.json')]).then(([j,d])=>{if(!closed)set(build(d,j))}).catch(()=>bad(true))
 return()=>{closed=true}
 },[id])
 return m?<Review m={m} go={go} say={say}/>:<main className="p-12 text-center">{error?'Could not load this match. Open History to check its status.':'Opening match…'}</main>
}
const emptyForm=()=>({file:null,meta:null,a:'',b:'',cuts:'',scoring:false,adv:false})
function App(){
 const [route,setRoute]=useState(()=>location.hash.slice(1)||'home')
 const [dark,setDark]=useState(()=>localStorage.theme!=='light')
 const [jobs,setJobs]=useState([]),[view,setView]=useState('loading'),[rev,retry]=useState(0)
 const [form,setForm]=useState(emptyForm)
 useEffect(()=>{localStorage.theme=dark?'dark':'light';document.body.className='m-0 font-sans antialiased '+(dark?'bg-zinc-950 text-zinc-100':'bg-zinc-50 text-zinc-900')},[dark])
 useEffect(()=>{
 let closed=false,timer
 const refresh=async()=>{try{
 const list=await getJson('/api/matches')
 if(closed)return
 setJobs(list);setView('normal')
 if(list.some(j=>j.state==='processing')&&(route==='history'||route.startsWith('progress-')||route.startsWith('match-')))timer=setTimeout(refresh,1800)
 }catch{if(!closed){setView('error');timer=setTimeout(refresh,5000)}}}
 refresh();return()=>{closed=true;clearTimeout(timer)}
 },[route,rev])
 const [toast,setToast]=useState(null)
 const frame=useRef()
 useEffect(()=>{const f=()=>{setRoute(location.hash.slice(1)||'home');top()};addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f)},[])
 const top=()=>requestAnimationFrame(()=>{if(frame.current)frame.current.scrollTop=0;else window.scrollTo(0,0)})
 const go=r=>{if(location.hash.slice(1)!==r)location.hash=r;setRoute(r);top()}
 const say=msg=>{setToast({msg,id:Math.random()});}
 useEffect(()=>{if(!toast)return;const tm=setTimeout(()=>setToast(null),3200);return()=>clearTimeout(tm)},[toast])

 const open=id=>go('match-'+id)
 const start=j=>{setJobs(old=>[j,...old.filter(x=>x.id!==j.id)]);setForm(emptyForm());go('progress-'+j.id)}
 let page
 if(route==='new')page=<NewAnalysis form={form} setForm={setForm} start={start}/>
 else if(route==='history')page=<History jobs={jobs} open={open} go={go} view={view} setView={()=>retry(x=>x+1)}/>
 else if(/^(match|progress)-/.test(route)){
  const id=route.split('-')[1],j=jobs.find(x=>x.id===id)
  if(j?.state==='failed')page=<Failed job={j} go={go}/>
  else if(j?.state==='processing'||route.startsWith('progress-'))page=!j&&view==='loading'?<main className="p-8">Loading…</main>:<Processing job={j} open={open} go={go}/>
  else page=<Match key={id} id={id} go={go} say={say}/>
 }else page=<Home go={go}/>
 const shell=<div className={(dark?'dark scheme-dark ':'scheme-light ')+'@container flex min-h-screen flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100'}>
  <Header route={route} go={go} dark={dark} setDark={setDark}/>
  <div className="flex-1">{page}</div>
  <footer className="mx-auto w-full max-w-7xl px-4 pb-8 pt-4 text-xs text-zinc-500">RinkVision · Academic prototype · Stats are estimates</footer>
  {toast&&<div className="pointer-events-none sticky bottom-4 z-50 flex justify-center px-4"><div role="status" className="pointer-events-auto rounded-lg bg-zinc-900 px-4 py-2.5 text-sm text-white shadow-lg dark:bg-white dark:text-zinc-900">{toast.msg}</div></div>}
 </div>

 return shell
}
function Header({route,go,dark,setDark}){
 const cur=route.startsWith('match')?'history':route==='processing'?'new':route
 const link=(r,l)=><a href={'#'+r} onClick={e=>{e.preventDefault();go(r)}} aria-current={cur===r?'page':undefined} className={'whitespace-nowrap rounded-lg px-2 py-2 text-sm font-medium transition-colors @md:px-3 '+(cur===r?'bg-zinc-200/70 text-zinc-900 dark:bg-zinc-800 dark:text-white':'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white')}>{l}</a>
 return <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
  <div className="mx-auto flex h-14 max-w-7xl items-center gap-1 px-4">
   <a href="#home" onClick={e=>{e.preventDefault();go('home')}} className="mr-auto flex items-center gap-2 rounded-lg py-1 pr-2 text-[15px] font-semibold tracking-tight"><Icon n="target" className="size-6 text-blue-600 dark:text-blue-500"/>RinkVision</a>
   {link('new','New analysis')}{link('history','History')}
   <button type="button" aria-label={dark?'Switch to light theme':'Switch to dark theme'} onClick={()=>setDark(!dark)} className="ml-1 grid size-9 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"><Icon n={dark?'sun':'moon'}/></button>
  </div>
 </header>}

/* ---------- Home ---------- */
/* film.mp4 is the full film with sound; film-loop.mp4 is its 6-15 s stretch, silent, for the background */
function Home({go}){
 const bg=useRef(),film=useRef(),dlg=useRef(),btn=useRef()
 const [bgOn,setBgOn]=useState(()=>!reduced())
 const on=useRef(bgOn);on.current=bgOn
 useEffect(()=>{const v=bg.current;if(!v)return;v.muted=true;if(bgOn){const p=v.play();p&&p.catch(()=>setBgOn(false))}else v.pause()},[bgOn])
 useEffect(()=>{const d=dlg.current,h=()=>{film.current.pause();if(on.current)bg.current.play().catch(()=>{});btn.current&&btn.current.focus()};d.addEventListener('close',h);return()=>d.removeEventListener('close',h)},[])
 const watch=()=>{bg.current.pause();dlg.current.showModal();const v=film.current;v.currentTime=0;v.muted=false;const p=v.play();p&&p.catch(()=>{})}
 return <main className="mx-auto w-full max-w-7xl px-4 py-6 @3xl:py-8">
  <section className="relative isolate overflow-hidden rounded-2xl bg-[#0c0d10] text-white">
   <video ref={bg} src="film-loop.mp4" poster="film-poster.jpg" muted loop playsInline preload="auto" aria-hidden="true" tabIndex={-1} className="absolute inset-0 -z-10 h-full w-full object-cover"/>
   <div className="absolute inset-0 -z-10 bg-linear-to-t from-black/85 via-black/55 to-black/15 @3xl:bg-linear-to-r @3xl:from-black/95 @3xl:from-25% @3xl:via-black/55 @3xl:via-55% @3xl:to-transparent"/>
   <div className="flex min-h-[28rem] flex-col justify-end p-6 @md:p-10 @3xl:min-h-[34rem] @3xl:justify-center @3xl:p-14">
    <h1 className="max-w-xl text-4xl font-semibold leading-[1.05] tracking-tight @3xl:text-6xl">Read the play.<br/>Review the ice.</h1>
    <p className="mt-4 max-w-md text-base text-zinc-100 @3xl:text-lg">Follow each team on the rink, replay changes of possession and compare movement across any stretch of play.</p>
    <div className="mt-7 flex flex-wrap gap-3">
     <button type="button" className={PRI+' h-11'} onClick={()=>go('match-demo')}><Icon n="play" className="size-3.5"/>Explore 30s demo</button>
     <button ref={btn} type="button" onClick={watch} className={BTN+' h-11 bg-white/10 text-white ring-1 ring-white/30 backdrop-blur hover:bg-white/20'}><Icon n="film"/>Watch film<span className="font-normal text-white/60">0:30</span></button>
    </div>
   </div>
   <button type="button" aria-label={bgOn?'Pause background video':'Play background video'} title={bgOn?'Pause background video':'Play background video'} onClick={()=>setBgOn(!bgOn)} className="absolute bottom-3 right-3 grid size-10 place-items-center rounded-full bg-black/50 text-white/80 ring-1 ring-white/20 transition-colors hover:bg-black/70 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><Icon n={bgOn?'pause':'play'} className="size-3.5"/></button>
  </section>
  <dialog ref={dlg} aria-label="RinkVision film" onClick={e=>{if(e.target===dlg.current)dlg.current.close()}} className="m-auto w-[min(94vw,1100px)] max-w-none border-0 bg-transparent p-0 text-white backdrop:bg-black/85">
   <div className="flex items-center justify-between gap-3 pb-2"><span className="text-sm font-medium">RinkVision film <span className="font-normal text-white/60">· 0:30 · sound on</span></span><button type="button" autoFocus onClick={()=>dlg.current.close()} className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-medium hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><Icon n="x"/>Close</button></div>
   <video ref={film} src="film.mp4" poster="film-poster.jpg" controls playsInline preload="none" className="aspect-video w-full rounded-lg bg-black"/>
  </dialog>
  <div className="mt-5 grid gap-4 @3xl:grid-cols-3">{[['Track the game','Switch player, official and puck overlays independently.'],['Compare intervals','Move the playhead or isolate a time window for both teams.'],['Study the rink','Explore heatmaps, zone shares and formation spacing.']].map(([t,d])=><section key={t} className={CARD+' p-5'}><h2 className="font-semibold">{t}</h2><p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">{d}</p></section>)}</div>
  <details className={CARD+' mt-5 p-5'}><summary className="cursor-pointer font-medium">Model performance and limits</summary><p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">HockeyAI · 313 images · 1280 px detector mAP50 92.1% · puck AP50 71.8%. Game 1 pilot · 55/57 jersey matches · 98/300 possession labels agreed · 1 of 2 eligible turnovers matched. The bundled demo uses 960 px inference and independent jersey clustering. These reference scores do not measure the uploaded clip.</p></details>
 </main>}

/* ---------- New analysis ---------- */
const FAILS={413:'This file is too large for the server. Choose a clip under 300 MB and try again.',429:'The analysis queue is full right now. Wait a few minutes and try again.',400:'We couldn’t use this video. Check that it’s a standard MP4 clip up to 2 minutes, then try again.'}
const cutsOk=s=>s.split(',').map(x=>x.trim()).filter(Boolean).every(x=>/^\d+(\.\d+)?$/.test(x)&&+x>0)
function NewAnalysis({form,setForm,start}){
 const set=p=>setForm(f=>({...f,...p}))
 const [drag,setDrag]=useState(false),[err,setErr]=useState({}),[fail,setFail]=useState(null),[up,setUp]=useState(null),[notice,setNotice]=useState(false)
 const input=useRef(),timer=useRef()
 useEffect(()=>()=>timer.current?.abort(),[])
 const choose=f=>{if(!f)return;setFail(null)
  const g1=/^game1\.mp4$/i.test(f.name),mp4=f.type==='video/mp4'||/\.mp4$/i.test(f.name)
  const e0=!mp4?'Choose an MP4 video.':(!g1&&f.size>300*1024**2)?'This file is '+fmtSize(f.size)+'. Choose a clip under 300 MB.':''
  set({...(g1?{a:form.a||'MTL',b:form.b||'BUF',scoring:true}:{}),file:f,meta:{name:f.name,size:f.size,len:null,reading:mp4,err:e0}});setErr(e=>({...e,file:''}))
  if(!mp4)return
  const url=URL.createObjectURL(f),v=document.createElement('video');v.preload='metadata';v.muted=true
  const done=p=>setForm(x=>x.file===f?{...x,meta:{...x.meta,reading:false,...p(x.meta)}}:x)
  v.onloadedmetadata=()=>{const len=v.duration;URL.revokeObjectURL(url);done(m=>({len,err:m.err||(!g1&&len>120?'This clip is '+fmtLen(len)+' long. Choose a clip up to 2 minutes.':'')}))}
  v.onerror=()=>{URL.revokeObjectURL(url);done(m=>({err:m.err||'We couldn’t read this video. Try another MP4 file.'}))}
  v.src=url}
 const submit=e=>{e.preventDefault();const x={}
  if(!form.meta)x.file='Choose a video to analyse.';else if(form.meta.err)x.file=form.meta.err;else if(form.meta.reading)x.file='Still reading the video. Try again in a moment.'
  if(!form.a.trim())x.a='Enter the light jersey team.'
  if(!form.b.trim())x.b='Enter the dark jersey team.'
  if(form.cuts.trim()&&!cutsOk(form.cuts)){x.cuts='Use seconds separated by commas, like 12.5, 48.';set({adv:true})}
  setErr(x);setFail(null)
  if(Object.values(x).some(Boolean)){const id=x.file?'browse':x.a?'team-a':x.b?'team-b':'cuts';setTimeout(()=>document.getElementById(id)?.focus(),0);return}

  const total=form.file.size,control=new AbortController(),signal=control.signal
  timer.current=control
  setUp({p:0,total})
  const post=async(path,data)=>{
    const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal})
    const json=await res.json().catch(()=>({}))
    if(!res.ok)throw Error(json.detail||'Request failed. Check your connection and History.')
    return json
  }
  ;(async()=>{
    const {url,id}=await post('/api/matches',{a:form.a,b:form.b,cuts:form.cuts,scoring:form.scoring,filename:form.file.name,size:total})
    let offset=0,tries=0,probe=false
    while(offset<total){
      const end=Math.min(offset+8388608,total)
      try{
        const r=await fetch(url,{method:'PUT',credentials:'omit',signal,headers:{'Content-Type':'video/mp4','Content-Range':probe?'bytes */'+total:'bytes '+offset+'-'+(end-1)+'/'+total},body:probe?new Blob([]):form.file.slice(offset,end)})
        if(r.ok)offset=total
        else if(r.status===308){
          const range=r.headers.get('range')
          if(probe&&!range&&offset)throw Error()
          const next=range?Number(range.split('-')[1])+1:probe?0:end
          if(!probe&&next<=offset)throw Error()
          offset=next
        }else throw Error()
        if(!probe)tries=0
        probe=false
        setUp({p:100*offset/total,total})
      }catch(e){
        if(signal.aborted)throw e
        if(++tries>5)throw Error('Upload interrupted. Check the connection and retry.')
        probe=true
        await new Promise(resolve=>setTimeout(resolve,tries*1000))
      }
    }
    start(await post(endpoint(id)+'/finish',{}))
  })().catch(e=>{if(!signal.aborted)setFail(e.message)}).finally(()=>{if(timer.current===control)setUp(null)})

 }
 const cancel=()=>{timer.current?.abort();setUp(null)}
 const inp='mt-1.5 block h-11 w-full rounded-lg border bg-white px-3 text-base outline-none transition focus:ring-2 focus:ring-blue-500/30 dark:bg-zinc-950 '
 const team=(k,id,label,ph)=><div><label htmlFor={id} className="block text-sm font-medium">{label}</label><input id={id} value={form[k]} maxLength={24} placeholder={ph} autoComplete="off" onChange={e=>{set({[k]:e.target.value});if(err[k])setErr(x=>({...x,[k]:''}))}} aria-invalid={!!err[k]} aria-describedby={id+'-m'} className={inp+(err[k]?'border-red-500':'border-zinc-300 focus:border-blue-500 dark:border-zinc-700')}/><p id={id+'-m'} className={'mt-1.5 text-sm '+(err[k]?'text-red-600 dark:text-red-400':'text-zinc-500')}>{err[k]||form[k].length+'/24 characters'}</p></div>
 const fileErr=err.file||(form.meta&&form.meta.err)
 return <main className="mx-auto w-full max-w-2xl px-4 py-8 @3xl:py-12">
  <h1 className="text-3xl font-semibold tracking-tight">New analysis</h1>
  <p className="mt-2 max-w-prose text-zinc-600 dark:text-zinc-400">Upload a game clip. RinkVision tracks the players and the puck, splits the two teams and maps the play onto a rink.</p>
  <form noValidate onSubmit={submit} className="mt-8 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm @md:p-7 dark:border-zinc-800 dark:bg-zinc-900">
   <p className="text-sm font-medium">Video</p>
   {!form.meta?<div onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);choose(e.dataTransfer.files[0])}} className={'mt-1.5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors '+(drag?'border-blue-500 bg-blue-50 dark:bg-blue-500/10':fileErr?'border-red-400':'border-zinc-300 dark:border-zinc-700')}>
     <span className="grid size-11 place-items-center rounded-full bg-zinc-100 dark:bg-zinc-800"><Icon n="upload" className="size-5 text-zinc-600 dark:text-zinc-300"/></span>
     <p className="mt-3 font-medium">Drag a video here</p>
     <p className="mt-1 text-sm text-zinc-500">MP4 · up to 300 MB and 2 minutes for standard clips</p>
     <button id="browse" type="button" onClick={()=>input.current.click()} className={SEC+' mt-4'}>Browse</button>
     <input ref={input} id="file" type="file" accept="video/mp4,.mp4" className="sr-only" tabIndex={-1} onChange={e=>{choose(e.target.files[0]);e.target.value=''}}/>
    </div>
   :<div className={'mt-1.5 flex items-center gap-3 rounded-xl border p-3 '+(fileErr?'border-red-400':'border-zinc-200 dark:border-zinc-700')}>
     <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-zinc-100 dark:bg-zinc-800"><Icon n="film" className="size-5 text-zinc-600 dark:text-zinc-300"/></span>
     <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{form.meta.name}</p><p className="text-sm tabular-nums text-zinc-500">{fmtSize(form.meta.size)} · {form.meta.reading?'Reading length…':fmtLen(form.meta.len)}</p></div>
     <button id="browse" type="button" onClick={()=>{set({file:null,meta:null});setErr(x=>({...x,file:''}))}} className="h-9 rounded-lg px-3 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Remove</button>
    </div>}
   {fileErr&&<p className="mt-2 text-sm text-red-600 dark:text-red-400">{fileErr}</p>}
   <div className="mt-7 grid gap-5 @lg:grid-cols-2">{team('a','team-a','Light jersey team (shown in red)','MTL')}{team('b','team-b','Dark jersey team (shown in green)','BUF')}</div>
   <div className="mt-6 border-t border-zinc-200 pt-4 dark:border-zinc-800">
    <button type="button" aria-expanded={form.adv} onClick={()=>set({adv:!form.adv})} className="flex h-9 w-full items-center justify-between rounded-lg text-sm font-medium">Advanced<Icon n="chevD" className={'size-4 text-zinc-500 transition-transform '+(form.adv?'rotate-180':'')}/></button>
    {form.adv&&<div className="mt-3 space-y-5">
     <div><label htmlFor="cuts" className="block text-sm font-medium">Camera cut times <span className="font-normal text-zinc-500">(optional)</span></label><input id="cuts" value={form.cuts} inputMode="decimal" placeholder="e.g. 12.5, 48" onChange={e=>{set({cuts:e.target.value});if(err.cuts)setErr(x=>({...x,cuts:''}))}} aria-invalid={!!err.cuts} className={inp+(err.cuts?'border-red-500':'border-zinc-300 focus:border-blue-500 dark:border-zinc-700')}/><p className={'mt-1.5 text-sm '+(err.cuts?'text-red-600 dark:text-red-400':'text-zinc-500')}>{err.cuts||'Seconds where the camera switches angle, separated by commas.'}</p></div>
     <button id="scoring" type="button" role="switch" aria-checked={form.scoring} onClick={()=>set({scoring:!form.scoring})} className="flex w-full items-center justify-between gap-4 rounded-lg text-left"><span><span className="block text-sm font-medium">Track goals and shots</span><span className="block text-sm text-zinc-500">Supported scoreboards only</span></span><Knob on={form.scoring}/></button>
    </div>}
   </div>
   {fail&&<div className="mt-6"><Notice tone="error">{String(fail)} Your file and team names are still here.</Notice></div>}
   {up?<div className="mt-7" aria-live="polite"><div className="flex items-baseline justify-between gap-3 text-sm"><span className="font-medium">Uploading…</span><span className="tabular-nums text-zinc-500">{Math.floor(up.p)}% · {fmtSize(up.total*up.p/100)} of {fmtSize(up.total)}</span></div><Bar pct={up.p}/><button type="button" onClick={cancel} className="mt-3 h-9 rounded-lg px-3 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">Cancel upload</button></div>
   :<button type="submit" className={PRI+' mt-7 h-11 w-full'}>Start analysis</button>}
  </form>
 </main>}

/* ---------- Processing and failure ---------- */
function Processing({job,go,open}){
 if(!job)return <main className="mx-auto max-w-xl px-4 py-16 text-center"><h1 className="text-2xl font-semibold">Nothing is processing</h1><button className={PRI+' mt-6'} onClick={()=>go('new')}>New analysis</button></main>
 const ready=job.state==='ready',p=Math.floor(job.progress),cur=ready?5:stepOf(p)
 return <main className="mx-auto w-full max-w-xl px-4 py-8 @3xl:py-12">
  <a href="#history" onClick={e=>{e.preventDefault();go('history')}} className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"><Icon n="chevL"/>History</a>
  <h1 className="mt-2 text-3xl font-semibold tracking-tight">{job.a} <span className="font-normal text-zinc-400">vs</span> {job.b}</h1>
  <p className="mt-2 text-zinc-600 dark:text-zinc-400">{ready?'Analysis finished. Your match is ready to review.':'Analysing your clip. You can leave this page; the match appears in History when it’s ready.'}</p>
  <section className={CARD+' mt-8 p-5 shadow-sm @md:p-7'} aria-live="polite">
   <div className="flex items-baseline justify-between gap-4"><span className="font-medium">{STEPS[cur].l}</span><span className="text-sm tabular-nums text-zinc-500">{ready?100:p}%</span></div>
   <Bar pct={ready?100:p}/>
   <ol className="mt-6 space-y-1">{STEPS.map((s,i)=>{const state=ready||i<cur?'done':i===cur?'now':'todo'
    return <li key={s.l} className="flex items-center gap-3 py-1.5 text-sm">
     {state==='done'?<span className="grid size-6 place-items-center rounded-full bg-blue-600 text-white dark:bg-blue-500"><Icon n="check" className="size-3.5"/></span>:state==='now'?<span className="grid size-6 place-items-center rounded-full ring-2 ring-blue-600 dark:ring-blue-500"><Icon n="spinner" className="size-3.5 animate-spin text-blue-600 motion-reduce:animate-none dark:text-blue-400"/></span>:<span className="size-6 rounded-full ring-1 ring-zinc-300 ring-inset dark:ring-zinc-700"/>}
     <span className={state==='todo'?'text-zinc-500':'font-medium'}>{s.l}</span></li>})}</ol>
  </section>
  {ready&&<button className={PRI+' mt-6 h-11 w-full @md:w-auto'} onClick={()=>open(job.id)}>Open match</button>}
 </main>}
function Failed({job,go}){return <main className="mx-auto w-full max-w-xl px-4 py-12 text-center @3xl:py-16">
 <span className="mx-auto grid size-12 place-items-center rounded-full bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"><Icon n="alert" className="size-6"/></span>
 <h1 className="mt-5 text-2xl font-semibold tracking-tight">We couldn’t analyse this clip</h1>
 <p className="mx-auto mt-2 max-w-md text-zinc-600 dark:text-zinc-400">{job.a} vs {job.b}. The video may be unreadable, or the rink wasn’t clear enough to follow play. Try another clip, or upload this one again.</p>
 <div className="mt-7 flex flex-wrap justify-center gap-3"><button className={PRI} onClick={()=>go('new')}>New analysis</button><button className={SEC} onClick={()=>go('history')}>Back to history</button></div>
</main>}

/* ---------- History ---------- */
function Badge({j}){const m={ready:['Ready','bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'],processing:['Processing '+Math.floor(j.progress)+'%','bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'],failed:['Failed','bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300'],sample:['Sample','ring-1 ring-inset ring-zinc-200 text-zinc-600 dark:ring-zinc-700 dark:text-zinc-400']}[j.state]
 return <span className={'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium tabular-nums '+m[1]}>{m[0]}</span>}
function History({jobs,open,go,view,setView}){
 const [q,setQ]=useState(''),[f,setF]=useState('all'),[sort,setSort]=useState('new')
 const busy=jobs.filter(j=>j.state==='processing').length
 const retry=()=>{setView('loading');}
 const list=useMemo(()=>{const s=q.trim().toLowerCase()
  const js=jobs.filter(j=>(f==='all'||j.state===f)&&(!s||(j.a+' '+j.b).toLowerCase().includes(s))).sort((x,y)=>sort==='new'?y.created-x.created:x.created-y.created)
  const demo={id:'demo',a:'MTL',b:'BUF',state:'sample'};return (f==='all'&&(!s||'mtl buf'.includes(s))?[demo]:[]).concat(js)},[jobs,q,f,sort])
 const empty=(icon,title,text,actions)=><div className={CARD+' mt-6 flex flex-col items-center px-6 py-14 text-center'}><span className="grid size-12 place-items-center rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-800">{icon}</span><h2 className="mt-4 font-semibold">{title}</h2><p className="mt-1 max-w-sm text-sm text-zinc-500">{text}</p><div className="mt-5 flex flex-wrap justify-center gap-3">{actions}</div></div>
 return <main className="mx-auto w-full max-w-7xl px-4 py-8 @3xl:py-10">
  <div className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">History</h1><p className="mt-1 text-zinc-600 dark:text-zinc-400">Every clip analysed on this server.</p></div><button className={PRI} onClick={()=>go('new')}><Icon n="plus"/>New analysis</button></div>
  {view!=='empty'&&<div className="mt-6 flex flex-wrap items-center gap-3">
   <div className="relative w-full @2xl:w-72"><Icon n="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400"/><input id="hq" type="search" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search by team" aria-label="Search by team" className="h-10 w-full rounded-lg border border-zinc-300 bg-white pl-9 pr-3 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 @3xl:text-sm dark:border-zinc-700 dark:bg-zinc-900"/></div>
   <div className="overflow-x-auto"><Seg label="Status" value={f} onChange={setF} options={[{v:'all',l:'All'},{v:'ready',l:'Ready'},{v:'processing',l:'Processing'},{v:'failed',l:'Failed'}]}/></div>
   <label className="flex items-center gap-2 text-sm text-zinc-500 @3xl:ml-auto">Sort<select id="hs" value={sort} onChange={e=>setSort(e.target.value)} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"><option value="new">Newest first</option><option value="old">Oldest first</option></select></label>
  </div>}
  {view==='normal'&&busy>0&&<p className="mt-4 flex items-center gap-2 text-sm text-zinc-500"><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-blue-500 opacity-60 motion-reduce:hidden"/><span className="relative inline-flex size-2 rounded-full bg-blue-500"/></span>Updating automatically while {busy} {busy===1?'match is':'matches are'} processing</p>}
  {view==='loading'?<div className="mt-6 grid grid-cols-1 gap-4 @xl:grid-cols-2 @5xl:grid-cols-3" aria-busy="true" aria-label="Loading matches">{[0,1,2,3,4,5].map(i=><div key={i} className={CARD+' overflow-hidden'}><div className="aspect-video animate-pulse bg-zinc-200 motion-reduce:animate-none dark:bg-zinc-800"/><div className="space-y-2 p-4"><div className="h-4 w-1/2 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800"/><div className="h-3 w-1/3 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800"/></div></div>)}</div>
  :view==='error'?empty(<Icon n="alert" className="size-5"/>,'We couldn’t load your matches','Check that the RinkVision server is running and try again.',<button className={PRI} onClick={retry}>Retry</button>)
  :view==='empty'?empty(<Icon n="film" className="size-5"/>,'No matches yet','Upload a clip and it will appear here once it’s analysed.',<><button className={PRI} onClick={()=>go('new')}>New analysis</button><button className={SEC} onClick={()=>open('demo')}>Open the sample match</button></>)
  :list.length===0?empty(<Icon n="search" className="size-5"/>,'No matches found','Try another team name or status.',<button className={SEC} onClick={()=>{setQ('');setF('all')}}>Clear filters</button>)
  :<div className="mt-6 grid grid-cols-1 gap-4 @xl:grid-cols-2 @5xl:grid-cols-3">{list.map(j=><button key={j.id} type="button" onClick={()=>open(j.id)} className="group flex flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white text-left shadow-sm transition hover:border-zinc-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700">
    <div className="relative aspect-video overflow-hidden bg-[#101216]">{j.state==='ready'||j.state==='sample'?<Thumb id={j.id}/>:<div className="grid h-full place-items-center text-zinc-500">{j.state==='processing'?<Icon n="spinner" className="size-6 animate-spin motion-reduce:animate-none"/>:<Icon n="film" className="size-6"/>}</div>}</div>
    <div className="flex items-start justify-between gap-3 p-4"><div className="min-w-0"><p className="truncate font-semibold">{j.a} vs {j.b}</p><p className="mt-0.5 text-sm text-zinc-500">{j.state==='sample'?'Sample clip':fmtDate(j.created)}</p></div><Badge j={j}/></div>
   </button>)}</div>}
 </main>}

/* ---------- Match review ---------- */
function Review({m,go,say}){
 const [tactical,setTactical]=useState(true)
 const dur=m.dur
 const [t,setT]=useState(0)
 const [playing,setPlaying]=useState(false)
 const [rate,setRate]=useState(1)
 const [zoom,setZoom]=useState(dur>600?300:0)
 const [layers,setLayers]=useState(ALL_LAYERS)
 const [types,setTypes]=useState({turnover:true,shot:true,goal:true})
 const [teamF,setTeamF]=useState('all')
 const [range,setRange]=useState(null)
 const [rangeOpen,setRangeOpen]=useState(false)
 const [loop,setLoop]=useState(false)
 const [rangePlay,setRangePlay]=useState(false)
 const [total,setTotal]=useState(false)
 const [mode,setMode]=useState('sofar')
 const [pre,setPre]=useState(10)
 const [replay,setReplay]=useState(null)
 const [pop,setPop]=useState(null)
 const [fs,setFs]=useState(false)
 const [editing,setEditing]=useState(false)
 const video=useRef(),player=useRef(),bar=useRef(),tRef=useRef(t),was=useRef(false)
 tRef.current=t
 const avail=LEVELS.filter(x=>x.s===0||x.s<dur)
 const level=avail.find(x=>x.s===zoom)||avail[avail.length-1]
 const span=level.s||dur*2
 const s=useRef({});s.current={playing,rate,range,rangePlay,loop,replay}

 const seek=(x,keep)=>{const v=clamp(x,0,dur);video.current.currentTime=v;tRef.current=v;setT(v);if(!keep)setReplay(null);const r=s.current.range;if(s.current.rangePlay&&r&&(v<r.from-.01||v>r.to+.01))setRangePlay(false)}
 const togglePlay=()=>{if(s.current.playing){setPlaying(false);return}const r=s.current.range;if(s.current.rangePlay&&r&&(tRef.current>=r.to-.05||tRef.current<r.from))seek(r.from,true);else if(tRef.current>=dur-.05)seek(0);setPlaying(true)}
 const frame=d=>{setPlaying(false);seek(Math.round((tRef.current+d)*10)/10)}
 const zoomBy=d=>{const i=avail.indexOf(level);setZoom(avail[clamp(i+d,0,avail.length-1)].s)}
 const newRange=()=>{const x=tRef.current,len=Math.min(150,dur),from=clamp(Math.floor(x-len*.4),0,Math.max(0,dur-len));return {from,to:Math.min(dur,from+len)}}
 const applyRange=r=>{setRange(r);setMode('range')}
 const openRange=()=>{if(rangeOpen){setRangeOpen(false);return}if(!range)applyRange(newRange());setRangeOpen(true)}
 const clearRange=()=>{setRange(null);setRangePlay(false);setRangeOpen(false);setMode(md=>md==='range'?'sofar':md)}
 const playRange=()=>{if(!range)return;seek(range.from,true);setRangePlay(true);setMode('range');setPlaying(true)}
 const setStart=()=>{const x=tRef.current;setRange(r=>{const to=r&&r.to>x+1?r.to:Math.min(dur,x+60);return {from:Math.max(0,Math.min(x,to-1)),to}});setMode('range')}
 const setEnd=()=>{const x=tRef.current;setRange(r=>{const from=r&&r.from<x-1?r.from:Math.max(0,x-60);return {from,to:Math.min(dur,Math.max(x,from+1))}});setMode('range')}
 const doReplay=e=>{setMode(md=>md==='range'?'sofar':md);setRangePlay(false);const v=clamp(e.time-pre,0,dur);video.current.currentTime=v;tRef.current=v;setT(v);setReplay(e);setPlaying(true);player.current&&player.current.scrollIntoView({block:'start',behavior:'instant'})}
 const toggleFs=async()=>{if(fs){if(document.fullscreenElement)try{await document.exitFullscreen()}catch(e){}setFs(false);return}try{await player.current.requestFullscreen()}catch(e){}setFs(true)}
 const api=useRef({}).current
 Object.assign(api,{t:()=>tRef.current,seek,zoomBy,replay:doReplay,scrub:on=>{if(on){was.current=s.current.playing;setPlaying(false)}else if(was.current)setPlaying(true)},moveHandle:(h,x)=>setRange(r=>r&&(h==='from'?{...r,from:clamp(x,0,r.to-1)}:{...r,to:clamp(x,r.from+1,dur)})),togglePlay,frame,setStart,setEnd,toggleFs})


 useEffect(()=>{video.current.playbackRate=rate},[rate])
 useEffect(()=>{
 const v=video.current
 if(!playing){v.pause();return}
 let raf,closed=false
 v.play().catch(e=>{if(!closed){setPlaying(false);say('Playback unavailable. Try another browser.')}})
 const tick=()=>{
 const c=s.current
 let nt=v.currentTime
 if(c.rangePlay&&c.range&&nt>=c.range.to){
 nt=c.loop?c.range.from:c.range.to;v.currentTime=nt
 if(!c.loop)setPlaying(false)
 }
 if(v.ended){nt=dur;setPlaying(false)}
 if(c.replay&&nt>c.replay.time+4)setReplay(null)
 tRef.current=nt;setT(nt);raf=requestAnimationFrame(tick)
 }
 raf=requestAnimationFrame(tick)
 return()=>{closed=true;cancelAnimationFrame(raf)}
 },[playing,dur])
 useEffect(()=>{const h=()=>{if(!document.fullscreenElement)setFs(false)};document.addEventListener('fullscreenchange',h);return()=>document.removeEventListener('fullscreenchange',h)},[])
 useEffect(()=>{if(!pop)return;const h=e=>{if(bar.current&&!bar.current.contains(e.target))setPop(null)};document.addEventListener('pointerdown',h);return()=>document.removeEventListener('pointerdown',h)},[pop])
 useEffect(()=>{const h=e=>{const el=e.target;if(el.closest&&el.closest('input,textarea,select,[contenteditable=true]'))return;if(e.metaKey||e.ctrlKey||e.altKey)return
  const k=e.key
  if(k===' '){e.preventDefault();api.togglePlay()}else if(k==='ArrowLeft'){e.preventDefault();api.seek(api.t()-5)}else if(k==='ArrowRight'){e.preventDefault();api.seek(api.t()+5)}
  else if(k===',')api.frame(-.1);else if(k==='.')api.frame(.1);else if(k==='[')api.setStart();else if(k===']')api.setEnd()
  else if(k==='Escape'){setPop(null);if(document.fullscreenElement==null)setFs(false)}}
  addEventListener('keydown',h);return()=>removeEventListener('keydown',h)},[api])

 /* stats at most 5 per second, heatmaps at most once per second */
 const statT=useThrottle(t,200)
 const win=x=>mode==='full'?[0,dur]:mode==='last10'?[Math.max(0,x-10),x]:mode==='range'&&range?(total?[range.from,range.to]:[range.from,clamp(x,range.from,range.to)]):[0,x]
 const [l,r]=win(statT)
 const z=useMemo(()=>summary(m,l,r),[m,l,r])
 const hk=useThrottle(l.toFixed(1)+'|'+r.toFixed(1),1000)
 const geo=useMemo(()=>{const [a,b]=hk.split('|').map(Number);return {...spatial(m,a,b),l:a,r:b}},[m,hk])
 const f=useMemo(()=>at(m,t),[m,t])
 const evShown=useMemo(()=>m.events.filter(e=>types[e.type]),[m,types])
 const ctrlRuns=m.ctrl
 const live=mode==='full'||(mode==='range'&&total)?'fixed':playing?'live':'paused'
 const warns=plainWarnings(m.warnings)
 const names=useMemo(()=>({A:m.a,B:m.b}),[m])
 const toggleType=k=>setTypes(x=>({...x,[k]:!x[k]}))

 const exp=kind=>{setPop(null);save(m,kind,range)}
 const line=pair(m,t,'goal')

 return <main className="mx-auto w-full max-w-[1540px] px-4 py-3">
  <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
   <div className="min-w-0 flex flex-wrap items-center gap-4">
    <a href="#history" onClick={e=>{e.preventDefault();go('history')}} className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"><Icon n="chevL"/>History</a>
    <h1 className="mt-1 text-lg font-semibold tracking-tight @3xl:text-xl">{m.a} <span className="font-normal text-zinc-400">{line?.A!=null&&line?.B!=null?line.A+" – "+line.B:"vs"}</span> {m.b}</h1>
    <p className="mt-1 text-sm text-zinc-500">{m.created?fmtDate(m.created):'Sample clip'} · {hms(dur)} of video</p>
   </div>
   {warns.length>0&&<ul className="flex flex-col gap-1.5">{warns.map(w=><li key={w} className="flex items-center gap-2 rounded-lg bg-zinc-100 px-3 py-1.5 text-sm text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400"><Icon n="info" className="size-4 shrink-0"/>{w}</li>)}</ul>}
  </div>

<div className="mt-3 grid grid-cols-1 gap-4">
   {/* player */}
   <section ref={player} aria-label="Video player" className={'min-w-0 scroll-mt-20 text-zinc-200 '+(fs?'fixed inset-0 z-[60] flex flex-col bg-black':'relative rounded-xl bg-[#0c0d10] shadow-sm ring-1 ring-zinc-900/10 @5xl:col-start-1 @5xl:row-start-1 dark:ring-white/10')}>
<div className={"stage "+(fs?"expanded ":"")+(tactical?"":"solo")}>
    <div className={fs?'relative min-h-0 overflow-hidden':'relative aspect-video overflow-hidden rounded-tl-xl'} onClick={()=>{setPop(null);api.togglePlay()}}>

 <video ref={video} src={endpoint(m.id)+'/video.mp4'} muted playsInline preload="auto" className="absolute inset-0 size-full object-contain" onError={()=>say('Video could not be opened.')}/>
     <VideoFrame fr={f} layers={layers} names={names}/>
     {!playing&&!fs&&<div className="pointer-events-none absolute inset-0 grid place-items-center"><span className="grid size-14 place-items-center rounded-full bg-black/50 text-white"><Icon n="play" className="size-6 translate-x-0.5"/></span></div>}
     {replay&&<div onClick={e=>e.stopPropagation()} className="absolute left-3 top-3 z-10 flex max-w-[calc(100%_-_1.5rem)] items-center gap-2 rounded-md bg-black/75 py-1 pl-3 pr-1 text-[13px] text-white"><Cap kind={replay.type} team={replay.team} className="size-2.5 shrink-0"/><span className="truncate">Replaying: {KIND[replay.type]} · {names[replay.team]} at {hms(replay.time)}</span><button type="button" aria-label="Stop replay" onClick={()=>setReplay(null)} className="grid size-7 shrink-0 place-items-center rounded hover:bg-white/15"><Icon n="x" className="size-3.5"/></button></div>}
    </div>
<RinkCard f={f} layers={layers} names={names}/></div>

    {/* control bar */}
    <div ref={bar} className="relative flex flex-wrap items-center gap-y-1 border-t border-white/5 bg-[#16181c] px-1.5 py-1">
     <div className="order-2 flex items-center gap-0.5 @2xl:order-1 @2xl:w-44">
      <button type="button" aria-expanded={pop==='overlays'} aria-haspopup="dialog" onClick={()=>setPop(p=>p==='overlays'?null:'overlays')} className={'inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'+(pop==='overlays'?' bg-white/10 text-white':'')}><Icon n="layers"/><span className="text-[13px]">Overlays</span></button>
      <button type="button" aria-expanded={pop==='export'} aria-haspopup="menu" onClick={()=>setPop(p=>p==='export'?null:'export')} aria-label="Export" title="Export" className={CB+(pop==='export'?' bg-white/10 text-white':'')}><Icon n="download"/></button>
     </div>
     <div className="order-1 flex w-full items-center justify-center gap-0.5 @2xl:order-2 @2xl:w-auto @2xl:flex-1">
      <button type="button" aria-label="Back 10 seconds" title="Back 10 s" onClick={()=>seek(t-10)} className={CB}><Icon n="back10" className="size-5"/></button>
      <button type="button" aria-label="Back one frame" title="Back one frame (,)" onClick={()=>frame(-.1)} className={CB}><Icon n="stepB"/></button>
      {editing?<input id="jump" autoFocus defaultValue={hms(t)} aria-label="Go to time, HH:MM:SS" onFocus={e=>e.target.select()} onKeyDown={e=>{if(e.key==='Enter'){const v=parseHms(e.target.value);if(v!=null)seek(v);setEditing(false)}else if(e.key==='Escape')setEditing(false)}} onBlur={e=>{const v=parseHms(e.target.value);if(v!=null&&hms(v)!==hms(t))seek(v);setEditing(false)}} className="mx-1 h-8 w-[7.25rem] rounded bg-black px-2 text-center text-base tabular-nums text-white outline-none ring-2 ring-blue-500 @2xl:text-sm"/>
      :<button type="button" onClick={()=>{setPlaying(false);setEditing(true)}} title="Click to type a time" className="mx-1 h-8 w-[7.25rem] rounded bg-black/50 px-2 text-sm font-medium tabular-nums text-white ring-1 ring-white/10 hover:ring-white/30">{hms(t)}<span className="text-zinc-500">.{tenth(t)}</span></button>}
      <button type="button" aria-label={playing?'Pause':'Play'} onClick={api.togglePlay} className={CB+' size-10 text-white'}><Icon n={playing?'pause':'play'} className="size-5"/></button>
      <button type="button" aria-label="Forward one frame" title="Forward one frame (.)" onClick={()=>frame(.1)} className={CB}><Icon n="stepF"/></button>
      <button type="button" aria-label="Forward 10 seconds" title="Forward 10 s" onClick={()=>seek(t+10)} className={CB}><Icon n="fwd10" className="size-5"/></button>
     </div>
     <div className="order-3 ml-auto flex items-center gap-0.5 @2xl:w-44 @2xl:justify-end">
      <button type="button" aria-label="Slower" title="Slower" disabled={rate===RATES[0]} onClick={()=>setRate(RATES[RATES.indexOf(rate)-1])} className={CB}><Icon n="slower"/></button>
      <button type="button" title="Reset to 1×" aria-label={'Speed '+rate+'×, reset'} onClick={()=>setRate(1)} className="h-8 min-w-11 rounded px-1 text-[13px] font-medium tabular-nums text-zinc-200 hover:bg-white/10">{rate}×</button>
      <button type="button" aria-label="Faster" title="Faster" disabled={rate===RATES[RATES.length-1]} onClick={()=>setRate(RATES[RATES.indexOf(rate)+1])} className={CB}><Icon n="faster"/></button>
<button type="button" aria-pressed={tactical} onClick={()=>setTactical(v=>!v)} className={CB+" px-2 text-xs "+(tactical?"bg-white/10":"")}>Rink</button>
      <button type="button" aria-label={fs?'Exit fullscreen':'Fullscreen'} title="Fullscreen" onClick={api.toggleFs} className={CB+' ml-1'}><Icon n={fs?'min':'max'}/></button>
     </div>
     {pop==='overlays'&&<Overlays layers={layers} setLayers={setLayers} names={names} close={()=>setPop(null)}/>}
     {pop==='export'&&<div role="menu" className="absolute bottom-full left-1.5 z-40 mb-2 w-72 max-w-[calc(100%_-_0.75rem)] rounded-lg border border-white/10 bg-[#1c1f24] p-1.5 shadow-2xl">
      <button role="menuitem" type="button" onClick={()=>exp('json')} className="flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left hover:bg-white/5"><Icon n="download" className="mt-0.5 size-4 shrink-0 text-zinc-400"/><span><span className="block text-[13px] font-medium text-zinc-100">Download data (JSON)</span><span className="block text-xs text-zinc-500">Players, puck, possession and events</span></span></button>
      <button role="menuitem" type="button" disabled={!range} onClick={()=>exp('csv')} className="flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left hover:bg-white/5 disabled:opacity-50 disabled:hover:bg-transparent"><Icon n="download" className="mt-0.5 size-4 shrink-0 text-zinc-400"/><span><span className="block text-[13px] font-medium text-zinc-100">Download time range (CSV)</span><span className="block text-xs tabular-nums text-zinc-500">{range?hms(range.from)+' → '+hms(range.to):'Set a time range first'}</span></span></button>
     </div>}
    </div>

    <Timeline m={m} t={t} span={span} events={evShown} runs={ctrlRuns} range={range} api={api} hi={replay}/>

    {/* bottom row */}
    <div className={'flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/5 bg-[#16181c] px-2 py-1.5 text-[13px] text-zinc-300 '+(rangeOpen||fs?'':'rounded-b-xl')}>
     <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{KINDS.map(x=><label key={x.k} className="flex h-8 cursor-pointer items-center gap-1.5"><input type="checkbox" id={'ck-'+x.k} checked={types[x.k]} onChange={()=>toggleType(x.k)} className="size-3.5 accent-blue-500"/><Cap kind={x.k} className="size-2.5 text-zinc-400"/>{x.l}</label>)}</div>
     <button type="button" aria-pressed={rangeOpen} aria-label="Time range" title="Time range ( [ and ] )" onClick={openRange} className={CB+' size-8'+(range?' text-blue-400':'')+(rangeOpen?' bg-white/10':'')}><Icon n="scissors"/></button>
     <span className="min-w-0 truncate text-zinc-400">{m.a} vs {m.b}</span>
     <div className="ml-auto flex items-center">
      <button type="button" aria-label="Zoom out" disabled={level===avail[avail.length-1]} onClick={()=>zoomBy(1)} className={CB+' size-8'}><Icon n="minus"/></button>
      <span className="w-[4.5rem] text-center text-xs tabular-nums text-zinc-400">{level.l}</span>
      <button type="button" aria-label="Zoom in" disabled={level===avail[0]} onClick={()=>zoomBy(-1)} className={CB+' size-8'}><Icon n="plus"/></button>
     </div>
    </div>
    {rangeOpen&&range&&<RangePicker range={range} apply={applyRange} t={t} dur={dur} close={()=>setRangeOpen(false)} clear={clearRange} play={playRange} loop={loop} setLoop={setLoop} fs={fs}/>}
   </section>

   {/* stats */}
<Highlights z={z}/><div className="grid min-w-0 items-start gap-4 @3xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
    <Stats z={z} l={l} r={r} m={m} mode={mode} setMode={setMode} range={range} total={total} setTotal={setTotal} live={live} first={mode==='sofar'&&statT<.05}/>
    <Events m={m} types={types} setTypes={setTypes} teamF={teamF} setTeamF={setTeamF} pre={pre} setPre={setPre} replay={replay} api={api} rl={mode==='range'&&range?l:null} rh={mode==='range'&&range?r:null}/>
   </div>
  </div>

  <Spatial geo={geo} names={names}/>
 </main>}

function Overlays({layers,setLayers,names,close}){
 const row=(label,keys,hint)=>{const on=keys.every(k=>layers.includes(k));return <button key={label} type="button" role="switch" aria-checked={on} onClick={()=>setLayers(on?layers.filter(k=>!keys.includes(k)):[...new Set([...layers,...keys])])} className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left hover:bg-white/5"><span><span className="block text-[13px] font-medium text-zinc-100">{label}</span>{hint&&<span className="block text-xs text-zinc-500">{hint}</span>}</span><Knob on={on} player/></button>}
 return <div role="dialog" aria-label="Overlays" className="absolute bottom-full left-1.5 z-40 mb-2 max-h-[70vh] w-72 max-w-[calc(100%_-_0.75rem)] overflow-y-auto rounded-lg border border-white/10 bg-[#1c1f24] p-1.5 shadow-2xl">
  <div className="flex items-center justify-between px-2 py-1"><span className="text-sm font-medium text-white">Overlays</span><button type="button" aria-label="Close overlays" onClick={close} className="grid size-8 place-items-center rounded hover:bg-white/10"><Icon n="x" className="size-3.5"/></button></div>
  {row('Show everything',ALL_LAYERS)}{row('Players',['A','B','Unknown','Boxes'],'Both teams and unassigned skaters')}{row('Referees',['Officials'],'Official markers')}{row('Puck',['Puck'],'Circle on the puck')}{row('Puck carrier',['Carrier'],'Blue ring under the skates')}
  <details className="px-2 py-1"><summary className="cursor-pointer py-1.5 text-[13px] text-zinc-400 hover:text-zinc-200">Individual layers</summary><div className="-mx-2">{row(names.A,['A'])}{row(names.B,['B'])}{row('Unassigned skaters',['Unknown'])}{row('Boxes',['Boxes'])}{row('Names',['Names'])}</div></details>
 </div>}

/* ---------- timeline ---------- */
const TSTEPS=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,900,1800,3600]
function Timeline({m,t,span,events,runs,range,api,hi}){
 const box=useRef(),svg=useRef(),[W,setW]=useState(640),[hover,setHover]=useState(-1),drag=useRef(null),ptrs=useRef(new Map()),kRef=useRef(1)
 useLayoutEffect(()=>{const el=box.current;setW(Math.max(200,el.clientWidth));const ro=new ResizeObserver(en=>setW(Math.max(200,en[0].contentRect.width)));ro.observe(el);return()=>ro.disconnect()},[])
 const k=W/span,off=W/2-t*k,H=70;kRef.current=k
 const major=TSTEPS.find(x=>x*k>=86)||3600,minor=TSTEPS.find(x=>x*k>=7&&Math.abs(major/x-Math.round(major/x))<1e-6)||major
 const t0=Math.max(0,t-span/2),t1=Math.min(m.dur,t+span/2),ticks=[]
 for(let j=Math.ceil(t0/minor-1e-9),je=Math.floor(t1/minor+1e-9);j<=je;j++){const x=j*minor;ticks.push({x,big:Math.abs(x/major-Math.round(x/major))<1e-6})}
 useEffect(()=>{const el=box.current;let acc=0
  const h=e=>{e.preventDefault();if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){api.seek(api.t()+e.deltaX/kRef.current);return}acc+=e.deltaY;if(acc>50){api.zoomBy(1);acc=0}else if(acc<-50){api.zoomBy(-1);acc=0}}
  el.addEventListener('wheel',h,{passive:false});return()=>el.removeEventListener('wheel',h)},[api])
 const content=useMemo(()=><g>
  {runs.map((r,i)=><rect key={i} x={r.s*k} y="60" width={Math.max(.6,(r.e-r.s)*k)} height="6" className={r.v===1?'fill-team-a':'fill-team-b'}/>)}
  {events.map((e,i)=>{const x=e.time*k,c=TC[e.team],on=hi===e||hover===i
   return <g key={i} data-ev={i} className="cursor-pointer">
    {on&&<rect x={x-6} y="23" width="12" height="34" rx="2" className="fill-white/15"/>}
    <line x1={x} x2={x} y1="30" y2="56" className={c.stroke} strokeWidth={on?3:1.5}/>
    {e.type==='turnover'?<path d={`M${x} 23.5l3.6 3.6-3.6 3.6-3.6-3.6z`} className={c.fill}/>:e.type==='shot'?<path d={`M${x} 23l4.2 7h-8.4z`} className={c.fill}/>:<circle cx={x} cy="27" r="4.3" className={c.fill+' stroke-white'} strokeWidth="1.4"/>}
    <rect x={x-6} y="22" width="12" height="36" className="fill-transparent"/>
   </g>})}
 </g>,[runs,events,k,hi,hover])
 const timeAt=cx=>{const b=svg.current.getBoundingClientRect();return api.t()+(cx-b.left-W/2)/k}
 const down=e=>{if(e.pointerType==='mouse'&&e.button!==0)return;svg.current.setPointerCapture(e.pointerId);ptrs.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
  if(ptrs.current.size===2){const [a,b]=[...ptrs.current.values()];if(drag.current&&!drag.current.h&&!drag.current.pinch)api.scrub(false);drag.current={pinch:Math.hypot(a.x-b.x,a.y-b.y)||1};return}
  const h=e.target.closest('[data-h]'),ev=e.target.closest('[data-ev]')
  drag.current={x0:e.clientX,t0:api.t(),moved:false,h:h?h.dataset.h:null,ev:ev?+ev.dataset.ev:-1};if(!drag.current.h)api.scrub(true)}
 const move=e=>{const d=drag.current
  if(!d){const ev=e.target.closest&&e.target.closest('[data-ev]');setHover(ev?+ev.dataset.ev:-1);return}
  if(!ptrs.current.has(e.pointerId))return;ptrs.current.set(e.pointerId,{x:e.clientX,y:e.clientY})
  if(d.pinch){if(ptrs.current.size<2)return;const [a,b]=[...ptrs.current.values()],dist=Math.hypot(a.x-b.x,a.y-b.y)||1,ratio=dist/d.pinch;if(ratio>1.25){api.zoomBy(-1);d.pinch=dist}else if(ratio<.8){api.zoomBy(1);d.pinch=dist}return}
  const dx=e.clientX-d.x0;if(!d.moved&&Math.abs(dx)<4)return;d.moved=true
  if(d.h)api.moveHandle(d.h,timeAt(e.clientX));else api.seek(d.t0-dx/k)}
 const up=e=>{ptrs.current.delete(e.pointerId);const d=drag.current;if(!d)return
  if(d.pinch){if(ptrs.current.size===0)drag.current=null;return}
  drag.current=null;if(!d.h)api.scrub(false)
  if(!d.moved&&e.type==='pointerup'){if(d.ev>=0&&events[d.ev])api.replay(events[d.ev]);else if(!d.h)api.seek(timeAt(e.clientX))}}
 const tip=hover>=0&&events[hover]?events[hover]:null
 return <div ref={box} tabIndex={0} role="slider" aria-label="Timeline. Drag to move through the video" aria-valuemin={0} aria-valuemax={Math.round(m.dur)} aria-valuenow={Math.round(t)} aria-valuetext={hms(t)}
  onKeyDown={e=>{if(e.key==='+'||e.key==='='){e.preventDefault();api.zoomBy(-1)}else if(e.key==='-'){e.preventDefault();api.zoomBy(1)}else if(e.key==='Home'){e.preventDefault();api.seek(0)}else if(e.key==='End'){e.preventDefault();api.seek(m.dur)}}}
  className="relative touch-none select-none overflow-hidden bg-[#101215] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
  <svg ref={svg} width={W} height={H} className="block cursor-grab active:cursor-grabbing" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={()=>{if(!drag.current)setHover(-1)}}>
   <g transform={`translate(${off} 0)`}>
    <rect x="0" y="22" width={m.dur*k} height="36" className="fill-[#1a1d22]"/>
    <rect x="0" y="60" width={m.dur*k} height="6" className="fill-[#1a1d22]"/>
    {range&&<rect x={range.from*k} y="22" width={(range.to-range.from)*k} height="44" className="fill-blue-400/15 stroke-blue-400/60" strokeWidth="1"/>}
    {content}
    {range&&['from','to'].map(h=>{const x=range[h]*k;return <g key={h} data-h={h} className="cursor-ew-resize"><rect x={x-5} y="20" width="10" height="48" rx="2.5" className="fill-blue-400"/><line x1={x} x2={x} y1="36" y2="52" className="stroke-[#0c0d10]" strokeWidth="1.5"/><rect x={x-10} y="16" width="20" height="56" className="fill-transparent"/></g>})}
   </g>
   {ticks.map(({x,big})=>{const px=off+x*k;return <g key={x}><line x1={px} x2={px} y1={big?10:16} y2="21" className={big?'stroke-zinc-500':'stroke-zinc-700'}/>{big&&<text x={px+3} y="9" className="fill-zinc-400 text-[10px] tabular-nums">{hms(x)}</text>}</g>})}
   <line x1={W/2} x2={W/2} y1="0" y2={H} className="stroke-head" strokeWidth="2" pointerEvents="none"/>
   <path d={`M${W/2-6} 0h12l-6 7z`} className="fill-head" pointerEvents="none"/>
   {tip&&(()=>{const label=KIND[tip.type]+' · '+(tip.team==='A'?m.a:m.b)+' · '+hms(tip.time),w=label.length*6.4+18,x=clamp(off+tip.time*k,w/2+2,W-w/2-2)
    return <g pointerEvents="none"><rect x={x-w/2} y="1" width={w} height="19" rx="4" className="fill-zinc-800 stroke-white/15"/><text x={x} y="14.5" textAnchor="middle" className="fill-white text-[11px] font-medium">{label}</text></g>})()}
  </svg>
 </div>}

function RangePicker({range,apply,t,dur,close,clear,play,loop,setLoop,fs}){
 const [v,setV]=useState({from:hms(range.from),to:hms(range.to)}),[err,setErr]=useState('')
 useEffect(()=>{setV({from:hms(range.from),to:hms(range.to)})},[range.from,range.to])
 const commit=(which,x)=>{if(x==null){setErr('Use HH:MM:SS, like 00:12:30.');return}
  let from=which==='from'?x:range.from,to=which==='to'?x:range.to;from=clamp(from,0,dur);to=clamp(to,0,dur)
  if(to-from<1){setErr('From must be at least one second before To.');setV({from:hms(range.from),to:hms(range.to)});return}
  setErr('');apply({from,to})}
 const presets=[...(dur>360?[{l:'First 5 min',r:{from:0,to:300}},{l:'Last 5 min',r:{from:dur-300,to:dur}}]:[]),{l:'Whole clip',r:{from:0,to:dur}}]
 return <div className={'border-t border-white/5 bg-[#131518] px-3 py-3 text-[13px] text-zinc-300 '+(fs?'':'rounded-b-xl')}>
  <div className="flex items-center justify-between"><div className="flex items-baseline gap-2"><span className="text-sm font-medium text-white">Time range</span><span className="text-xs text-zinc-500">Video time</span></div><button type="button" aria-label="Close time range" onClick={close} className="grid size-8 place-items-center rounded hover:bg-white/10"><Icon n="x" className="size-3.5"/></button></div>
  <div className="mt-2 grid gap-3 @xl:grid-cols-2">{[['from','From'],['to','To']].map(([k,L])=><div key={k}>
   <label htmlFor={'r-'+k} className="text-xs text-zinc-400">{L}</label>
   <div className="mt-1 flex items-center gap-1.5">
    <div className="flex items-center rounded-md bg-black/50 ring-1 ring-white/10 focus-within:ring-blue-500">
     <input id={'r-'+k} value={v[k]} inputMode="numeric" onChange={e=>setV(o=>({...o,[k]:e.target.value}))} onBlur={e=>commit(k,parseHms(e.target.value))} onKeyDown={e=>{if(e.key==='Enter')commit(k,parseHms(e.target.value));else if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();commit(k,range[k]+(e.key==='ArrowUp'?1:-1)*(e.shiftKey?10:1))}}} className="h-9 w-[6.75rem] bg-transparent px-2 text-center text-base tabular-nums text-white outline-none @2xl:text-sm"/>
     <div className="flex flex-col border-l border-white/10"><button type="button" aria-label={L+' one second later'} onClick={()=>commit(k,range[k]+1)} className="grid h-[18px] w-7 place-items-center hover:bg-white/10"><Icon n="chevU" className="size-3"/></button><button type="button" aria-label={L+' one second earlier'} onClick={()=>commit(k,range[k]-1)} className="grid h-[18px] w-7 place-items-center hover:bg-white/10"><Icon n="chevD" className="size-3"/></button></div>
    </div>
    <button type="button" onClick={()=>commit(k,Math.floor(t))} className="h-9 rounded-md px-2.5 ring-1 ring-white/10 hover:bg-white/5">Use current time</button>
   </div></div>)}</div>
  {err&&<p className="mt-2 text-xs text-amber-300" role="alert">{err}</p>}
  <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs text-zinc-500">Presets</span>{presets.map(p=><button key={p.l} type="button" onClick={()=>{setErr('');apply(p.r)}} className="h-8 rounded-full px-3 text-xs ring-1 ring-white/10 hover:bg-white/5">{p.l}</button>)}</div>
  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/5 pt-3">
   <button type="button" onClick={play} className="inline-flex h-9 items-center gap-2 rounded-md bg-blue-600 px-3 font-medium text-white hover:bg-blue-500"><Icon n="play" className="size-3.5"/>Play range</button>
   <label className="flex h-9 cursor-pointer items-center gap-2 px-2"><input type="checkbox" id="r-loop" checked={loop} onChange={e=>setLoop(e.target.checked)} className="size-3.5 accent-blue-500"/>Loop</label>
   <span className="text-xs tabular-nums text-zinc-500">{secs(range.to-range.from)} long</span>
   <button type="button" onClick={clear} className="ml-auto h-9 rounded-md px-3 hover:bg-white/5">Clear</button>
  </div>
 </div>}

/* ---------- side cards ---------- */
function RinkCard({f,layers,names}){

 const dots=f.people.map((p,i)=>({p:p.rink,t:p.team,c:i===f.carrier})).filter(x=>x.p)
 const vis=t=>layers.includes(t==='ref'?'Officials':t==='?'?'Unknown':t)
 const ps=f.state===1?['A',names.A]:f.state===2?['B',names.B]:f.state===3?[null,'Loose']:[null,'Unclear']
 return <section className="tactics bg-zinc-50 text-zinc-900 dark:bg-zinc-900 dark:text-white">
 <div className="flex items-center justify-center gap-2 text-xs"><strong className="mr-auto tracking-wide">LIVE RINK</strong>{['A','B'].map(k=><span key={k} className="flex items-center min-w-0 gap-1"><i className={'size-2 shrink-0 rounded-full '+TC[k].dot}/><span className="truncate">{names[k]}</span></span>)}</div>
<div className="relative min-h-0"><svg viewBox="0 0 85 200" className="absolute inset-0 size-full" role="img" aria-label="Live rink, left goal at top"><g transform="translate(85 0) rotate(90)">   <RinkBase/><RinkLines/>
<path d="M100 1V84" stroke="#ef385c" strokeWidth="1"/>
<path d="M11 37h-4q-2 0 -2 2v7q0 2 2 2h4M189 37h4q2 0 2 2v7q0 2 -2 2h-4" fill="#ef385c33" stroke="#ef385c"/>
<path d="M11 36.5a6 6 0 0 1 0 12zM189 36.5a6 6 0 0 0 0 12z" fill="#268eff33" stroke="#268eff" strokeWidth=".6"/>
   {f.mapped&&dots.map((d,i)=>vis(d.t)&&<g key={i}>{d.c&&layers.includes('Carrier')&&<circle cx={d.p[0]} cy={d.p[1]} r="5" className="fill-none stroke-blue-500 drop-shadow-[0_0_2px_#188aff]" strokeWidth="1.2"/>}<circle cx={d.p[0]} cy={d.p[1]} r={d.t==='ref'?2:2.7} className={MK[d.t].f+' stroke-white dark:stroke-zinc-950'} strokeWidth=".7"/></g>)}
   {f.mapped&&f.puck&&layers.includes('Puck')&&<circle cx={f.puck[0]} cy={f.puck[1]} r="1.8" className="fill-amber-400 stroke-zinc-900 dark:stroke-white" strokeWidth=".5"/>}
</g></svg></div><div className="truncate text-center text-xs font-medium">{f.mapped?<><span className="text-zinc-500">Puck · </span>{ps[1]}</>:'Map unavailable here'}</div> </section>}

function Highlights({z}){
 return <div className="grid grid-cols-3 gap-2 @3xl:gap-4">
 {[['Goals',z.goals],['Shots on goal',z.shots],['Possession',z]].map(([label,q])=>{
 const pct=q===z, a=q?.A,b=q?.B,sum=a+b,valid=a!=null&&b!=null&&sum>0
 const fmt=v=>pct?(valid?Math.round(v/sum*100)+'%':'—'):v??'—'
 return <div key={label} className={CARD+' p-2 @3xl:px-5 @3xl:py-3'}>
 <div className="grid grid-cols-2 @3xl:grid-cols-[1fr_auto_1fr] items-center font-semibold tabular-nums text-sm @3xl:text-xl"><span>{fmt(a)}</span><span className="col-span-2 row-start-1 @3xl:col-span-1 @3xl:col-start-2 text-center text-[11px] @3xl:text-sm font-medium text-zinc-500 dark:text-zinc-300">{label}</span><span className="text-right">{fmt(b)}</span></div>
 <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 mt-2">{valid&&<><span className="bg-team-a" style={{width:a/sum*100+'%'}}/><span className="bg-team-b flex-1"/></>}</div></div>
 })}</div>}
const evText=(e,m)=>{const n=e.team==='A'?m.a:m.b,o=e.team==='A'?m.b:m.a;return e.type==='turnover'?n+' won the puck from '+o:e.type==='shot'?'Shot on goal · '+n:'Goal · '+n}
const Events=React.memo(function Events({m,types,setTypes,teamF,setTeamF,pre,setPre,replay,api,rl,rh}){
 const inRange=rl!=null,toggleType=k=>setTypes(x=>({...x,[k]:!x[k]}))
 const base=useMemo(()=>m.events.filter(e=>(teamF==='all'||e.team===teamF)&&(!inRange||(e.time>=rl&&e.time<=rh))),[m,teamF,inRange,rl,rh])
 const list=base.filter(e=>types[e.type]),none=!KINDS.some(x=>types[x.k])
 return <section className={CARD+' flex min-w-0 flex-col'}>
  <div className="p-4 pb-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Events</h2>
    <label className="flex items-center gap-2 text-xs text-zinc-500">Replay from<select id="pre" value={pre} onChange={e=>setPre(+e.target.value)} className="h-8 rounded-md border border-zinc-300 bg-white px-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"><option value={10}>10 s before</option><option value={5}>5 s before</option></select></label></div>
   <div className="mt-3 flex flex-wrap gap-1.5">{KINDS.map(x=>{const on=types[x.k];return <button key={x.k} type="button" aria-pressed={on} onClick={()=>toggleType(x.k)} className={'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors '+(on?'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/15 dark:text-blue-300':'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800')}><Cap kind={x.k} className="size-2.5"/>{x.l}<span className="tabular-nums opacity-70">{base.filter(e=>e.type===x.k).length}</span></button>})}</div>
   <div className="mt-2 overflow-x-auto"><Seg sm label="Team" value={teamF} onChange={setTeamF} options={[{v:'all',l:'Both teams'},{v:'A',l:m.a},{v:'B',l:m.b}]}/></div>
   {inRange&&<p className="mt-2 text-xs text-zinc-500">Showing events in the time range</p>}
  </div>
  {list.length?<ul className="max-h-80 overflow-y-auto border-t border-zinc-100 dark:border-zinc-800">{list.map((e,i)=><li key={i} className={'flex items-center gap-3 px-4 py-1.5 '+(replay===e?'bg-blue-50 dark:bg-blue-500/10':'')}>
    <Cap kind={e.type} team={e.team} className="size-3 shrink-0"/><span className="min-w-0 flex-1 truncate text-sm">{evText(e,m)}</span><span className="text-xs tabular-nums text-zinc-500">{hms(e.time)}</span>
    <button type="button" onClick={()=>api.replay(e)} aria-label={'Replay '+evText(e,m)+' at '+hms(e.time)} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/10"><Icon n="replay" className="size-3.5"/><span className="hidden @md:inline">Replay</span></button></li>)}</ul>
  :<div className="border-t border-zinc-100 px-6 py-10 text-center dark:border-zinc-800"><p className="text-sm font-medium">No events to show</p><p className="mt-1 text-sm text-zinc-500">{none?'Turn on Turnovers, Shots or Goals to see them here.':'Nothing here for these filters. Try both teams or another event type.'}</p></div>}
 </section>})

/* ---------- live stats ---------- */
function Num({v,fmt,count,plus,live,right}){
 const x=useTween(v),prev=useRef(v),[fk,setFk]=useState(0),[pk,setPk]=useState(0)
 useEffect(()=>{const p=prev.current;prev.current=v;if(!count||p==null||v==null)return;if(Math.round(v)!==Math.round(p))setFk(k=>k+1);if(plus&&live&&v>p&&v-p<=3)setPk(k=>k+1)},[v])
 return <span className={'relative flex items-center '+(right?'justify-end':'')}>
  <span key={'n'+fk} className={'-mx-1 rounded px-1 text-base font-semibold tabular-nums '+(fk?'motion-safe:animate-flash':'')}>{v==null?'—':fmt(count?Math.round(x==null?v:x):(x==null?v:x))}</span>
  {pk>0&&<span key={'p'+pk} aria-hidden="true" className={'pointer-events-none absolute -top-3 text-[11px] font-semibold text-blue-600 opacity-0 motion-safe:animate-rise dark:text-blue-400 '+(right?'right-0':'left-0')}>+1</span>}
 </span>}
function Dual({a,b}){const A=useTween(a==null?0:a),B=useTween(b==null?0:b),mx=Math.max(A,B),wa=mx>0?A/mx*49:0,wb=mx>0?B/mx*49:0
 return <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="mt-1.5 h-1 w-full" aria-hidden="true"><rect width="49" height="4" className="fill-zinc-100 dark:fill-zinc-800"/><rect x="51" width="49" height="4" className="fill-zinc-100 dark:fill-zinc-800"/><rect x={49-wa} width={wa} height="4" className="fill-team-a"/><rect x="51" width={wb} height="4" className="fill-team-b"/></svg>}
function Row({label,a,b,fmt,count,plus,live}){return <div className="grid grid-cols-[4.75rem_minmax(0,1fr)_4.75rem] items-center gap-2 py-1.5">
 <Num v={a} fmt={fmt} count={count} plus={plus} live={live}/>
 <div className="min-w-0 text-center"><div className="text-[13px] leading-tight text-zinc-600 dark:text-zinc-400">{label}</div><Dual a={a} b={b}/></div>
 <Num v={b} fmt={fmt} count={count} plus={plus} live={live} right/></div>}
function Split({a,b}){const A=useTween(a),B=useTween(b),tot=A+B,pa=tot>0?A/tot*100:50
 return <div className="py-1.5"><div className="flex items-baseline justify-between gap-2"><span className="text-lg font-semibold tabular-nums">{tot>0?Math.round(pa)+'%':'—'}</span><span className="text-[13px] text-zinc-600 dark:text-zinc-400">Possession</span><span className="text-lg font-semibold tabular-nums">{tot>0?Math.round(100-pa)+'%':'—'}</span></div>
  <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full" aria-hidden="true">{tot>0?<><rect width={pa} height="4" className="fill-team-a"/><rect x={pa} width={100-pa} height="4" className="fill-team-b"/><rect x={pa-.4} width=".8" height="4" className="fill-white dark:fill-zinc-900"/></>:<rect width="100" height="4" className="fill-zinc-100 dark:fill-zinc-800"/>}</svg></div>}
function Group({title,note,children}){return <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800"><div className="mb-1 flex items-baseline justify-between gap-2"><h3 className="text-[13px] font-semibold">{title}</h3>{note&&<span className="text-xs text-zinc-500">{note}</span>}</div>{children}</div>}
const Stats=React.memo(function Stats({z,l,r,m,mode,setMode,range,total,setTotal,live,first}){
 const isLive=live==='live',lg=k=>z.sp[k].length?Math.max(...z.sp[k]):null,mn=k=>z.sp[k].length?z.sp[k].reduce((a,b)=>a+b,0)/z.sp[k].length:null
 const won=k=>z.ev.filter(e=>e.type==='turnover'&&e.team===k).length
 const sh=(k,f)=>z.shape[k]?z.shape[k][f]:null
 return <section className={CARD+' @container/stats p-4 @md:p-5'} aria-label="Team stats">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Team stats</h2>
   <div className="flex items-center gap-2 text-xs"><span className={'inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-medium '+(isLive?'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300':'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400')}>
    {isLive?<span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-blue-500 opacity-70 motion-reduce:hidden"/><span className="relative inline-flex size-1.5 rounded-full bg-blue-500"/></span>:live==='paused'?<Icon n="pause" className="size-2.5"/>:null}
    {isLive?'Live':live==='paused'?'Paused':'Totals'}</span><span className="tabular-nums text-zinc-500">{hms(l)} → {hms(r)}</span></div></div>
  <div className="mt-3 overflow-x-auto"><Seg sm label="Count over" value={mode} onChange={setMode} options={[{v:'sofar',l:'So far'},{v:'full',l:'Full game'},{v:'last10',l:'Last 10s'},...(range?[{v:'range',l:'Time range'}]:[])]}/></div>
  {mode==='range'&&range&&<button type="button" role="switch" aria-checked={total} onClick={()=>setTotal(!total)} className="mt-3 flex w-full items-center justify-between gap-3 text-left text-sm"><span><span className="block font-medium">Show range total</span><span className="block text-xs text-zinc-500">{total?'Whole range at once':'Numbers build up as the range plays'}</span></span><Knob on={total}/></button>}
  <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center text-sm font-semibold"><span className="flex min-w-0 items-center gap-1.5"><span className="size-2 shrink-0 rounded-full bg-team-a"/><span className="truncate">{m.a}</span></span><span/><span className="flex min-w-0 items-center justify-end gap-1.5"><span className="truncate">{m.b}</span><span className="size-2 shrink-0 rounded-full bg-team-b"/></span></div>
  {first&&<p className="mt-3 rounded-lg bg-zinc-50 px-3 py-2 text-sm text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">Press play to start counting</p>}
  <div className="grid gap-x-8 @2xl/stats:grid-cols-2">
   <div>
    <Group title="Score and shots">
     <Row label="Goals" a={z.goals&&z.goals.A} b={z.goals&&z.goals.B} fmt={int} count plus live={isLive}/>
     <Row label="Shots on goal" a={z.shots&&z.shots.A} b={z.shots&&z.shots.B} fmt={int} count plus live={isLive}/>

     {['A','B'].map(k=>{const q=m.d.scoreboard?.counts[k].filter(x=>x.time<=r);return q?.length&&q.at(-1).value<Math.max(...q.map(v=>v.value))?<p key={k} className="text-xs text-amber-600">{k==='A'?m.a:m.b} · Shot total decreased. Check video.</p>:null})}
    </Group>
    <Group title="Possession">
     <Split a={z.A} b={z.B}/>
     <p className="pb-1 text-xs text-zinc-500">Based on {sAmt(z.A+z.B)} of clear possession out of {sAmt(r-l)}</p>
     <Row label="Time with puck" a={z.A} b={z.B} fmt={secs}/>
     <Row label="Continuous control intervals" a={z.sp.A.length} b={z.sp.B.length} fmt={int} count/>
     <Row label="Longest interval" a={lg('A')} b={lg('B')} fmt={secs}/>
     <Row label="Mean interval" a={mn('A')} b={mn('B')} fmt={secs}/>
     <p className="pt-1 text-xs tabular-nums text-zinc-500">Clear possession {sAmt(z.A+z.B)} · Loose puck {sAmt(z.loose)} · Unclear {sAmt(z.unc)}</p>
    </Group>
   </div>
   <div>
    <Group title="Turnovers">
     <Row label="Turnovers won" a={won('A')} b={won('B')} fmt={int} count plus live={isLive}/>
     <Row label="Turnovers lost" a={won('B')} b={won('A')} fmt={int} count/>
    </Group>
    <Group title="Team shape" note="Players on camera only">
     <Row label="Team width (side to side)" a={sh('A','w')} b={sh('B','w')} fmt={metres}/>
     <Row label="Team length (end to end)" a={sh('A','l')} b={sh('B','l')} fmt={metres}/>
     <Row label="Avg distance between teammates" a={sh('A','d')} b={sh('B','d')} fmt={metres}/>
    </Group>
   </div>
  </div>
 </section>})

/* ---------- heatmaps and paths ---------- */
function blur(g,W,H,r){const t=new Float32Array(g.length)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){let s=0;for(let k=-r;k<=r;k++){const xx=x+k;if(xx>=0&&xx<W)s+=g[y*W+xx]}t[y*W+x]=s}
 for(let x=0;x<W;x++)for(let y=0;y<H;y++){let s=0;for(let k=-r;k<=r;k++){const yy=y+k;if(yy>=0&&yy<H)s+=t[yy*W+x]}g[y*W+x]=s}}
function Heat({pts,rgb}){const c=useRef()
 useEffect(()=>{const ctx=c.current.getContext('2d'),W=100,H=43,g=new Float32Array(W*H)
  for(let i=0;i<pts.length;i+=2){const x=Math.min(W-1,pts[i]/2|0),y=Math.min(H-1,pts[i+1]/2|0);g[y*W+x]++}
  blur(g,W,H,2);blur(g,W,H,2);let mx=0;for(const v of g)if(v>mx)mx=v
  const img=ctx.createImageData(W,H);for(let i=0;i<g.length;i++){const a=mx?Math.pow(g[i]/mx,.55):0;img.data[i*4]=rgb[0];img.data[i*4+1]=rgb[1];img.data[i*4+2]=rgb[2];img.data[i*4+3]=Math.round(a*230)}
  ctx.putImageData(img,0,0)},[pts,rgb])
 return <canvas ref={c} width="100" height="43" className="absolute inset-0 h-full w-full rounded-[14%/33%]" aria-hidden="true"/>}
const Spatial=React.memo(function Spatial({geo,names}){
 const [view,setView]=useState('heat')
 const zs=k=>{const zz=geo.zones[k],n=zz[0]+zz[1]+zz[2];return n?['Left','Neutral','Right'].map((x,i)=>x+' '+Math.round(zz[i]/n*100)+'%').join(' · '):'No positions in this window'}
 const lab=k=>k==='puck'?'Puck':names[k]
 return <section className={CARD+' mt-5 p-4 @md:p-5'}>
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Where they played</h2><p className="text-sm tabular-nums text-zinc-500">{hms(geo.l)} → {hms(geo.r)} · rink sides follow the camera</p></div><Seg sm label="View" value={view} onChange={setView} options={[{v:'heat',l:'Heatmaps'},{v:'paths',l:'Team paths'}]}/></div>
  {view==='heat'?<div className="mt-4 grid gap-5 @2xl:grid-cols-3">{['A','B','puck'].map(k=><figure key={k}>
    <div className="relative aspect-[200/85]"><svg viewBox="0 0 200 85" className="absolute inset-0 h-full w-full"><RinkBase/></svg><Heat pts={geo.pts[k]} rgb={RGB[k]}/><svg viewBox="0 0 200 85" className="absolute inset-0 h-full w-full"><RinkLines/></svg></div>
    <figcaption className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="flex items-center gap-1.5 font-medium"><span className={'size-2 rounded-full '+(k==='puck'?'bg-puck':TC[k].dot)}/>{lab(k)}</span><span className="text-xs tabular-nums text-zinc-500">{zs(k)}</span></figcaption></figure>)}</div>
  :<div className="mt-4 grid gap-5 @2xl:grid-cols-2">{['A','B'].map(k=><figure key={k}>
    <svg viewBox="0 0 200 85" className="w-full" role="img" aria-label={'Centre of '+names[k]+' skaters over time'}><RinkBase/><RinkLines/>{geo.path[k].map((seg,i)=><polyline key={i} points={seg.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ')} className={'fill-none '+TC[k].stroke} strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round"/>)}</svg>
    <figcaption className="mt-2 flex items-center gap-1.5 text-sm font-medium"><span className={'size-2 rounded-full '+TC[k].dot}/>Centre of {names[k]} skaters{geo.path[k].length?'':<span className="font-normal text-zinc-500"> · needs three skaters on camera</span>}</figcaption></figure>)}</div>}
 </section>})

/* ---------- boot ---------- */
class Catch extends React.Component{constructor(p){super(p);this.state={e:null}}static getDerivedStateFromError(e){return {e}}render(){return this.state.e?<p className="p-6 text-sm text-red-400">Playback error: {String(this.state.e)}</p>:this.props.children}}

createRoot(document.getElementById('root')).render(<Catch><App/></Catch>)
