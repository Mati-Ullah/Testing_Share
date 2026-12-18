// Offline smoothing. Timestamps are the first supporting readings, not puck crossings.
const num=(s,max)=>/^(0|[1-9]\d?)$/.test(String(s))&&Number(s)<=max?Number(s):null
export function recover(d){
 const rows=d.readings||[]
 if(!rows.length)return d
 const scores=[],events=d.events.filter(e=>!['goal','shot'].includes(e.type))
 const counts={A:[],B:[]}
 for(let i=0;i<rows.length;i++){
   const [time,r]=rows[i]
   const a=num(r.score_A,15),b=num(r.score_B,15)
   if(a===null||b===null)continue
   if((num(r.shots_A,99)??99)<a||(num(r.shots_B,99)??99)<b)continue
   const prev=scores.at(-1)
   if(prev && (a<prev.A||b<prev.B||a+b===prev.A+prev.B))continue
   const same=rows.slice(i,i+12).filter(([t,x])=>t-time<=12&&num(x.score_A,15)===a&&num(x.score_B,15)===b)
   if(same.length<5)continue
   if(!prev&&same.length<7)continue
   if(prev&&a+b-prev.A-prev.B>1&&same.length<10)continue
   if(prev&&a+b===prev.A+prev.B+1){
     const team=a>prev.A?'A':'B'
     events.push({type:'goal',team,count:team==='A'?a:b,time,source:'estimated scoreboard change'})
   }
   scores.push({time,A:a,B:b})
 }
 for(const team of ['A','B']){
   const k='shots_'+team, track=counts[team]
   for(let i=0;i<rows.length;i++){
    const [time,r]=rows[i],n=num(r[k],99),s=at(scores,time)
    if(!s||n===null||n<s[team])continue
    const valid=x=>num(x.score_A,15)===s.A&&num(x.score_B,15)===s.B
    if(!valid(r))continue
    const prev=track.at(-1)
    if(prev?.value===n)continue
    const delta=prev?n-prev.value:0
    const required=!prev?5:delta===1?4:delta===-1?10:8
    const votes=rows.slice(i,i+16).filter(([t,x])=>t-time<=16&&valid(x)&&num(x[k],99)===n)
    if(votes.length<required||delta < -1 || (prev&&delta>Math.max(2,Math.floor((time-prev.time)/6))))continue
    if(delta===-1&&votes.length<12)continue
    track.push({time,value:n,delta})
    if(delta===1&&!track.slice(0,-1).some(p=>p.value>=n))events.push({type:'shot',team,time,count:n,source:'estimated scoreboard change'})
   }
 }
 return {...d,events:events.sort((a,b)=>a.time-b.time),scoreboard:{scores,counts}}
}
export function at(rows,t){return rows?.findLast(r=>r.time<=t)}
export function valueAt(d,t,team,field){
 const board=d.scoreboard
 if(!board)return null
 const row=at(field==='goal'?board.scores:board.counts[team],t)
 return row?{value:field==='goal'?row[team]:row.value,time:row.time}:null
}
