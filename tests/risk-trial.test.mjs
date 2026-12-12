import test from 'node:test'
import assert from 'node:assert/strict'
import {startTrial,advance,move,limits,previewLevel} from '../public/risk-trial.mjs'

test('A trial is distinct from its original, undo keeps the original and a new step discards redo',()=>{
 const report=Object.freeze({source:'demo',name:'a',nodes:[{id:3}]})
 const t=startTrial(report,'demo',{summary:'review'},3)
 assert.equal(t.states[0].report.source,'simulation')
 assert.equal(t.origin.report.source,'demo')
 advance(t,{source:'simulation',kind:'a'},3,'a')
 advance(t,{source:'simulation',kind:'b'},4,'b')
 assert.equal(move(t,1).report.kind,'a')
 assert.equal(move(t,2).id,4)
 move(t,1)
 advance(t,{source:'simulation',kind:'c'},1,'c')
 assert.equal(t.states.length,3)
 assert.equal(move(t,2).report.kind,'c')
 assert.equal(t.origin.report,report)
 assert.equal(move(t,3),null)
 assert.equal(t.cursor,2)
})

test('Bounded undo history retains a stable origin and absolute step',()=>{
 const t=startTrial({source:'warehouse'},'warehouse',null,7)
 for(let i=1;i<=50;i++)advance(t,{source:'simulation',i},2,'update')
 assert.equal(t.states.length,31)
 assert.equal(t.states[0].step,20)
 assert.equal(t.states[t.cursor].step,50)
 assert.equal(t.origin.report.source,'warehouse')
})

test('Presets produce valid levels even at the edges of the allowed range',()=>{
 for(const [warn,critical,unit] of [[1,2,'대'],[400,800,'ms'],[75,90,'%'],[.1,.10001,'초'],[999999999,1000000000,'']]){
  const n={warn,critical,unit,value:null}
  const {presets,max}=limits(n,unit==='대')
  for(const [name,v] of Object.entries(presets)){
   assert.equal(previewLevel(n,v),name)
   if(v!==null)assert.ok(v>=0&&v<=max&&max<=1e9)
  }
  if(unit==='대')assert.equal(max,2)
  if(unit==='%')assert.equal(max,100)
 }
})
