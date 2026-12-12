import icons from './vendor/icons.js'
import {createOrb} from './orb.js'

const $ = s => document.querySelector(s)
const fmt = (n,k=2) => n.toLocaleString('en-US',{minimumFractionDigits:k,maximumFractionDigits:k})
const signed = (n,k=2) => (n>0?'+':'')+fmt(n,k)
const pct = n => signed(n)+'%'
const cls = n => n<0?'down':n>0?'up':'muted'
const price = n => fmt(n,n<1?5:n<10?4:2)
const num = i => String(i).padStart(2,'0')
const date = (s,long=false) => new Date(s*1000).toISOString().slice(0,long?16:10).replace('T',' ')
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon = (name,size=16) => `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${icons[name].map(([tag,attrs])=>`<${tag} ${Object.entries(attrs).map(([k,v])=>`${k}="${v}"`).join(' ')}/>`).join('')}</svg>`
document.querySelectorAll('[data-icon]').forEach(n=>n.outerHTML=icon(n.dataset.icon,17))
const modules = [
 ['Trend CTA','trending-up','단기·장기 이동평균과 직전 고점 돌파를 확인합니다.'],
 ['Funding Carry','layers','무기한 선물의 펀딩비율과 정산 이력을 확인합니다.'],
 ['Unlock Fade','lock-keyhole-open','잠금 해제일 전후의 시세 변화를 비교합니다.'],
 ['Risk Gate','shield-check','최대 노출, 손절, 손실 한도와 거래 빈도를 확인합니다.'],
 ['Vol Shield','activity','최근 변동폭과 고변동 구간의 성과를 비교합니다.'],
 ['Flush Rebound','chart-spline','급락 뒤 24시간 동안 가격이 회복됐는지 확인합니다.'],
 ['Alpha #07','flask-conical','전략 후보별 수익률과 낙폭을 비교합니다.']
]
const coinStyle={BTC:['₿','#f79b27'],ETH:['♦','#6486ee'],SOL:['≋','#724edc'],BNB:['◇','#e3ae21'],XRP:['X','#536c88'],DOGE:['Ð','#b99746']}
const reasons={signal:'청산 신호',stop:'손절',max_loss:'손실 한도',end:'기간 종료'}
const names={capital:'초기 자금 (USDT)',positionPct:'최대 투입 비율 (%)',feeBps:'편도 수수료 (bp)',slipBps:'편도 슬리피지 (bp)',stopPct:'포지션 손절 (%)',maxLossPct:'누적 손실 한도 (%)'}
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
let tape,r,tab='quotes',node=1,orb,paused=reduceMotion.matches,busy=false,counter=0
const dialog=$('#panel'), content=$('#content')
const chosen=()=>r.candidates[r.selected]
const passed=()=>r.checks.every(c=>c.passed)
const status=()=>!r.qualified?'후보 탈락 · 기준 전략 진단':passed()?'검증 조건 충족':'최종 평가 보류'
const label=(s)=>s.slice(0,-4)+' / USDT'
const testTime=i=>r.times[2]+i*14400
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length
const pctChange=(a,b)=>100*(b/a-1)

