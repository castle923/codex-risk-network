// A trial never writes to local storage or talks to the warehouse.
// Each accepted step owns a full server response so undo restores trend and streaks too.
export function startTrial(report, mode, review, id) {
 const first = {...report,source:'simulation',name:'가상 실험',status:'hypothetical',
   note:'가상 실험 시작 · 원본 데이터 보존'}
 return {
   origin:{report, mode, review, id},
   states:[{report:first, id, label:'실험 시작', step:0}],
   cursor:0
 }
}

export function advance(trial, report, id, label) {
 const current = trial.states[trial.cursor]
 trial.states.splice(trial.cursor + 1)
 trial.states.push({report, id, label, step:current.step+1})
 if (trial.states.length>31) trial.states.shift()
 trial.cursor=trial.states.length-1
}

export function move(trial, index) {
 if (!Number.isInteger(index) || index<0 || index>=trial.states.length) return null
 trial.cursor=index
 return trial.states[index]
}

export function limits(node, paired=false) {
 const {critical, warn, value, unit} = node
 const cap = paired ? 2 : unit==='%' && critical<=100 && (value??0)<=100 ? 100 : 1e9
 const whole=Number.isInteger(warn)&&Number.isInteger(critical)&&Number.isInteger(value??0)
 const round = n=>whole?Math.round(n):Number(n.toPrecision(8))
 const max=Math.max(value??0,critical,Math.min(cap,round(critical*1.5)))
 const danger=Math.max(critical,Math.min(cap,round(critical*1.25)))
 const normal=round(warn*.5)
 return {
   max, step:whole?'1':'any',
   presets:{critical:danger,warning:warn,unknown:null,normal:normal<warn?normal:0}
 }
}

export function previewLevel(n,v) {
 if(v===null)return 'unknown'
 return v>=n.critical?'critical':v>=n.warn?'warning':'normal'
}
