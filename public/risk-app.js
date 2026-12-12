
import icons from './vendor/risk-icons.js'
import { createRiskOrb } from './risk-orb.js'
import { answer, nodeInsight } from './risk-dialogue.mjs'
import { startTrial, advance, move, limits, previewLevel } from './risk-trial.mjs'

const $ = selector => document.querySelector(selector)
const pad = n => String(n).padStart(2,'0')
const value = n => n == null ? '—' : n.toLocaleString('ko-KR',{maximumSignificantDigits:8})
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const status = {critical:'위험', warning:'주의', normal:'정상', unknown:'미확인'}
const color = {critical:'#ff6b83',warning:'#ffbd63',normal:'#61d7bc',unknown:'#a0acc1'}
const icon = (name,size=16) => `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${icons[name].map(([tag,attrs])=>`<${tag} ${Object.entries(attrs).map(([k,v])=>`${k}="${v}"`).join(' ')}/>`).join('')}</svg>`
document.querySelectorAll('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon,17))
const panel=$('#panel'), body=$('#body')
const motionQuery=matchMedia('(prefers-reduced-motion: reduce)')
const STORE='codex-risk-v2-custom'
let data, review, mode='demo', selected=3, fullTrend=[], step=30
let trial=null, changing=false, chatting=false
let paused=motionQuery.matches, playing=false, timer, request=0, messageTimer, pickerTimer
const MOTION='codex-risk-v2-motion'
try{
 const savedMotion=sessionStorage.getItem(MOTION)
 if(savedMotion)paused=savedMotion==='paused'
}catch{}
const item = id => data.nodes[id-1]
const reading = n => n.value===null?'미수신':value(n.value)+esc(n.unit)
const badge = level=>`<span class="badge ${level}"><i class="dot"></i>${status[level]}</span>`
const orb=createRiskOrb($('#graph'),choose,beginTrial)
function notice(msg){
 clearTimeout(messageTimer)
 $('#notice').textContent=msg
 $('#notice').hidden=false
 messageTimer=setTimeout(()=>{$('#notice').hidden=true},4200)
}
function control(btn,title,svg){
 btn.title=title;btn.setAttribute('aria-label',title);btn.innerHTML=icon(svg)
}
function setMotion(pause){
 paused=pause;orb.pause(paused||panel.open)
 control($('[data-act="motion"]'),paused?'회전 재개':'회전 일시정지',paused?'play':'pause')
}
function rememberMotion(pause){
 setMotion(pause)
 try{sessionStorage.setItem(MOTION,pause?'paused':'playing')}catch{}
}
motionQuery.addEventListener('change',()=>rememberMotion(motionQuery.matches))
setMotion(paused)

async function call(payload){
 const resp=await fetch('/api/risk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(6000)})
 const result=await resp.json()
 if(!resp.ok)throw new Error(result.error||'네트워크를 평가하지 못했습니다.')
 return result
}
function schedule(){
 clearTimeout(timer)
 if(panel.open||document.hidden)return
 if(mode==='warehouse')timer=setTimeout(()=>load({mode},false),3000)
 else if(playing&&mode==='demo')timer=setTimeout(()=>load({mode,step:Math.min(step+1,30)},false),800)
}
async function load(payload,resetSelection=true){
 const id=++request
 clearTimeout(timer)
 try{
  const result=await call(payload)
  if(id!==request)return false
  if(resetSelection||mode!==result.mode||result.mode==='custom')resetChat()
  ;({report:data,mode,review}=result)
  if(mode==='demo'){
   step=payload.step??30
   if(step===30){fullTrend=data.trend;playing=false}
  }else playing=false
  if(resetSelection)selected=data.ranking[0]
  render()
  return true
 }catch(e){
  if(id!==request)return false
  playing=false
  if(mode==='warehouse'&&payload.mode===mode&&data){
   data={...data,createdAt:new Date().toISOString(),status:'unavailable',note:'로컬 분석 서버 응답 없음 · 재연결 중',trend:[],events:[],ranking:[1,2,3,4,5,6,7],
     counts:{unknown:7,normal:0,warning:0,critical:0},
     nodes:data.nodes.map(n=>({...n,value:null,score:null,history:[],streak:0,severity:'unknown',action:'',
      detail:'',evidence:'새 표본을 가져올 수 없습니다.',recommendation:'로컬 서버 연결 상태를 확인하세요.'}))}
   review=null;render()
  }
  const message=e.message.includes('fetch')?'로컬 서버에 연결할 수 없습니다. Start.cmd 실행을 확인하세요.':e.message
  if(!data)$('#nodeList').innerHTML='<div class="empty">서버 응답을 확인하고 새로 고침하세요.</div>'
  if(panel.open&&$('#formError'))$('#formError').textContent=message
  else notice(message)
  return false
 }finally{if(id===request)schedule()}
}
function choose(id){
 if(!data)return
 if(id!==selected)$('#detail').scrollTop=0
 selected=id
 orb.select(id)
 document.querySelectorAll('.item').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.id===id))
 renderDetail()
 renderLab()
 if(chatting)chatContext()
}
function nodeIcon(n){
 const source=trial?.origin.report.source??data.source
 if(source==='warehouse')return 'boxes'
 if(source==='custom'||source==='simulation')return 'waypoints'
 return ['cloud','layers','cpu','database','refresh-cw','monitor-dot','hard-drive'][n.id-1]
}
function render(){
 $('#sourceLabel').textContent=({demo:'서비스 운영 · 예시',warehouse:'자동화 창고 · ROS 2',custom:'내 네트워크',import:data.source==='simulation'?'가상 실험 · 고정':'보고서 · 고정',simulation:'가상 실험 중'})[mode]
 $('#total').textContent=data.nodes.length
 $('#source').classList.toggle('simulated',!!trial)
 const levels=Object.keys(status).filter(k=>k!=='unknown'||data.counts[k])
 $('#counts').innerHTML=levels.map(k=>`<span class="count ${k}"><i class="dot"></i>${status[k]} <b>${data.counts[k]}</b></span>`).join('')+
 `<div class="distribution" aria-hidden="true">${levels.filter(k=>data.counts[k]).map(k=>`<i class="${k}" style="flex:${data.counts[k]}"></i>`).join('')}</div>`
 $('#nodeList').innerHTML=data.nodes.map(n=>`<button class="item ${n.severity}" data-id="${n.id}" aria-pressed="${selected===n.id}" title="${pad(n.id)} ${esc(n.name)} · ${esc(n.metric)}">
 <span class="nodeGlyph">${icon(nodeIcon(n),18)}</span><span class="copy"><b>${esc(n.name)}</b><small><span class="ink">${status[n.severity]}</span> ${reading(n)}</small></span>
 <span class="miniPlot">${plot(n,false)}</span></button>`).join('')
 $('#reviewLabel').textContent=review?'전체 검토 의견 보기':'Codex 검토 안내'
 $('#sourceNote').textContent=trial?'가상 실험 · '+trial.states[trial.cursor].step+'단계 · 원본 보존':mode==='import'?'불러온 보고서 · 실시간 갱신 꺼짐':data.note
 $('#trendName').textContent='최고 위험 점수'
 if(mode==='demo')$('#sourceNote').textContent='예시 데이터  ·  1분 간격'
 orb.update(data.nodes.map(n=>({...n,icon:nodeIcon(n)})))
 choose(selected)
 transport()
}

