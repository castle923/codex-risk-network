import {test} from 'node:test'
import assert from 'node:assert/strict'
import {answer,nodeInsight} from '../public/risk-dialogue.mjs'

function fixture() {
  const names = ['API 게이트웨이','작업 대기열','분석 워커','데이터 저장소','동기화','모니터링','백업']
  const dependsOn = [[2],[3],[4,5],[],[4],[1],[4]]
  const affected = [[6],[1,6],[1,2,6],[1,2,3,5,6,7],[1,2,3,6],[],[]]
  const nodes = names.map((name,i) => ({
    id:i+1, name, metric:'지연', unit:'ms', value:1, history:[1], streak:1,
    warn:10, critical:20, severity:'normal', score:4, dependsOn:dependsOn[i], affected:affected[i]
  }))
  Object.assign(nodes[2], {value:948, history:[922,895,973,906,948], streak:5,
    warn:400, critical:800, severity:'critical', score:79})
  Object.assign(nodes[3], {metric:'공간 사용률', unit:'%', value:82, history:[79,80,82],
    warn:75, critical:90, severity:'warning', score:56, streak:3})
  return {nodes, ranking:[3,4,5,2,1,6,7], counts:{normal:5,warning:1,critical:1,unknown:0}}
}

test('priority follows the report, even when the selected node is normal', () => {
  const r = fixture()
  const result = answer(r,1,'지금 어디부터 점검할까?')
  assert.equal(result.intent,'priority')
  assert.equal(result.focus,3)
  assert.deepEqual(result.ids,[4])
  assert.match(result.text,/1위/)
  assert.match(result.text,/위험 1개/)
  r.counts = {normal:7,critical:0,warning:0,unknown:0}
  for (const n of r.nodes) Object.assign(n, {value:1, severity:'normal', score:4})
  assert.match(answer(r,4,'점검 순위').text,/모든 노드가 정상/)
})

test('selected node, names, IDs and thresholds are resolved from the latest report', () => {
  const r = fixture()
  const a = answer(r,3,'이 노드가 왜 위험해?')
  assert.equal(a.intent,'evidence')
  assert.equal(a.focus,3)
  assert.match(a.text,/79점.+948ms.+800ms.+5개 표본/)
  for (const q of ['4번은 왜 주의야?', '노드 04', '#4', '04의 값', '데이터저장소의 상태는?', '저장소 점수']) {
    const b = answer(r,3,q)
    assert.equal(b.focus,4,q)
    assert.match(b.text,/82%.+75%/)
  }
  r.nodes[3].value = 75
  assert.match(answer(r,4,'기준과 비교해줘').text,/75%에 도달/)
  assert.equal(answer(r,4,'12번 상태').intent,'invalid')
})

test('reports direct and indirect dependents separately from upstream dependencies', () => {
  const r = fixture()
  const a = answer(r,3,'영향을 받는 노드는?')
  assert.equal(a.intent,'impact')
  assert.deepEqual(a.ids,[2,1,6])
  assert.match(a.text,/직접.+작업 대기열.+간접.+모니터링/)
  const b = answer(r,3,'어디에 의존해?')
  assert.equal(b.intent,'dependencies')
  assert.deepEqual(b.ids,[4,5])
  assert.deepEqual(answer(r,7,'영향 경로').ids,[])
  assert.match(answer(r,4,'의존 대상은?').text,/등록되어 있지 않습니다/)
})

test('Korean subject and object particles distinguish both directions of influence',()=>{
  const r=fixture()
  for(const q of ['4번 데이터 저장소가 영향을 주는 노드는?', '4번이 영향을 주는 노드', '4번에 의존하는 노드']) {
    assert.deepEqual(answer(r,3,q).ids,[3,5,7,1,2,6],q)
  }
  for(const q of ['3번에 영향을 주는 노드', '3번이 영향을 받는 곳', '분석 워커가 의존하는 노드']) {
    assert.deepEqual(answer(r,4,q).ids,[4,5],q)
  }
})

test('response suggests checks, does not run commands or reuse arbitrary report text', () => {
  const r = fixture()
  r.nodes[2].action = 'untrusted command'
  r.nodes[2].recommendation = r.nodes[2].action
  const before = structuredClone(r)
  const a = answer(r,3,'어떻게 대응할까?')
  assert.equal(a.intent,'response')
  assert.match(a.text,/948ms.+400ms 미만/)
  assert.doesNotMatch(a.text,/untrusted/)
  assert.equal(answer(r,3,'서버 재시작해줘').intent,'blocked')
  assert.equal(answer(r,3,'무슨 요일이야?').intent,'help')
  assert.deepEqual(r,before)
})

test('baseline comparison distinguishes percent points, absent or incompatible baselines', () => {
  const r = fixture()
  const before = fixture()
  Object.assign(before.nodes[3], {value:92, severity:'critical', score:75})
  before.counts.critical = 2
  before.counts.warning = 0
  const a = answer(r,4,'실험 전과 비교해줘',before)
  assert.equal(a.intent,'compare')
  assert.match(a.text,/위험.+주의.+10%p 감소.+2개, 현재 1개/)
  assert.deepEqual(answer(r,3,'전후 비교',before).ids,[4])
  assert.match(answer(r,3,'실험 전과 비교해줘').text,/기록이 없습니다/)
  before.nodes[3].unit = 'GB'
  assert.match(answer(r,4,'실험 전과 비교해줘',before).text,/비교할 수 없습니다/)
})