async function api(route, body){
 const resp=await fetch('/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 const data=await resp.json()
 if(!resp.ok)throw new Error(data.error||'서버 응답을 확인하세요.')
 return data
}
function message(text){
 $('#loading').hidden=!text
 $('#loading').textContent=text
}
async function run(symbol,config,reviewTime){
 if(busy)return
 busy=true
 let timer=setTimeout(()=>message('전략 후보를 검증하는 중…'),180)
 try{
   const result=await api('research',{symbol,config,reviewTime})
   r=result
   render()
   message('')
 }catch(e){message('계산 오류 · '+e.message); console.error(e)}
 finally{busy=false;clearTimeout(timer)}
}
let chartCount=0
function line(values,color='#45b6ff',large=false){
 const w=large?600:100,h=large?180:42,p=large?8:3
 const lo=Math.min(...values),hi=Math.max(...values),id='fill'+(++chartCount)
 const step=Math.max(1,Math.floor(values.length/(large?650:80)))
 const points=[]
 for(let i=0;i<values.length;i++){
   if(i%step && i!==values.length-1)continue
   const y=hi===lo?h/2:h-p-(values[i]-lo)/(hi-lo)*(h-2*p)
   points.push(`${(w*i/(values.length-1||1)).toFixed(2)},${y.toFixed(2)}`)
 }
 return `<svg aria-hidden="true" class="plot" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
 <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".3"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
 ${large?[.1,.3,.5,.7,.9].map(a=>`<path d="M0 ${h*a}h${w}" stroke="#20354c" stroke-dasharray="3 4"/>`).join(''):''}
 <polygon points="0,${h} ${points.join(' ')} ${w},${h}" fill="url(#${id})"/>
 <polyline points="${points.join(' ')}" fill="none" stroke="${color}" vector-effect="non-scaling-stroke" stroke-width="${large?1.7:1.3}" stroke-linejoin="round"/></svg>`
}
function candles(rows,large=false){
 const lo=Math.min(...rows.map(b=>b[3])),hi=Math.max(...rows.map(b=>b[2])),H=large?200:48
 const y=v=>3+(hi-v)/(hi-lo||1)*(H-6)
 return `<svg aria-hidden="true" viewBox="0 0 ${rows.length*5} ${H}" class="plot" preserveAspectRatio="none">
 ${rows.map(([,o,h,l,c],i)=>`<g fill="var(--${o>c?'red':'green'})"><rect x="${i*5+2}" y="${y(h)}" width="1" height="${Math.max(1,y(l)-y(h))}"/><rect x="${i*5+1}" y="${Math.min(y(c),y(o))}" width="3" height="${Math.max(1,Math.abs(y(o)-y(c)))}"/></g>`).join('')}</svg>`
}
function render(){
 const t=r.test, pnl=t.pnl, capital=r.config.capital
 $('#pair').textContent=label(r.symbol)
 $('.agent-link').classList.toggle('reviewing',!!r.reviewTime)
 $('.agent-link span').textContent=r.reviewTime?'제안 적용 중':'Codex 검토'
 $('#graphInfo').textContent=r.reviewTime?'CODEX · 08':'07 NODES'
 $('#logs').classList.toggle('extended',!!r.reviewTime)
 const changes=r.equity.map((v,i)=>v-(r.equity[i-1]??capital))
 let peak=capital
 const dd=r.equity.map(v=>{peak=Math.max(peak,v);return v/peak-1})
 const kpis=[
  ['분석한 봉',fmt(r.bars,0),'',line(r.close.slice(-280))],
  ['체결 거래',t.trades+'회','',line(changes.map(Math.abs),'#81a3ff')],
  [r.qualified?'순손익 · USDT':'진단 손익 · USDT',signed(pnl),cls(pnl),line(r.equity,pnl>=0?'#40d6ac':'#ff738b')],
  ['최대 낙폭',pct(-t.drawdownPct),'down',line(dd,'#ff738b')]
 ]
 $('#kpis').innerHTML=kpis.map(([name,value,tone,svg])=>`<div class="kpi"><small>${name}</small><b class="${tone}">${value}</b>${svg}</div>`).join('')
 $('#modules').innerHTML=modules.map(([name,svg],i)=>`<button data-node="${i+1}" class="module" aria-pressed="${node===i+1}"><div><span class="micro">${num(i+1)}</span>${icon(svg,17)}</div><b>${name}</b></button>`).join('')
 showMarket()
 $('#logs').innerHTML=r.candidates.map((c,i)=>`<button class="log" data-candidate="${i}" title="${c.reason}"><span class="num">${num(i+1)}</span><b>${c.name}</b><span class="rule">${i?c.rule:'baseline'}</span><span class="rate num ${cls(c.validation.returnPct)}">${pct(c.validation.returnPct)}</span>
 <span class="tag ${c.accepted?(i===r.selected?'keep':'pick'):''}">${c.accepted?(i===r.selected?'선택':'유지'):(i?'복원':'탈락')}</span></button>`).join('')
 $('#verdict').innerHTML=`<span class="tag ${passed()?'keep':'warning'}">${status()}</span><span>최종 수익률 <b class="num ${cls(t.returnPct)}">${pct(t.returnPct)}</b></span>`
 const funding=r.funding.at(-1)[1]*100
 $('#hud').innerHTML=[
  [1,'TREND CTA','돌파 기준',r.params.breakout+'봉'],
  [2,'FUNDING','최근 정산',signed(funding,4)+'%'],
  [5,'VOL SHIELD','허용 변동폭',r.params.volPct+'%'],
  [4,'RISK GATE',t.halted?'진입 중단':'손실 한도',r.config.maxLossPct+'%']
 ].map(([id,title,name,value])=>`<button class="corner ${id===4&&t.halted?'alert':''}" data-node="${id}"><b><span>${num(id)}</span>${title}</b><small>${name}<strong>${value}</strong></small></button>`).join('')
 $('#source').textContent=`${date(r.times[0])} – ${date(r.times[3])} UTC`
 $('#audit').innerHTML=r.audit?.passed?`${icon('circle-check',15)} Freqtrade · VectorBT <span>교차 검증 완료</span>`:`${icon('clock-3',15)} <span>현 설정 교차 검증 없음</span>`
 select(node)
}
function showMarket(){
 document.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.tab===tab))
 const q=tape.quotes.find(x=>x.symbol===r.symbol)
 let html
 if(tab==='quotes'){
  html=`<div class="quote labels"><span>거래쌍</span><span>최근 7일</span><span>종가 (USDT)</span><span>24H</span></div>`+tape.quotes.map(x=>{
    const sym=x.symbol.slice(0,-4),[c,bg]=coinStyle[sym]
    return `<button class="quote" data-symbol="${x.symbol}" aria-pressed="${x.symbol===r.symbol}"><span class="cell"><span class="coin" style="background:${bg}">${c}</span><b>${sym}</b></span>${candles(x.candles.filter((_,i)=>i%2===0).map((b,i)=>{const d=x.candles[i*2+1];return [b[0],b[1],Math.max(b[2],d[2]),Math.min(b[3],d[3]),d[4]]}))}<span class="num">${price(x.last)}</span><span class="num change ${cls(x.dayPct)}">${pct(x.dayPct)}</span></button>`
  }).join('')
 }else if(tab==='chart'){
  const b=q.candles
  html=`<div class="chart-label"><b>${label(q.symbol)} · 4H</b><span id="cursor">${price(q.last)} USDT</span></div><div class="chart" id="candles">${candles(b,true)}</div>
  <div class="chart-label last"><span>${date(b[0][0])}</span><span>저가 ${price(Math.min(...b.map(x=>x[3])))} · 고가 ${price(Math.max(...b.map(x=>x[2])))}</span><span>${date(q.t)}</span></div>`
 }else{
  const max=Math.max(.01,...r.candidates.map(c=>Math.abs(c.validation.returnPct)))
  html=`<div class="chart-label"><b>검증 구간 · 비용 차감 수익률</b><span>후보 ${r.candidates.length}개</span></div>`+r.candidates.map((c,i)=>{
   const a=c.validation.returnPct,w=50*Math.abs(a)/max
   return `<button class="compare" data-candidate="${i}"><span>${c.name}</span><span><i class="${cls(a)}" style="width:${w}%;left:${a<0?50-w:50}%"></i></span><span class="num ${cls(a)}">${pct(a)}</span></button>`
  }).join('')
 }
 $('#market').innerHTML=html
 if(tab==='chart'){
  $('#candles').onpointermove=e=>{
   const box=e.currentTarget.getBoundingClientRect()
   const [t,o,h,l,c]=q.candles[Math.max(0,Math.min(83,Math.floor((e.clientX-box.left)/box.width*84)))]
   $('#cursor').textContent=date(t,true)+' · '+price(c)
   $('#candles').title=`시가 ${price(o)}  고가 ${price(h)}  저가 ${price(l)}  종가 ${price(c)}`
  }
 }
}
function select(id,details=false){
 node=id
 orb?.select(id)
 document.querySelectorAll('.module').forEach(x=>x.setAttribute('aria-pressed',+x.dataset.node===id))
 const [title,,description]=modules[id-1]
 $('#selection').innerHTML=`<button data-node="${id}"><b>${num(id)}　${title}</b><span class="explain">${description}</span>${icon('chevron-right')}</button>`
 if(details) showModule(id)
}