function plot(n,large){
 const a=n.history
 if(n.value===null||!a.length)return large?'<div class="empty">표본 없음 · 판정 보류</div>':''
 const w=large?320:70,h=large?100:36,p=large?6:4
 const lo=large?Math.min(n.warn,...a)*.85:Math.min(...a)
 const hi=large?Math.max(n.critical,...a)*1.04:Math.max(...a)
 const y=v=>hi===lo?h/2:h-p-(v-lo)/(hi-lo)*(h-2*p)
 const id='area'+n.id+(large?'a':'b')
 const points=a.map((v,i)=>`${(a.length===1?w-4:3+(w-7)*i/(a.length-1)).toFixed(2)},${y(v).toFixed(2)}`)
 const tint=!large&&n.severity==='normal'?'#5bd6c4':color[n.severity]
 const limits=large?[[n.warn,color.warning],[n.critical,color.critical]].map(([v,c])=>`<path d="M0 ${y(v)}h${w}" stroke="${c}" stroke-opacity=".52" stroke-dasharray="4 5" vector-effect="non-scaling-stroke"/>`).join(''):''
 return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(n.metric)} 최근 ${a.length}개 표본">
 <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${tint}" stop-opacity="${large ? .27 : .16}"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></linearGradient></defs>
 ${limits}
 ${a.length>1?`<polygon points="3,${h} ${points.join(' ')} ${w-4},${h}" fill="url(#${id})"/>
 <polyline fill="none" points="${points.join(' ')}" stroke="${tint}" vector-effect="non-scaling-stroke" stroke-width="${large?2.15:1.5}" stroke-linejoin="round"/>`:''}
 <circle cx="${w-4}" cy="${y(n.value)}" r="${large?3.3:2.4}" fill="${tint}"/></svg>`
}
function ref(id){
 const n=item(id)
 return `<button data-id="${id}" class="ref ${n.severity}" title="${esc(n.name)}" aria-label="${esc(n.name)} 선택">${pad(id)}</button>`
}
function renderDetail(){
 const n=item(selected), k=n.severity
 const targets=data.nodes.filter(i=>i.dependsOn.includes(selected)).map(i=>i.id)
 const limit=k==='critical'?n.critical:n.warn
 const delta=n.value-limit
 const advice=review?.advice.find(a=>a.id===n.id)?.comment
 const streak=n.streak>1&&!advice?.includes(n.streak+'개 표본')?`최근 ${n.streak}개 표본이 연속 ${status[k]} 등급입니다.`:''
 const difference=value(+Math.abs(delta).toPrecision(8))+(n.unit==='%'?'%p':esc(n.unit))
 const evidence = n.value==null?esc(n.evidence):
   `현재 값은 ${k==='critical'?'위험':'주의'} 기준${delta===0?'과 같습니다':`보다 ${difference} ${delta>0?'높습니다':'낮습니다'}`}. ${streak}`
 const rank=data.ranking.indexOf(n.id)+1
 $('#detail').innerHTML=`
 <div class="identity ${k}">
  <div class="who"><h3><button class="inspectName" data-act="inspectNode" aria-label="${esc(n.name)} 상세 정보">${esc(n.name)}${icon('arrow-up-right',16)}</button></h3><div class="priority"><span class="ink"><i class="dot"></i>${status[k]}</span>점검 ${rank}순위</div></div>
  <div class="score" title="위험 점수 · 100점 만점" aria-label="위험 점수 ${point(n)}">
    <svg viewBox="0 0 76 76" aria-hidden="true" fill="none" stroke-width="4.6"><g transform="rotate(135,38,38)" stroke-linecap="round"><circle cx="38" cy="38" r="32" pathLength="100" stroke="#263147" stroke-dasharray="75 100"/><circle cx="38" cy="38" r="32" pathLength="100" stroke="var(--tone)" stroke-dasharray="${(n.score||0)*.75} 100" opacity="${n.score?1:0}"/></g></svg>
    <strong>${n.score??'—'}</strong><small>위험 점수</small>
  </div>
 </div>
 <div class="measure">
 <div class="label"><span>${esc(n.metric)}</span><strong class="${k} ink">${reading(n)}</strong></div>
 <div class="spark">${plot(n,true)}</div>
 <div class="bounds"><span class="warning"><i class="dot"></i>주의 ${value(n.warn)}${esc(n.unit)}</span><span class="critical"><i class="dot"></i>위험 ${value(n.critical)}${esc(n.unit)}</span></div>
 </div>
 <div class="analysis"><h3>판정 근거</h3><p>${evidence}</p>
 ${n.detail?`<p>${esc(n.detail)}</p>`:''}
 </div>
 <div class="advice analysis"><h3>${icon(advice?"terminal":"list-checks",15)}${advice?'Codex 검토 의견':mode==='import'&&n.action&&n.value!=null?'보고서의 점검 메모':'권장 점검'}</h3><p>${esc(advice||n.recommendation)}</p></div>`
 $('#links').innerHTML=`<button class="text-link" data-act="paths" aria-label="영향 경로 상세">영향 경로 ${icon('chevron-right',13)}</button>
 <div class="trail">${n.dependsOn.map(ref).join('')}${n.dependsOn.length?icon('arrow-right',15):''}
 <span class="selectedPath ${k}" aria-label="선택 ${pad(n.id)}">${pad(n.id)}</span>${targets.length?icon('arrow-right',15):''}${targets.map(ref).join('')}</div>
 <button class="openProfile" data-act="inspectNode" aria-label="노드 상세" title="${esc(n.name)} 상세 정보">노드 상세 ${icon('arrow-up-right',14)}</button>`
}
// Render in CSS pixels. The overlay slider's 12px thumb travels between
// x=6 and x=width-6, so each sample sits directly under its selectable point.
const colors = new Map([
  ['normal', '#649dff'], ['warning', '#ffbd63'], ['critical', '#ff6b83']
])
const charts = new WeakMap()
let nextId = 0
let observer
const round = n => Math.round(n * 100) / 100

// Shape-preserving cubic interpolation for equally spaced samples. Harmonic
// tangents flatten at extrema, without inventing a peak across a threshold.
function spline(run) {
  const dy = run.slice(1).map((point, i) => point.y - run[i].y)
  const tangent = run.map((_, i) => {
    if (i === 0) return dy[0]
    if (i === dy.length) return dy[i-1]
    const a = dy[i-1], b = dy[i]
    return a * b > 0 ? 2 * a * b / (a + b) : 0
  })
  let d = `M${run[0].x},${run[0].y}`
  for (let i = 1; i < run.length; i++) {
    const p = run[i-1], q = run[i], third = (q.x - p.x) / 3
    d += `C${round(p.x+third)},${round(p.y+tangent[i-1]/3)} ${round(q.x-third)},${round(q.y-tangent[i]/3)} ${q.x},${q.y}`
  }
  return d
}

function paint(target, state) {
  const w = target.clientWidth, h = target.clientHeight
  if (w < 14 || h < 24) return
  const { trend, index, demo, id } = state
  const count = trend.length, top = 5, base = h - 18
  const x = i => count > 1 ? round(6 + i*(w-12)/(count-1)) : w/2
  const y = score => round(base - (base-top)*score/100)
  const points = trend.map((sample, i) => ({
    x: x(i), color: colors.get(sample?.severity) || '#8492a8',
    y: Number.isFinite(sample?.score) ? y(Math.min(100, Math.max(0, sample.score))) : null
  }))
  const svg = content => `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" aria-hidden="true" style="display:block;pointer-events:none">${content}</svg>`
  if (!count) {
    target.innerHTML = svg(`<text x="6" y="${h/2+4}" fill="#92a0b8" font-size="12">표본 수신 대기</text>`)
    return
  }

  const current = points[index]
  const stops = points.map((p,i) => {
    const stop = opacity => `<stop offset="${i/Math.max(1,count-1)}" stop-color="${p.color}" stop-opacity="${opacity}"/>`
    // A double stop changes opacity at the cursor, without dimming the last
    // observed segment or letting the gradient cross into a gap in the data.
    return stop(i > index ? .32 : 1) + (i === index && i < count-1 ? stop(.32) : '')
  }).join('')
  const defs = `<defs>
    <linearGradient id="${id}-ink" gradientUnits="userSpaceOnUse" x1="6" x2="${w-6}" y1="0" y2="0">${stops}</linearGradient>
    <linearGradient id="${id}-fade" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${top}" y2="${base}">
      <stop stop-color="white" stop-opacity=".36"/><stop offset="1" stop-color="white" stop-opacity=".01"/>
    </linearGradient>
    <mask id="${id}-area" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}">
      <rect width="${w}" height="${base}" fill="url(#${id}-fade)"/>
    </mask>
  </defs>`
  const grid = `<path d="M6 ${base+.5}H${w-6}" stroke="#354156" stroke-width=".8"/>
    <path d="M6 ${y(40)}H${w-6}M6 ${y(75)}H${w-6}" stroke="#899cbd" stroke-opacity=".18" stroke-dasharray="3 5"/>`

  let line = '', area = '', marks = ''
  for (let i = 0; i < count;) {
    const p = points[i]
    if (p.y == null) {
      marks += `<path d="M${p.x-2} ${base-1}h4" stroke="#8492a8" stroke-width="1.5"/>`
      i++
      continue
    }
    const start = i++
    while (i < count && points[i].y != null) i++
    if (i === start+1) {
      if (p !== current) marks += `<circle cx="${p.x}" cy="${p.y}" r="2.4" fill="${p.color}" opacity="${start > index ? .32 : 1}"/>`
      continue
    }
    const d = spline(points.slice(start,i))
    line += d
    area += `${d}V${base}H${p.x}Z`
  }
  const trace = line ? `<path d="${area}" fill="url(#${id}-ink)" mask="url(#${id}-area)"/>
    <path d="${line}" fill="none" stroke="url(#${id}-ink)" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"/>` : ''
  const cursor = `<path d="M${current.x} 1V${base+2}" stroke="#f5f8ff" stroke-opacity=".76"/>
    ${current.y == null ? '' : `<circle cx="${current.x}" cy="${current.y}" r="5" fill="${current.color}" fill-opacity=".24"/>
    <circle cx="${current.x}" cy="${current.y}" r="3" stroke="#fff" stroke-width="1.6" fill="${current.color}"/>`}`

  // Reserve both edge labels before placing any intermediate ticks.
  const ticks = []
  const space = demo ? 39 : 29
  const tick = (i, anchor, pos) => {
    const text = String(i+1).padStart(2,'0') + (demo ? '분' : '')
    ticks.push(`<text x="${pos}" y="${h-2}" text-anchor="${anchor}" fill="${i===index?'#d3dcec':'#8e9db5'}">${text}</text>`)
  }
  if (count === 1 || w < space*2) tick(index,'middle',w/2)
  else {
    tick(0,'start',0)
    const stride = (w-12)*5/(count-1) >= space ? 5 : 10
    for (let i = stride-1; i < count-1; i += stride) {
      if (Math.min(x(i),w-x(i)) >= space*1.3) tick(i,'middle',x(i))
    }
    tick(count-1,'end',w)
  }
  const ticksSvg = `<g font-size="${w<370?10:11}" font-weight="500" font-family="Pretendard, sans-serif" style="font-variant-numeric:tabular-nums">${ticks.join('')}</g>`
  const missing = `<text x="50%" y="${base/2+5}" text-anchor="middle" fill="#a4b3c9" font-size="12">측정값 미수신</text>`
  target.innerHTML = svg(defs + grid + trace + marks + ticksSvg + (points.some(p => p.y != null) ? cursor : missing))
}