test('trends show measured deltas, never treating missing samples as zero', () => {
  const r = fixture()
  assert.match(answer(r,3,'최근 추이는?').text,/42ms 증가/)
  assert.match(answer(r,2,'최근 추이는?').text,/두 개 이상/)
  const before = fixture()
  Object.assign(r.nodes[2], {value:null, severity:'unknown', score:null, streak:0})
  for (const q of ['상태는?', '최근 추이는?', '어떻게 대응해?']) {
    const a = answer(r,3,q)
    assert.match(a.text,/측정값이 없/)
    assert.doesNotMatch(a.text,/948|0점|0ms/)
  }
  assert.match(answer(r,3,'전후 비교',before).text,/증감 계산을 보류/)
})

test('paired warehouse labels accept individual crane numbers', () => {
  const r = fixture()
  r.nodes[4].name = '크레인 09·10'
  assert.equal(answer(r,3,'10호기 상태').focus,5)
  assert.equal(answer(r,3,'크레인 09·10').focus,5)
  assert.equal(answer(r,3,'15호기').intent,'invalid')
})

function serviceNode(id, metric, unit, history) {
  return {...fixture().nodes[id-1], metric, unit, history, value:history.at(-1) ?? null}
}

test('detail answers follow the requested node, sample window and trial source', () => {
  const r = {...fixture(),source:'demo'}
  r.nodes[5]=serviceNode(6,'누락 표본','건',[2,0,1,1])
  r.nodes[6]=serviceNode(7,'백업 경과','분',[30,1,2])
  assert.match(answer(r,3,'모니터링 누락은 몇 회?').text,/3\/4개.+2회/)
  assert.match(answer(r,3,'백업 상세').text,/30분 → 1분/)
  assert.match(answer(r,7,'어떻게 대응할까?').text,/복원 시험/)
  const trial=structuredClone(r)
  trial.source='simulation'
  trial.nodes[6].history.push(1)
  trial.nodes[6].value=1
  assert.match(answer(trial,7,'지표 설명',r).text,/경과값 감소 2회/)
  trial.nodes[6].value=null
  assert.match(answer(trial,7,'지표 설명',r).text,/미확인/)
  assert.doesNotMatch(answer(trial,7,'지표 설명',r).text,/감소 2회/)
})

test('backup elapsed time drops describe observations without inferring success', () => {
  const inspect = a => nodeInsight(serviceNode(7,'백업 경과','분',a),'demo')
  assert.deepEqual(inspect([28,29,30,1,2,3]).highlights, [
    {label:'경과값 감소',value:'1회'}, {label:'최근 감소 구간',value:'30분 → 1분'}
  ])
  assert.deepEqual(inspect([8,2,2,9,0]).highlights.map(h=>h.value),['2회','9분 → 0분'])
  assert.deepEqual(inspect([1,2]).highlights.map(h=>h.value),['0회','없음'])
  assert.deepEqual(inspect([1]).highlights.map(h=>h.value),['—','—'])
  assert.match(inspect([30,1]).checks[1],/복원 시험/)
})

test('monitoring distinguishes the number of affected samples from a trailing streak', () => {
  const inspect = a => nodeInsight(serviceNode(6,'누락 표본','건',a),'demo').highlights.map(h=>h.value)
  assert.deepEqual(inspect([3,0,2,1,4]),['4/5개','3회'])
  assert.deepEqual(inspect([3,2,0]),['2/3개','0회'])
  assert.deepEqual(inspect([0]),['0/1개','0회'])
})

test('service highlights use the selected interval and leave report history intact', () => {
  const cases = [
    [serviceNode(1,'응답 지연','ms',[12,4,2,6]),['6ms','5ms']],
    [serviceNode(2,'대기 작업','건',[16,13,13,17]),['+1건','1회']],
    [serviceNode(3,'처리 지연','ms',[780,800,820]),['800ms','2/3개']],
    [serviceNode(4,'공간 사용률','%',[82,75,73]),['-9%p','2/3개']],
    [serviceNode(5,'동기화 지연','초',[4,1,1]),['2초','1회']]
  ]
  for (const [n,expected] of cases) {
    const before = structuredClone(n)
    const {highlights,checks} = nodeInsight(n,'demo')
    assert.deepEqual(highlights.map(h=>h.value),expected)
    assert.equal(checks.length,2)
    assert.deepEqual(n,before)
  }
})

test('missing readings suppress stale highlights and direct the user to the data source', () => {
  for (const n of [serviceNode(7,'백업 경과','분',[30,1]),serviceNode(6,'누락 표본','건',[2,1]),
    serviceNode(1,'응답 지연','ms',[]),serviceNode(4,'공간 사용률','%',[])]) {
    const info = nodeInsight({...n,value:null},'demo')
    assert.deepEqual(info.highlights.map(h=>h.value),['—','—'])
    assert.match(info.checks[0],/수신 시각/)
  }
})

test('custom, simulated and renamed inputs never inherit the demo service from its ID', () => {
  const n = serviceNode(7,'백업 경과','분',[0,10,20])
  for (const source of ['custom','simulation','warehouse']) {
    const info = nodeInsight(n,source)
    assert.deepEqual(info.highlights.map(h=>h.value),['2/3개','1/3개'])
    assert.doesNotMatch(info.checks.join(' '),/복원 시험/)
  }
  for (const patch of [{name:'보관소'},{unit:'초'},{metric:'접속 수'}]) {
    const info = nodeInsight({...n,...patch},'demo')
    assert.match(info.role,/주의·위험 기준/)
    assert.doesNotMatch(info.checks.join(' '),/복원 시험/)
  }
})
