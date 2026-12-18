import test from 'node:test'
import assert from 'node:assert/strict'
import {recover,valueAt} from './score.js'
test('reject repeated false highs and recover a score and shot jump',()=>{
 const rows=Array.from({length:60},(_,t)=>[t,{score_A:t<2?'10':t<30?'0':'1',score_B:'0',shots_A:t<20?'0':t<22?'75':'3',shots_B:'0'}])
 const d=recover({readings:rows,events:[{type:'turnover',time:1}]})
 assert.equal(valueAt(d,40,'A','goal').value,1)
 assert.equal(valueAt(d,40,'A','shot').value,3)
 assert.deepEqual(d.events.map(e=>e.type),['turnover','goal'])
 assert.equal(valueAt(d,5,'A','goal').value,0)
})