function renderTrend(target, trend, index, demo) {
  if (!charts.has(target)) {
    charts.set(target, {id: 'risk-trend-' + ++nextId})
    if (typeof ResizeObserver !== 'undefined') {
      observer ??= new ResizeObserver(entries => {
        for (const {target} of entries) paint(target, charts.get(target))
      })
      observer.observe(target)
    }
  }
  const state = charts.get(target)
  state.trend = Array.isArray(trend) ? trend : []
  const last = Math.max(0, state.trend.length-1)
  state.index = Number.isInteger(index) ? Math.max(0,Math.min(last,index)) : last
  state.demo = Boolean(demo)
  paint(target, state)
}

function transport(){
 const host=$('#transport'), demo=mode==='demo'
 const trend=demo?fullTrend:data.trend, size=trend.length
 // Keep the native slider and play button mounted during playback and scrubbing.
 if(!host.querySelector('.ruler'))host.innerHTML=`<div class="score-track">
  <button data-act="play"></button>
  <div class="ruler">
   <div class="samples" aria-hidden="true"></div>
   <input id="seek" type="range" min="1" aria-label="예시 시점">
   <span class="readout" aria-hidden="true" hidden></span>
  </div>
  <span class="time"></span>
 </div>`
 const button=host.querySelector('[data-act="play"]'), ruler=host.querySelector('.ruler')
 const samples=ruler.querySelector('.samples'), seek=$('#seek'), tip=ruler.querySelector('.readout')
 const time=host.querySelector('.time')
 const describe=i=>`${demo?pad(i+1)+'분':i+1+'번째 표본'} · ${trend[i].score==null?'미확인':trend[i].score+'점'}`
 const setPlay=()=>control(button,playing?'재생 일시정지':'예시 재생',playing?'pause':'play')
 button.hidden=seek.hidden=!demo
 setPlay()
 function position(pos){
  renderTrend(samples,trend,pos-1,demo)
  if(demo){
   seek.setAttribute('aria-valuetext',describe(pos-1))
   time.textContent=pad(pos)+' / '+size
  }
 }
 function dismiss(){
  tip.hidden=true
  ruler.style.removeProperty('--hoverX')
 }
 function inspect(i){
  if(!size)return
  dismiss()
  const x=size<2?ruler.clientWidth/2:6+i*(ruler.clientWidth-12)/(size-1)
  ruler.style.setProperty('--hoverX',x+'px')
  tip.textContent=describe(i)
  tip.hidden=false
  const width=ruler.clientWidth
  tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth,x-tip.offsetWidth/2))+'px'
 }
 if(demo){
  seek.max=size
  seek.value=step
 }else{
  time.textContent=mode==='warehouse'?(data.status==='unavailable'?'미연결':data.status==='paused'?'정지 중':'3초 갱신'):size+'개 표본'
 }
 position(demo?step:size)
 seek.oninput=()=>{
  ++request;playing=false;clearTimeout(timer);clearTimeout(pickerTimer)
  const pos=seek.valueAsNumber
  setPlay()
  position(pos)
  inspect(pos-1)
  pickerTimer=setTimeout(()=>load({mode:'demo',step:pos},false),135)
 }
 ruler.onpointermove=ruler.onpointerdown=e=>{
  const bounds=ruler.getBoundingClientRect()
  const i=Math.round((e.clientX-bounds.left-6)*(size-1)/Math.max(1,bounds.width-12))
  inspect(Math.min(size-1,Math.max(0,i)))
 }
 ruler.onpointerleave=ruler.onpointercancel=seek.onblur=dismiss
 if(seek.matches(':focus-visible')&&demo)inspect(step-1)
 else dismiss()
}