function panel(title,html,svg='activity'){
 stopReplay()
 counter++
 $('#dialogTitle').innerHTML=icon(svg,19)+esc(title)
 content.innerHTML=html
 if(!dialog.open)dialog.showModal()
 content.scrollTop=0
 orb.pause(true)
}
const stats = pairs=>`<div class="summary">${pairs.map(([key,v,tone])=>`<div><span>${key}</span><b class="${tone||''}">${v}</b></div>`).join('')}</div>`
const table=(heads,rows,active=-1)=>`<div class="table-wrap"><table><thead><tr>${heads.map(s=>`<th>${s}</th>`).join('')}</tr></thead><tbody>${rows.map((row,i)=>`<tr class="${active===i?'chosen':''}">${row.map(s=>`<td>${s}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
const graph=(series,start,end,caption)=>`<div class="chart-label"><b>${caption}</b><span>${fmt(Math.min(...series))} ~ ${fmt(Math.max(...series))}</span></div>
 <div class="chart">${line(series,'#45b6ff',true)}</div><div class="chart-label last"><span>${date(start)}</span><span>${date(end)}</span></div>`
const rate=n=>`<span class="${cls(n)}">${pct(n)}</span>`
const rules=()=>`<div class="box"><p>종가에서 단기 평균이 장기 평균보다 높고, 가격이 단기 평균과 직전 고점을 모두 넘으면 다음 봉 시가에 진입합니다. 평균선이 역전되거나 종가가 청산 기준선 아래로 내려가면 다음 시가에 매도합니다.</p>
 <p>손절과 누적 손실 제한은 봉 내부 저가도 확인합니다. 하락 갭이 있으면 손실이 기준을 초과할 수 있습니다.</p></div>`
const metrics=(t)=>stats([['순수익률',pct(t.returnPct),cls(t.returnPct)],['최대 낙폭',pct(-t.drawdownPct),'down'],['거래 수',t.trades+'회']])
const checks=()=>r.checks.map(c=>`<div class="check"><span class="${c.passed?'up':'down'}">${icon(c.passed?'circle-check':'circle-x')}</span><div><b>${c.name} · ${c.passed?'통과':'미충족'}</b><p>${c.detail}</p></div></div>`).join('')
function comparison(){
 return table(['후보','학습 수익률','검증 수익률','검증 낙폭','검증 거래','판정'],r.candidates.map((c,i)=>[
  `<button class="link" data-candidate="${i}">${num(i+1)} ${c.name}</button>`,rate(c.train.returnPct),rate(c.validation.returnPct),
  pct(-c.validation.drawdownPct),c.validation.trades,c.accepted?(i===r.selected?'선택':'유지'):(i?'복원':'탈락')
 ]),r.qualified?r.selected:-1)
}
function tradesList(trades){
 return trades.length?table(['진입 봉 · UTC','청산 봉 · UTC','진입가','청산가','순손익','청산 사유'],trades.slice().reverse().map(t=>[
   date(t.entryTime,true).slice(5),date(t.exitTime,true).slice(5),price(t.entry),price(t.exit),
   `<span class="${cls(t.pnl)}">${signed(t.pnl)}</span>`,reasons[t.reason]
 ])):'<p>완료된 거래가 없습니다.</p>'
}
function report(){
 const t=r.test,c=r.config,a=r.audit
 panel(label(r.symbol)+' · 백테스트 결과',`
  <div class="row"><span class="tag ${passed()?'keep':'warning'}">${status()}</span><span class="micro muted">HOLDOUT · 20%</span></div>
  <h3>${chosen().name} · ${date(r.times[2])} ~ ${date(r.times[3])} UTC</h3>
  ${!r.qualified?'<p class="down">선별 기준을 통과한 후보가 없어 기준 전략의 진단 결과만 표시합니다.</p>':''}
  ${metrics(t)}
  ${stats([['손익 (USDT)',signed(t.pnl),cls(t.pnl)],['체결 수수료 (USDT)',fmt(t.fees)],['승률',fmt(t.winPct,1)+'%']])}
  ${graph(r.equity,r.times[2],r.times[3],'평가 자산 · USDT')}
  <p>초기 자금 ${fmt(c.capital)} USDT · 투입 한도 ${c.positionPct}% · 손절 ${c.stopPct}% · 손실 제한 ${c.maxLossPct}% · 편도 수수료 ${c.feeBps}bp · 슬리피지 ${c.slipBps}bp</p>
  <h3>검증 항목</h3>${checks()}
  <h3>외부 라이브러리 대조</h3>
  <p>${a?`${a.passed?'일치':'불일치'} · Freqtrade ${esc(a.freqtrade)}의 ${fmt(a.candles,0)}개 봉에서 진입 ${a.entryDiff}개, 청산 ${a.exitDiff}개 차이. VectorBT ${esc(a.vectorbt)}로 체결 ${a.fills}건을 재계산한 손익은 ${signed(a.pnl)} USDT, 수수료는 ${fmt(a.fees)} USDT입니다.`:'현재 설정에 일치하는 교차 검증 기록이 없습니다. 기본값으로 복귀하면 저장된 기록을 볼 수 있습니다.'}</p>
  <h3>전략 비교</h3><p>학습은 ${date(r.times[0])}부터 60%, 검증은 ${date(r.times[1])}부터 20%입니다. 매번 한 규칙만 바꾸고 검증 수익률과 수익률에서 낙폭을 뺀 점수가 모두 개선될 때 유지합니다.</p>
  ${comparison()}
  <h3>학습 구간의 30일 사례</h3>
  ${table(['상황','시작일','시장','전략','거래 수'],r.regimes.map(g=>[g.name,date(g.fromTime),rate(g.marketPct),rate(g.metrics.returnPct),g.metrics.trades]))}
  <h3>최종 구간 체결 내역 · USDT</h3>${tradesList(r.trades)}
  <h3>해석 시 주의점</h3>
  <p>마지막 20%는 자동 후보 선택에 쓰지 않습니다. 설정을 바꿔 같은 구간을 반복해 확인하면 탐색 결과로 봐야 합니다. 과거 성과는 미래 수익을 보장하지 않습니다. 백테스트 종료 시 보유분은 마지막 종가에 비용을 적용해 청산합니다.</p>
  <div class="actions"><button class="btn" data-act="json">${icon('download')}결과 JSON</button><button class="btn" data-act="csv">${icon('file-down')}체결 CSV</button><button class="btn primary" data-act="replay">${icon('play')}모의 거래 재생</button></div>
 `,'scroll-text')
}
function candidate(i){
 const c=r.candidates[i],p=c.params
 panel(num(i+1)+' · '+c.name,`<h3>${c.rule}</h3><p>${c.accepted?'유지':'탈락'} · ${c.reason}</p>
 <h3>학습 구간</h3>${metrics(c.train)}<h3>검증 구간</h3>${metrics(c.validation)}
 <p>단기 ${p.fast}봉 · 장기 ${p.slow}봉 · 돌파 ${p.breakout}봉 · 변동폭 ${p.volPct}% 이내 · 청산 ${p.exit}봉</p>
 ${rules()}<div class="actions"><button class="btn" data-node="7">전체 후보 비교</button><button class="btn primary" data-act="report">최종 평가 보기</button></div>`,'flask-conical')
}
function showModule(id){
 const p=r.params,c=r.config,q=r.close,[title,svg]=modules[id-1]
 let body=''
 if(id===1){
  body=`<h3>${r.qualified?'선택 전략':'진단용 기준 전략'} · ${chosen().name}</h3>${rules()}
   ${stats([['단기 이동평균',p.fast+'봉'],['장기 이동평균',p.slow+'봉'],['청산 기준선',p.exit+'봉']])}
   <p>고점 탐색 기간 ${p.breakout}봉 · 14봉 평균 변동폭 ${p.volPct}% 이하 · 거래량이 없는 봉에서는 진입하지 않습니다.</p>
   ${graph(q.slice(-180),r.times[3]-179*14400,r.times[3],'최근 30일 종가 · USDT')}`
 }else if(id===2){
  const f=r.funding, rates=f.map(x=>x[1]*100), recent=rates.slice(-90)
  body=`<p>Binance USDⓈ-M 무기한 선물 · 2025년 공개 기록 ${fmt(f.length,0)}건 · 8시간 간격</p>
   ${stats([['최종 정산 비율',signed(rates.at(-1),4)+'%'],['30일 평균',signed(mean(recent),4)+'%'],['양수 비중',fmt(100*rates.filter(x=>x>0).length/f.length,1)+'%']])}
   ${graph(rates.map(x=>x*100),f[0][0],f.at(-1)[0],'펀딩비율 · bp')}
   <p>현물과 선물의 가격차, 증거금, 체결 비용을 포함하지 않은 비교 지표입니다. 현물 손익에는 반영하지 않습니다.</p>
   ${table(['정산 시각 · UTC','펀딩비율'],f.slice(-6).reverse().map(([t,v])=>[date(t,true),signed(v*100,5)+'%']))}`
 }else if(id===3){
   body=`<p>외부에서 확인한 토큰 잠금 해제일을 입력하면 그날 00시 UTC 직전 종가를 기준으로 7일 전후 움직임을 계산합니다. 공식 일정과 인과관계는 확인하지 않습니다.</p>
   <div class="fields"><label>이벤트 날짜 · UTC<input id="eventDay" type="date" min="2022-01-09" max="2025-12-25"></label></div>
   <div id="eventResult" class="box">분석 가능한 기간은 2022년 1월 9일 ~ 2025년 12월 25일입니다.</div>`
 }else if(id===4){
  body=`${stats([['최대 투입금 비율',c.positionPct+'%'],['개별 손절',c.stopPct+'%'],['누적 손실 제한',c.maxLossPct+'%']])}
    <p>현물 매수 포지션 1개 · 100봉 내 최대 6회 진입 · 초기 자금 대비 손실 한도 발동 시 해당 구간의 추가 진입 중단. 갭에 따라 실제 손실은 더 클 수 있습니다.</p>
    <h3>독립 Python 검사</h3>${checks()}<button class="btn" data-act="settings">${icon('sliders-horizontal')}위험 한도 변경</button>`
 }else if(id===5){
  const g=r.regimes.find(x=>x.name==='고변동')
  const candles=tape.quotes.find(x=>x.symbol===r.symbol).candles
  const a=mean(candles.slice(-14).map(([,o,h,l,c])=>100*(h-l)/c))
  body=`<p>고가와 저가의 차이를 종가로 나눈 비율을 최근 14개 봉에 걸쳐 평균 냅니다. 설정 한도를 넘는 구간에서 신규 진입을 차단합니다.</p>
    ${stats([['마지막 14봉 변동폭',fmt(a)+'%'],['허용 한도',p.volPct+'%'],['최근 필터',a<=p.volPct?'범위 내':'차단']])}
    <h3>학습 구간에서 4시간 수익률 변동성이 가장 컸던 30일</h3>
    <p>${date(g.fromTime)} ~ ${date(g.toTime)} · 시장 수익률 ${pct(g.marketPct)} · 4시간 표준편차 ${fmt(g.volatilityPct)}%</p>${metrics(g.metrics)}`
 }else if(id===6){
   const events=[]
   for(let i=6;i+6<r.split[0];i++){
     const drop=pctChange(q[i-6],q[i])
     if(drop<=-5){events.push([r.times[0]+i*14400,drop,pctChange(q[i],q[i+6])]);i+=5}
   }
   body=`<p>학습 구간에서 24시간 동안 5% 이상 하락한 뒤 24시간의 종가 변화를 비교합니다. 중복을 줄이기 위해 사건 사이를 최소 24시간 띄웁니다. 이 사후 분석은 매수 신호에 쓰지 않습니다.</p>
    ${events.length?stats([['관측 수',events.length+'건'],['상승 비율',fmt(100*events.filter(e=>e[2]>0).length/events.length,1)+'%'],['다음 24시간 평균',pct(mean(events.map(e=>e[2])))]])+
     table(['급락 봉 · UTC','직전 24시간','다음 24시간'],events.sort((a,b)=>a[1]-b[1]).slice(0,20).map(([t,d,u])=>[date(t,true),rate(d),rate(u)])):'<p>해당 사례 없음</p>'}`
 }else body=`<p>각 후보를 눌러 변경한 규칙과 채택 또는 복원 사유를 확인하세요. 최종 평가 구간은 후보를 선택한 뒤에만 사용합니다.</p>${comparison()}<h3>${status()}</h3>${metrics(r.test)}`
 panel(num(id)+' · '+title+'　/　'+label(r.symbol),body+`<div class="actions"><button class="btn primary" data-act="report">전체 보고서 ${icon('arrow-right')}</button></div>`,svg)
 if(id===3)$('#eventDay').onchange=e=>{
  const input=e.target,i=(input.valueAsNumber/1000-r.times[0])/14400-1
  $('#eventResult').innerHTML=input.value&&input.validity.valid?
  stats([['직전 7일',pct(pctChange(q[i-42],q[i]))],['다음 24시간',pct(pctChange(q[i],q[i+6]))],['다음 7일',pct(pctChange(q[i],q[i+42]))]])+graph(q.slice(i-42,i+43),r.times[0]+(i-42)*14400,r.times[0]+(i+42)*14400,'전후 종가 · USDT'):
  '분석 기간 안의 날짜를 선택하세요.'
 }
}


function settings(){
 panel('백테스트 설정',`<p>현물 매수만 모의합니다. 1bp는 0.01%입니다. 수수료와 슬리피지는 매수·매도에 각각 적용됩니다. 설정은 열린 탭에서만 유지됩니다.</p>
  ${r.reviewTime?'<p class="blue">설정을 바꾸면 기본 후보 7개를 다시 비교합니다.</p>':''}
  <form id="settings"><div class="fields">${Object.entries(names).map(([k,title])=>{
   const [min,max]=tape.bounds[k]
   return `<label>${title}<input type="number" required step="any" name="${k}" value="${r.config[k]}" min="${min}" max="${max}"></label>`
  }).join('')}</div>
  <p>무리한 거래를 피하기 위해 100봉 내 최대 6회만 진입합니다. 누적 손실 한도에 도달하면 해당 구간의 거래를 중단합니다.</p>
  <div class="actions"><button type="button" class="btn" data-act="reset">${icon('rotate-ccw')}기본값</button>
  <button type="submit" class="btn primary">${icon('refresh-cw')}적용하고 재계산</button></div></form>`,'sliders-horizontal')
 $('#settings').onsubmit=e=>{
   e.preventDefault()
   const cfg=Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,Number(v)]))
   dialog.close()
   run(r.symbol,cfg)
 }
}
async function review(){
 panel('Codex 에이전트 · '+label(r.symbol),`
   <div class="box"><p>대시보드는 Python을 사용해 로컬에서 계산합니다. 추가 검토를 원하면 프로젝트의 <b>Codex-Research.cmd</b>를 열고 종목을 선택하세요. Codex CLI가 기본 설정의 개발 통계를 세 역할에 전달합니다. 계정 사용량이 발생할 수 있습니다.</p></div>
   <div id="applyReview"></div>
   <div id="opinion"><p>저장된 검토 기록을 확인하는 중입니다.</p></div>
   <div class="actions"><button class="btn" data-act="review">${icon('refresh-cw')}검토 기록 갱신</button><button class="btn" data-act="copy">${icon('copy')}연구 명령 복사</button></div>
   <p class="preview">이 화면의 설정 변경은 별도 Codex 연구에 적용되지 않습니다. 의견은 모의 연구에만 사용하며 실주문을 전송하지 않습니다.</p>`,'terminal')
 const version=counter
 try{
   const data=await api('review/'+r.symbol)
   if(version!==counter||!dialog.open)return
   if(data?.accepted||r.reviewTime){
     $('#applyReview').innerHTML=`<div class="actions"><button class="btn primary" data-act="reviewMode" data-stamp="${r.reviewTime?'':esc(data.createdAt)}">${icon('refresh-cw')}${r.reviewTime?'기본 전략으로 복귀':'Codex 제안으로 재계산'}</button><span class="hint">종목 또는 설정을 바꾸면 기본 후보로 돌아갑니다.</span></div>`
   }
   const roles=[['researcher','전략 연구자','검증 결과를 바탕으로 규칙 하나를 제안합니다.'],['critic','독립 반론 검토자','과적합, 거래 표본과 성과의 일관성을 검토합니다.'],['risk','위험 검토자','거래비용을 높인 결과와 손실 한도를 검토합니다.']]
   $('#opinion').innerHTML=(data?`<h3>${esc(data.rule)}</h3><p>${esc(data.createdAt.slice(0,19).replace('T',' '))} UTC · 기본 설정</p>`:'<h3>아직 저장된 검토가 없습니다.</h3>')+
    roles.map(([k,title,intro],i)=>`<h3><span class="blue num">${num(i+1)}</span>${title}</h3><p>${esc(data?.[k]||intro)}</p>`).join('')+
    (data?`<h3>결정 후 평가</h3>${metrics(data.test)}`:'')
 }catch(e){if(version===counter)$('#opinion').textContent=e.message}
}
let replayTimer=0,playing=false,ticket=0
function stopReplay(){
 clearTimeout(replayTimer)
 ticket++
 playing=false
 if($('#toggle'))$('#toggle').innerHTML=icon('play')+'재생'
}
function replay(){
 panel('과거 모의 거래 · '+label(r.symbol),`<div id="paper">
  <p>${r.qualified?'선택한 전략으로 최종 구간을 재생합니다.':'적격 후보가 없어 기준 전략을 진단용으로 재생합니다.'} 매 단계에서 그 시점까지의 가격만 사용합니다. 종료 시 미청산 포지션은 시가평가합니다.</p>
  <div id="paperBody"></div>
  <input id="seek" aria-label="모의 거래 재생 위치" type="range" min="1" max="${r.equity.length}" value="1">
  <div class="row"><span id="when" class="num blue"></span><span id="step" class="num muted"></span></div>
  <div class="actions"><button id="toggle" class="btn primary" data-act="toggle">${icon('play')}재생</button>
   <button class="btn" data-act="step">${icon('step-forward')}한 봉</button><button class="btn" data-act="rewind" aria-label="처음으로">${icon('rotate-ccw')}</button>
   <select id="speed" aria-label="재생 속도"><option value="1">1봉씩</option><option value="6">1일씩</option><option value="42" selected>7일씩</option></select></div>
   <h3>모의 거래 기록</h3><div id="paperTrades"></div>
   </div>`,'play')
 $('#seek').oninput=e=>{stopReplay();const v=+e.target.value;replayTimer=setTimeout(()=>advance(v),65)}
 advance(1)
}
async function advance(step){
 const my=++ticket
 step=Math.min(step,r.equity.length)
 try{
   const s=await api('replay',{symbol:r.symbol,config:r.config,reviewTime:r.reviewTime,step})
   if(my!==ticket||!dialog.open)return
   const {metrics:m,openPosition:p}=s
   $('#seek').value=s.step
   $('#when').textContent=date(s.t,true)+' UTC'
   $('#step').textContent=fmt(s.step,0)+' / '+fmt(r.equity.length,0)
   $('#paperBody').innerHTML=stats([['종가 (USDT)',price(s.close)],['평가 자산',fmt(s.equity.at(-1))],['평가 수익률',pct(m.returnPct),cls(m.returnPct)]])+
    `<div class="chart">${line(s.equity.length===1?[r.config.capital,...s.equity]:s.equity,'#46b8ff',true)}</div>
      <p>${m.halted?'손실 한도 발동 · 신규 진입 중단':p?`보유 ${fmt(p.qty,6)} ${r.symbol.slice(0,-4)} · 진입가 ${price(p.price)} · 손절가 ${price(p.stop)}`:'보유 포지션 없음'} · 청산 ${m.trades}회</p>`
   $('#paperTrades').innerHTML=tradesList(s.trades)
   if(step>=r.equity.length)stopReplay()
   else if(playing)replayTimer=setTimeout(()=>advance(step+Number($('#speed').value)),240)
 }catch(e){if(my===ticket){stopReplay();$('#when').textContent=e.message}}
}
function download(kind){
 const csv=kind==='csv'
 const fields=['entryTime','exitTime','entry','exit','qty','fees','pnl','reason']
 const output=csv?[fields.join(','),...r.trades.map(t=>fields.map(k=>k.endsWith('Time')?new Date(t[k]*1000).toISOString():t[k]).join(','))].join('\r\n'):
  JSON.stringify({...r,notice:'Binance 4h historical spot simulation only. Timestamps UTC seconds.',close:undefined,funding:undefined},null,2)
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([output],{type:csv?'text/csv':'application/json'}))
 a.download=`CodexAlpha-${r.symbol}.${kind}`
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
function changeButton(btn,label,name){
 btn.title=label
 btn.setAttribute('aria-label',label)
 btn.innerHTML=icon(name)
}
const actions={
 close:()=>dialog.close(),settings,review,report,replay,
 reviewMode:btn=>{dialog.close();run(r.symbol,tape.defaults,btn.dataset.stamp||undefined)},
 pause:btn=>{paused=!paused;orb.pause(paused);changeButton(btn,paused?'회전 재개':'회전 일시정지',paused?'play':'pause')},
 expand:btn=>{const on=$('.network').classList.toggle('large');changeButton(btn,on?'축소':'확대',on?'minimize-2':'maximize-2')},
 reset:()=>Object.entries(tape.defaults).forEach(([k,v])=>$('#settings').elements[k].value=v),
 copy:async btn=>{
  const cmd='python lab.py run '+r.symbol
  try{await navigator.clipboard.writeText(cmd);btn.textContent='복사 완료'}catch{btn.textContent=cmd}
 },
 toggle:btn=>{
  if(playing){stopReplay();return}
  playing=true
  btn.innerHTML=icon('pause')+'정지'
  const n=Number($('#seek').value)
  advance(n===r.equity.length?1:n)
 },
 step:()=>{stopReplay();advance(Number($('#seek').value)+1)},
 rewind:()=>{stopReplay();advance(1)},
 csv:()=>download('csv'),json:()=>download('json')
}
dialog.addEventListener('close',()=>{stopReplay();content.replaceChildren();orb?.pause(paused)})
dialog.addEventListener('click',e=>{
 if(e.target!==dialog)return
 const b=dialog.getBoundingClientRect()
 if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close()
})
document.addEventListener('click',e=>{
 const btn=e.target.closest('button')
 if(!btn||!r||busy)return
 const d=btn.dataset
 if(d.act)actions[d.act](btn)
 else if(d.node)select(+d.node,true)
 else if(d.symbol)run(d.symbol,r.config)
 else if(d.tab){tab=d.tab;showMarket()}
 else if(d.candidate!=null)candidate(Number(d.candidate))
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!dialog.open&&$('.network.large'))actions.expand($('[data-act="expand"]'))
})
async function init(){
 tape=await api('market')
 await run('BTCUSDT',tape.defaults)
 orb=createOrb($('#orb'),id=>{if(r&&!busy)select(id,true)})
 const setMotion=()=>{
   paused=reduceMotion.matches
   orb.pause(paused||dialog.open)
   changeButton($('[data-act="pause"]'),paused?'회전 재개':'회전 일시정지',paused?'play':'pause')
 }
 reduceMotion.addEventListener('change',setMotion)
 setMotion()
}
init().catch(e=>{message('실행 오류 · '+e.message);console.error(e)})