function show(title,content,symbol){
 if(changing)return
 ++request;playing=false;clearTimeout(timer);clearTimeout(pickerTimer)
 orb.pause(true)
 $('#title').innerHTML=icon(symbol,19)+esc(title)
 body.innerHTML=content+'<p id="formError" class="error" role="alert"></p>'
 if(!panel.open)panel.showModal()
 body.scrollTop=0
}
panel.addEventListener('close',()=>{
 ++request
 body.replaceChildren()
 orb.pause(paused)
 if(data)transport()
 schedule()
})
function choice(action,svg,name,hint){
 return `<button data-act="${action}">${icon(svg,21)}<span><b>${name}</b><small>${hint}</small></span>${icon('chevron-right')}</button>`
}
function saved(){
 try{return JSON.parse(localStorage.getItem(STORE))}catch{return null}
}
function sources(){
 if(trial)return ledger()
 const entry=saved()
 show('데이터 선택',`<div class="choices">
 ${choice('demo','flask-conical','서비스 운영 예시','7개 서비스의 30분간 위험 변화 재생')}
 ${choice('warehouse','boxes','자동화 창고 시뮬레이터','로컬 ROS 2 · 크레인 14대 · 3초마다 상태 읽기')}
 ${choice('edit','sliders-horizontal','현재 노드 편집','현재 구성을 복사해 측정값과 기준, 연결 관계 지정')}
 ${entry?choice('restore','hard-drive','저장한 내 네트워크',esc(entry.time)):''}
 ${choice('import','file-up','보고서 열기','JSON 파일의 관측값으로 다시 판정 · 고정 화면')}
 </div><p>데이터를 바꾸면 저장하지 않은 편집 내용은 사라집니다. 창고 연결은 이 화면에서 선택한 동안만 상태를 조회합니다.</p>`,'database')
}
async function switchTo(payload){
 if(await load(payload))panel.close()
}
$('#importFile').onchange=async e=>{
 const [file]=e.target.files
 e.target.value=''
 if(!file)return
 const token=request
 try{
  if(file.size>500000)throw new Error('500KB 이내의 보고서를 선택하세요.')
  const snapshot=JSON.parse((await file.text()).replace(/^\uFEFF/,''))
  if(token===request&&panel.open)await switchTo({mode:'import',data:snapshot})
 }catch(err){
  if(token===request&&panel.open)$('#formError').textContent=err instanceof SyntaxError?'JSON 형식을 확인하세요.':err.message
 }
}
function edit(){
 if(trial)return ledger()
 const n=item(selected)
 const field=(key,label,limit)=>`<label>${label}<input name="${key}" value="${esc(n[key]??'')}" ${limit?`type="text" maxlength="${limit}"`:'type="number" step="any" min="0" max="1000000000"'} ${key==='value'||key==='unit'?'':'required'}></label>`
 show('노드 및 기준 편집',`<form id="editor">
 <label>편집할 노드<select id="editId">${data.nodes.map(i=>`<option value="${i.id}" ${i.id===selected?'selected':''}>${pad(i.id)}　${esc(i.name)}</option>`).join('')}</select></label>
 <div class="fields">${field('name','노드 이름',12)}${field('metric','측정 지표',24)}${field('value','현재 값 · 비우면 미확인') }${field('unit','단위',8)}${field('warn','주의 기준 이상') }${field('critical','위험 기준 이상')}</div>
 <h3>이 노드가 의존하는 대상</h3><div class="options">
 ${data.nodes.filter(i=>i.id!==n.id).map(i=>`<label><input name="deps" type="checkbox" value="${i.id}" ${n.dependsOn.includes(i.id)?'checked':''}>${pad(i.id)} ${esc(i.name)}</label>`).join('')}</div>
 <p>값이 높을수록 위험한 지표를 사용하세요. 이름이나 지표, 단위를 변경하면 해당 노드의 이전 기록이 초기화됩니다. 각 노드를 적용한 뒤 다음 노드를 편집하세요.</p>
 <div class="options"><label><input type="checkbox" name="save">이 브라우저에 7개 노드 모두 저장${saved()?' · 기존 저장본 교체':''}</label></div>
 <div class="field-actions"><button class="primary" type="submit">${icon('check')}${mode==='custom'?'변경 적용':'내 네트워크로 복사'}</button><button class="outline" data-act="close" type="button">취소</button></div>
 </form>`,'sliders-horizontal')
 $('#editId').onchange=e=>{choose(+e.target.value);edit()}
 $('#editor').onsubmit=async e=>{
  e.preventDefault()
  const form=new FormData(e.target)
  const patch={name:form.get('name').trim(),unit:form.get('unit').trim(),metric:form.get('metric').trim(),
    value:form.get('value')===''?null:+form.get('value'),warn:+form.get('warn'),critical:+form.get('critical'),
    dependsOn:form.getAll('deps').map(Number),action:'',detail:''}
  if((n.value==null&&patch.value!=null)||['name','unit','metric'].some(k=>patch[k]!==n[k]))patch.history=[]
  const nodes=data.nodes.map(i=>i.id===n.id?{...i,...patch}:i)
  if(await load({mode:'custom',data:{name:'내 네트워크',nodes}},false)){
   panel.close()
   if(form.has('save')){
    try{
     localStorage.setItem(STORE,JSON.stringify({time:new Date().toLocaleString('ko-KR'),data}))
     notice('저장했습니다. 데이터 선택에서 다시 열 수 있습니다.')
    }catch{notice('현재 화면에만 적용했습니다. 브라우저 저장 권한을 확인하세요.')}
   }else notice('현재 화면에 적용했습니다. 새로고침하면 예시로 돌아갑니다.')
  }
 }
}
function entry(n,label,text){
 return `<button class="entry ${n.severity}" data-id="${n.id}"><span class="micro">${esc(label)}</span><div><b>${pad(n.id)}　${esc(n.name)}</b><p>${esc(text)}</p></div><span class="ink">${status[n.severity]}</span></button>`
}
function inspectNode(){
 const n=item(selected), h=n.value==null?[]:n.history
 const {role,highlights,checks}=nodeInsight(n,trial?.origin.report.source??data.source)
 const high=h.length?Math.max(...h):null
 const delta=h.length>1?n.value-h.at(-2):null
 const unit=n.unit==='%'?'%p':n.unit
 const change=delta==null?'—':delta===0?'변동 없음':(delta>0?'+':'')+value(+delta.toPrecision(8))+unit
 const numbers=[
  {label:'직전 대비',value:change},{label:'최고값',value:high===null?'—':value(high)+n.unit},...highlights
 ]
 const grade=v=>v>=n.critical?'critical':v>=n.warn?'warning':'normal'
 const source=$('#sourceLabel').textContent
 const tab=i=>`<button data-inspect="${i.id}" class="${i.severity}" aria-label="${esc(escLabel(i))} 상세" title="${esc(escLabel(i))}" aria-pressed="${i.id===selected}">${icon(nodeIcon(i),17)}<small>${pad(i.id)}</small></button>`
 const history=h.length?`<div class="profile-history">
  <div class="profile-range">${h.map((v,i)=>`<i class="${grade(v)}" style="height:${Math.max(4,100*v/(high||1))}%" aria-hidden="true"></i>`).join('')}
  <input type="range" min="1" max="${h.length}" value="${h.length}" id="sample" aria-label="${esc(n.name)} 표본 탐색"></div>
  <div class="sampleLegend"><span>최근 ${h.length}개 표본</span><output id="observed" for="sample"></output></div>
 </div>`:`<p class="noReading">현재 표본을 받지 못해 비교를 보류합니다.</p>`
 const depends=n.dependsOn.map(item)
 const downstream=data.nodes.filter(i=>i.dependsOn.includes(n.id))
 const peer=(i,kind)=>`<button class="peer ${i.severity}" data-inspect="${i.id}" aria-label="${esc(i.name)} 연결 상세"><i class="dot"></i><span>${esc(i.name)}</span><small>${kind}</small>${icon('chevron-right',13)}</button>`
 show('노드 상세',`<div class="profile ${n.severity}">
  <nav class="profile-nav" aria-label="노드 전환">${data.nodes.map(tab).join('')}</nav>
  <div class="profile-heading"><h3>${esc(escLabel(n))}</h3>${badge(n.severity)}${n.score==null?'':`<b class="ink">${point(n)}</b>`}<small>${esc(source)}</small></div>
  <p>${esc(role)}</p>
  <div class="readings">
   <div class="readingTitle"><span>${esc(n.metric)} <b>${reading(n)}</b></span>
    <small>주의 ${value(n.warn)}${esc(n.unit)}　위험 ${value(n.critical)}${esc(n.unit)}</small></div>
   ${history}
   <dl>${numbers.map(s=>`<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}</dl>
  </div>
  <h3>점검 순서</h3>
  <ol>${checks.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>
  ${n.detail?`<p>${esc(n.detail)}</p>`:''}
  <div class="peers">${depends.map(i=>peer(i,'의존 대상')).join('')}${downstream.map(i=>peer(i,'영향 가능')).join('')}</div>
  <div class="field-actions"><button class="outline" data-act="paths">${icon('git-fork')}영향 경로</button>
   <button class="primary" data-try="${n.id}">${icon('flask-conical')}${trial?'실험으로 돌아가기':'가상 실험'}</button></div>
 </div>`,nodeIcon(n))
 const range=$('#sample')
 if(!range)return
 range.style.setProperty('--bin',100/h.length+'%')
 const bars=Array.from(range.parentNode.querySelectorAll('i'))
 function inspect(i){
  const v=h[i]
  const at=mode==='demo'?pad(i+1)+'분 시점':(i+1)+'번째'
  const measured=at+' · '+value(v)+n.unit+' · '+status[grade(v)]
  const observed=$('#observed')
  observed.textContent=measured
  observed.className='ink '+grade(v)
  range.setAttribute('aria-valuetext',measured)
  bars.forEach((bar,j)=>bar.classList.toggle('inspected',j===i))
 }
 range.oninput=()=>inspect(range.valueAsNumber-1)
 range.onpointermove=e=>{
  if(e.buttons||e.pointerType==='touch')return
  const rect=range.getBoundingClientRect()
  inspect(Math.min(h.length-1,Math.max(0,Math.floor((e.clientX-rect.left)*h.length/rect.width))))
 }
 range.onpointerleave=range.onfocus=()=>inspect(range.valueAsNumber-1)
 inspect(h.length-1)
}
function paths(){
 const n=item(selected)
 const group=(title,ids)=>`<h3>${title}</h3>${ids.length?ids.map(id=>entry(item(id),'NODE',item(id).evidence)).join(''):'<p>등록된 대상이 없습니다.</p>'}`
 const direct=n.affected.filter(id=>item(id).dependsOn.includes(n.id))
 show(escLabel(n)+' 영향 경로',`<p class="box">화살표는 의존 대상에서 그 영향을 받을 수 있는 노드로 향합니다. 실제 원인과 각 노드의 상태는 측정값을 보고 별도로 확인하세요.</p>
 ${group('이 노드가 의존하는 대상',n.dependsOn)}
 ${group('직접 영향을 받을 수 있는 노드',direct)}
 ${group('간접 영향을 받을 수 있는 노드',n.affected.filter(id=>!direct.includes(id)))}`,'git-fork')
}
function escLabel(n){return pad(n.id)+' '+n.name}
function events(){
 show('위험 등급 변동 기록',`<p>각 노드의 최근 표본을 기준으로 한 상대 시점입니다. 첫 표본이 주의 또는 위험이면 함께 표시합니다.</p>`+
 (data.events.map(e=>{
  const n=item(e.id)
  return entry({...n,severity:e.severity},e.ago?e.ago+(mode==='demo'?'분 전':'개 전'):'현재',n.metric+' · '+(e.value===null?'표본 없음':value(e.value)+n.unit))
 }).join('')||'<div class="empty">이 구간에 등급 변동이 없습니다.</div>'),'activity')
}
const downloadBtn=`<button class="primary" data-act="download">${icon('file-down')}JSON 저장</button>`
function report(){
 const top=item(data.ranking[0])
 show('위험 보고서',`<div class="box"><b>${esc($('#sourceLabel').textContent)} · ${esc(new Date(data.createdAt).toLocaleString('ko-KR'))} 판정</b>
 <p>${esc($('#sourceNote').textContent)}</p>
 <p>${data.counts.normal===7?'모든 노드가 현재 주의 기준 미만입니다.':`우선 점검 대상은 ${esc(escLabel(top))}입니다. ${esc(top.evidence)}`}</p></div>
 ${trial?comparisonTable():''}
 <h3>점검 우선순위</h3>
 <div class="wrap"><table><thead><tr><th>노드</th><th>측정값</th><th>주의 / 위험</th><th>등급</th><th>점수</th><th>영향 범위</th></tr></thead>
 <tbody>${data.ranking.map(id=>{
 const n=item(id)
 return `<tr><td><button class="text-link" data-id="${id}">${esc(escLabel(n))}</button></td><td>${reading(n)}</td><td>${value(n.warn)} / ${value(n.critical)}</td><td class="${n.severity} ink">${status[n.severity]}</td><td>${n.score??'—'}</td><td>${n.affected.length}개</td></tr>`
 }).join('')}</tbody></table></div>
 <p>점수는 기준 대비 측정값의 위치를 나타냅니다. 영향 범위는 이 노드에 직간접적으로 의존하는 노드 수입니다.</p>
 ${review?`<h3>Codex 검토 요약</h3><p>${esc(review.summary)}</p>`:''}
 <div class="field-actions">${downloadBtn}${trial?'<button class="outline" data-act="ledger">실험 기록</button>':`<button class="outline" data-act="review">${icon('terminal')}${review?'검토 의견 보기':'Codex 검토 안내'}</button>`}</div>`,'scroll-text')
}
function download(){
 const link=document.createElement('a')
 const experiment=trial?{before:trial.origin.report,steps:trial.states.slice(1,trial.cursor+1).map((s,i)=>({step:s.step,label:s.label,node:s.id,before:trial.states[i].report.nodes[s.id-1].value,after:s.report.nodes[s.id-1].value}))}:undefined
 link.href=URL.createObjectURL(new Blob([JSON.stringify({...data,codexReview:review,experiment},null,2)],{type:'application/json'}))
 link.download='codex-risk-'+data.createdAt.replace(/[^\d]/g,'').slice(0,14)+'Z.json'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),5000)
}


function opinions(){
 show('Codex 검토',`${review?`<div class="box"><b>저장된 의견 · ${esc(new Date(review.createdAt).toLocaleString('ko-KR'))}</b><p>${esc(review.summary)}</p></div>
 ${data.ranking.map(id=>entry(item(id),'NODE',review.advice.find(i=>i.id===id).comment)).join('')}`:'<p class="box">현재 관측값과 일치하는 검토 의견이 없습니다. 오른쪽의 판정과 점검 항목은 로컬 규칙으로 계산합니다.</p>'}
 <h3>새 검토 요청 방법</h3>
 <p>① JSON을 저장한 뒤 프로젝트 폴더의 <b>Risk-Review.cmd</b>에 파일을 끌어 놓으세요.</p>
 <p>② 노드 번호와 수치, 등급, 연결 관계를 확인하세요. YES를 입력하면 Codex CLI가 모델에 검토를 요청하며 계정 사용량이 발생할 수 있습니다.</p>
 <p>③ 완료 후 데이터 선택에서 저장한 보고서를 다시 여세요. 같은 입력의 최신 의견만 표시하며, 의견은 판정과 점수를 변경하지 않습니다.</p>
 <div class="field-actions">${downloadBtn}<button class="outline" data-act="import">${icon('file-up')}보고서 열기</button></div>`,'terminal')
}
function help(){
 show('사용 안내 및 판정 기준',`<h3>중앙 회전 네트워크</h3>
 <p>아이콘이나 이름에 마우스를 올려 최근 추이를 보고, 한 번 누르거나 숫자 키 1~7로 선택하세요. 드래그하면 구체가 회전합니다. 화살표는 영향이 전달될 수 있는 방향입니다.</p>
 <p>네트워크 아래의 <b>노드 상세</b>를 열면 각 서비스가 측정하는 지표, 최근 표본과 점검 순서를 볼 수 있습니다. 상세 창 위의 아이콘으로 노드를 전환하거나 그래프에서 표본을 선택해 비교하세요.</p>
 <h3>가상 실험</h3>
 <p>노드를 두 번 누르거나 가상 실험 버튼을 누르세요. 슬라이더를 놓거나 상황 버튼을 누르면 한 단계 진행합니다. 다른 노드는 기존 값을 유지합니다. 최근 30단계를 되돌리거나 다시 실행할 수 있습니다. 실험 종료 시 원래 화면으로 돌아갑니다.</p>
 <h3>에이전트에게 질문</h3>
 <p>노드 번호나 이름과 함께 등급, 추이, 대응 방법을 물어보세요. 현재 화면의 수치로 기기 안에서 답하며 질문을 전송하지 않습니다. 대화는 최근 20개 질문까지 이 탭에서만 유지됩니다.</p>
 <h3>위험 관리 에이전트</h3>
 <p>로컬 규칙으로 각 노드의 최근 값을 평가합니다. 위험 → 미확인 → 주의 → 정상 순으로 점검하며, 같은 등급이면 점수와 영향 범위가 큰 노드를 먼저 보여 줍니다.</p>
 <div class="box">${badge('normal')} 주의 기준 미만 · 0~39점<br>${badge('warning')} 주의 이상, 위험 미만 · 40~74점<br>${badge('critical')} 위험 기준 이상 · 75~100점<br>${badge('unknown')} 측정값 없음 · 판정 보류</div>
 <p>점수는 구간 안에서 값에 비례하며 위험 기준의 2배부터 100점입니다. 사고 확률이나 피해 규모를 예측하지 않습니다.</p>
 <h3>데이터와 재생</h3>
 <p>첫 화면은 1분 간격의 가상 예시입니다. 재생 버튼을 누르거나 하단 그래프에서 시점을 선택하세요. 곡선은 시점별 최고 위험 점수를 나타내며 선택 시점 이후의 구간은 흐리게 표시됩니다.</p>
 <p>창고 모드는 로컬 시뮬레이터만 조회합니다. 이 창을 열면 갱신을 잠시 멈춥니다. 직접 입력하거나 보고서를 연 경우에는 화면이 고정됩니다. 모든 모드에서 제어 명령을 보내지 않습니다.</p>
 <div class="field-actions"><button class="primary" data-act="sources">${icon('database')}데이터 선택</button></div>`,'circle-question-mark')
}
function expand(){
 const big=$('.network').classList.toggle('big')
 control($('[data-act="expand"]'),big?'네트워크 축소':'네트워크 확대',big?'minimize-2':'maximize-2')
 document.querySelectorAll('header,aside,.timeline').forEach(el=>el.inert=big)
}
function play(){
 clearTimeout(pickerTimer);clearTimeout(timer);++request
 playing=!playing
 if(playing&&step===30)load({mode:'demo',step:1},false)
 else{transport();schedule()}
}
const actions={
 sources,help,report,edit,paths,inspectNode,events,download,expand,play,review:opinions,
 experiment:()=>trial?endTrial():beginTrial(selected),ledger,undo:()=>jump(-1),redo:()=>jump(1),
 ask:()=>setChat(true),details:()=>setChat(false),clearChat:resetChat,endTrial,
 motion:()=>rememberMotion(!paused),reset:()=>orb.reset(),close:()=>panel.close(),
 focus:()=>show('점검 우선순위',data.ranking.map((id,i)=>entry(item(id),(i+1)+'순위',item(id).evidence)).join(''),'list-checks'),
 demo:()=>switchTo({mode:'demo',step:30}),
 warehouse:()=>switchTo({mode:'warehouse'}),
 restore:()=>switchTo({mode:'custom',data:saved()?.data}),
 import:()=>$('#importFile').click()
}
document.addEventListener('click',e=>{
 const btn=e.target.closest('button')
 if(!btn)return
 if(btn.dataset.preset)return preset(btn.dataset.preset)
 if(btn.dataset.prompt)return ask(btn.dataset.prompt)
 if(btn.dataset.jump)return jump(+btn.dataset.jump-trial.cursor,true)
 if(btn.dataset.try)return beginTrial(+btn.dataset.try)
 if(btn.dataset.inspect){
  choose(+btn.dataset.inspect)
  inspectNode()
  body.querySelector('[data-inspect][aria-pressed="true"]').focus({preventScroll:true})
  return
 }
 if(btn.dataset.id){
  if(panel.open)panel.close()
  choose(+btn.dataset.id)
 }else if(btn.dataset.act&&(data||['help','close','sources','demo'].includes(btn.dataset.act))){
  actions[btn.dataset.act]?.()
 }
})
document.addEventListener('keydown',e=>{
 if(panel.open||e.isComposing)return
 if(e.key==='Escape'&&$('.network.big'))return expand()
 if(e.target.matches('input,textarea,select,[contenteditable]')||e.altKey||e.ctrlKey||e.metaKey)return
 if(/^[1-7]$/.test(e.key))choose(+e.key)
})
document.addEventListener('visibilitychange',()=>{
 orb.pause(document.hidden||paused||panel.open)
 schedule()
})


const lab=$('#lab'),slider=$('#level'),experiment=$('#experiment')
const presetNames={critical:'장애 발생',warning:'주의',normal:'정상 복구',unknown:'수신 중단'}
const labelNode=n=>esc(escLabel(n))
const point=n=>n.score==null?'미확인':n.score+'점'
const config=n=>limits(n,trial.origin.report.source==='warehouse')
function reveal(node){
 const box=node.getBoundingClientRect()
 if(box.bottom>innerHeight||box.top<0)node.scrollIntoView({block:'nearest',behavior:motionQuery.matches?'instant':'smooth'})
}
function beginTrial(id){
 if(!data||changing)return
 if(panel.open)panel.close()
 if(!trial){
  ++request;clearTimeout(timer);clearTimeout(pickerTimer);playing=false
  trial=startTrial(data,mode,review,id)
  mode='simulation';data=trial.states[0].report;review=null
  lab.hidden=false
  $('.network').classList.add('testing')
  experiment.setAttribute('aria-expanded','true')
  experiment.innerHTML=icon('x',15)+'실험 종료'
  $('#source').title='실험 기록 및 실험 종료'
  $('.edit').innerHTML=icon('list-checks')+'실험 기록 및 비교'
  $('.review').dataset.act='ledger'
 }
 selected=id;render()
 reveal(lab)
}
function endTrial(){
 if(!trial)return
 ++request;changing=false
 if(panel.open)panel.close()
 const original=trial.origin
 trial=null;mode=original.mode;data=original.report;review=original.review;selected=original.id
 lab.hidden=true
 $('.network').classList.remove('testing')
 experiment.setAttribute('aria-expanded','false')
 experiment.innerHTML=icon('flask-conical',16)+'가상 실험'
 $('#source').removeAttribute('title')
 $('.edit').innerHTML=icon('sliders-horizontal')+'노드 및 기준 편집'
 $('.review').dataset.act='review'
 resetChat()
 render()
 if(mode==='warehouse'){
  $('#sourceNote').textContent='실험 종료 · 창고 상태 갱신 중'
  if(!panel.open)load({mode},false)
 }else schedule()
 notice('실험 종료 · 원래 데이터로 돌아왔습니다.')
}
function preview(v){
 const n=item(selected),level=previewLevel(n,v)
 const out=$('#preview')
 out.textContent=v===null?'미수신':value(v)+n.unit+' · '+status[level]
 out.className='ink '+level
 slider.setAttribute('aria-valuetext',out.textContent)
}
function renderLab(){
 if(!trial)return
 const node=item(selected),base=trial.origin.report.nodes[selected-1]
 const {max,step:increment,presets}=config(node)
 $('#labName').textContent=escLabel(node)+' · '+node.metric
 $('#reviewLabel').textContent='실험 전후 비교'
 $('#logLabel').textContent='기록 '+trial.states[trial.cursor].step
 $('[data-act="undo"]').disabled=changing||!trial.cursor
 $('[data-act="redo"]').disabled=changing||trial.cursor===trial.states.length-1
 slider.max=max;slider.step=increment;slider.value=node.value??0
 slider.style.setProperty('--warn',100*node.warn/max+'%')
 slider.style.setProperty('--danger',100*node.critical/max+'%')
 slider.disabled=changing
 for(const button of document.querySelectorAll('[data-preset]')){
  const level=button.dataset.preset,v=presets[level]
  button.title=v==null?'가상 표본 수신 중단':'가상 측정값 '+value(v)+node.unit
  button.disabled=changing
 }
 preview(node.value)
 $('#labResult').innerHTML=changing?'가상 표본을 분석하는 중입니다.':
  `실험 전 ${reading(base)} · ${point(base)} ${icon('arrow-right',13)} <b class="ink ${node.severity}">${point(node)}</b><span>전체 위험 ${trial.origin.report.counts.critical} → ${data.counts.critical}개</span>`
}
slider.addEventListener('input',()=>preview(slider.valueAsNumber))
slider.addEventListener('change',()=>simulate(slider.valueAsNumber,'직접 조절'))
function preset(level){
 if(trial)simulate(config(item(selected)).presets[level],presetNames[level])
}
async function simulate(v,label){
 if(!trial||changing)return
 const token=++request, target=selected, focus=document.activeElement
 changing=true
 renderLab()
 try{
  const result=await call({mode:'simulation',data,node:target,value:v})
  if(token!==request||!trial)return
  advance(trial,result.report,target,label)
  data=result.report
  changing=false
  render()
  if(focus===slider&&document.activeElement===document.body)slider.focus({preventScroll:true})
  if(chatting)ask('실험 전과 비교해줘',target,false)
 }catch(e){
  if(token===request)notice('실험을 적용하지 못했습니다. '+e.message)
 }finally{
  if(token===request&&changing){changing=false;renderLab()}
 }
}
function jump(offset,fromLog=false){
 if(!trial||changing)return
 const before=trial.states[trial.cursor]
 const state=move(trial,trial.cursor+offset)
 if(!state)return
 if(panel.open)panel.close()
 selected=!fromLog&&offset<0?before.id:state.id
 data=state.report
 render()
 if(chatting)ask('실험 전과 비교해줘',selected,false)
}
function comparisonTable(){
 const changed=data.nodes.filter(n=>trial.origin.report.nodes[n.id-1].value!==n.value)
 const b=trial.origin.report.counts
 return `<h3>실험 전후 비교</h3>
 <p>위험 ${b.critical} → ${data.counts.critical}개　·　주의 ${b.warning} → ${data.counts.warning}개　·　미확인 ${b.unknown} → ${data.counts.unknown}개</p>`+
 (changed.length?changed.map(n=>{
  const orig=trial.origin.report.nodes[n.id-1]
  return entry(n,'변경',`${value(orig.value)}${orig.value===null?'':n.unit} → ${value(n.value)}${n.value===null?'':n.unit}　·　${point(orig)} → ${point(n)}`)
 }).join(''):'<p>현재 측정값은 모두 실험 시작 시점과 같습니다.</p>')
}
function ledger(){
 if(!trial||changing)return
 const {states,cursor}=trial
 const rows=states.map((s,i)=>{
  const n=s.report.nodes[s.id-1]
  return `<button class="entry ${n.severity}" data-jump="${i}" ${i===cursor?'aria-current="step"':''}>
  <span class="micro">${s.step}단계</span><div><b>${s.label} · ${labelNode(n)}</b><p>${reading(n)} · ${point(n)}</p></div>
  <span class="ink">${i===cursor?'현재':i<cursor?'돌아가기':'다시 적용'}</span></button>`
 }).reverse().join('')
 show('가상 실험 기록',`<p class="box">실험 중에는 원본 갱신이 멈춥니다. 종료하면 실험 기록이 사라집니다. JSON으로 저장하면 최초 상태와 현재까지 적용한 최근 30단계를 함께 보관합니다.</p>
 ${comparisonTable()}
 <div class="field-actions">${downloadBtn}<button class="outline" data-act="endTrial">실험 종료</button></div>
 <h3>단계별 기록</h3><p>기록을 눌러 해당 시점으로 이동하세요. 이전 단계에서 새 값을 적용하면 그 이후 기록은 교체됩니다.</p>${rows}`,'list-checks')
}

const thread=$('#thread'), question=$('#question')
const prompts=[
 ['점검 순서','지금 어디부터 점검할까?'],['판정 근거','이 노드의 등급 근거는?'],
 ['영향 범위','영향을 받는 노드는?'],['대응 방법','어떻게 대응할까?'],
 ['최근 추이','최근 추이는?'],['지표 설명','이 노드의 역할과 주요 지표를 설명해줘'],['전후 비교','실험 전과 비교해줘']
]
function chatContext(){
 $('#topic').textContent=escLabel(item(selected))+' · '+status[item(selected).severity]
 $('#quick').innerHTML=prompts.slice(0,trial?prompts.length:-1).map(([label,q])=>
  `<button data-prompt="${q}">${label}</button>`).join('')
 if(!thread.children.length)greeting()
}
function greeting(){
 thread.innerHTML=`<div class="welcome">${icon('bot',24)}<b>무엇을 확인할까요?</b><p>노드 이름이나 번호를 넣어 질문하거나 아래 주제를 고르세요. 현재 값으로 이 기기에서 답합니다.</p></div>`
}
function resetChat(){
 question.value=''
 thread.replaceChildren()
 if(chatting)greeting()
}
function setChat(open){
 chatting=open
 $('.agent').classList.toggle('asking',open)
 $('#detail').hidden=open
 $('.agentActions').hidden=open
 $('#dialogue').hidden=!open
 $('[data-act="ask"]').setAttribute('aria-expanded',open)
 if(open){
  chatContext()
  thread.scrollTop=thread.scrollHeight
  reveal($('#dialogue'))
  question.focus({preventScroll:true})
 }else{
  $('#detail').scrollTop=0
  $('[data-act="ask"]').focus({preventScroll:true})
 }
}
function ask(raw,id=selected,byUser=true){
 const q=raw.trim()
 if(!q||!chatting||!data)return
 const reply=answer(data,id,q,trial?.origin.report)
 if(byUser&&reply.focus!==selected)choose(reply.focus)
 const stamp=trial?'실험 '+trial.states[trial.cursor].step+'단계':mode==='demo'?'예시 '+step+'/30':$('#sourceLabel').textContent+' · '+new Date(data.createdAt).toLocaleTimeString('ko-KR')
 const related=reply.ids.map(r=>`<button class="nodeJump" data-id="${r}">${labelNode(item(r))} ${icon('arrow-up-right',12)}</button>`).join('')
 const turn=document.createElement('div')
 turn.className='turn'
 turn.innerHTML=`${byUser?`<div class="mine">${esc(q)}</div>`:''}
 <div class="context">${icon('bot',15)} ${esc(stamp)} · ${labelNode(item(reply.focus))}</div>
 <div class="answer">${esc(reply.text)}</div>
 <div class="related">${reply.intent==='profile'?`<button class="nodeJump" data-inspect="${reply.focus}">${icon('activity',13)}${pad(reply.focus)}번 상세</button>`:''}${related}${!['blocked','invalid','help'].includes(reply.intent)?`<button class="nodeJump" data-try="${reply.focus}">${icon('flask-conical',13)}${pad(reply.focus)}번 ${trial?'값 조절':'가상 실험'}</button>`:''}</div>`
 thread.querySelector('.welcome')?.remove()
 thread.append(turn)
 while(thread.children.length>20)thread.firstElementChild.remove()
 thread.scrollTop=thread.scrollHeight
}
$('#askForm').onsubmit=e=>{
 e.preventDefault()
 ask(question.value)
 question.value=''
 question.focus({preventScroll:true})
}
load({mode:'demo',step:30})

