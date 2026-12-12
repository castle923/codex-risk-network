// Stateless, presentation-only answers. No network calls, command execution or HTML.
const levels = {normal:'정상', warning:'주의', critical:'위험', unknown:'미확인'}
const number = new Intl.NumberFormat('ko-KR', {maximumSignificantDigits: 9})
const compact = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const label = n => `${n.id}번 ${n.name}`
const names = nodes => nodes.map(label).join(', ')
const reading = (n, x=n.value) => x == null ? '측정값 없음' : number.format(x) + n.unit
const grade = n => n.score == null ? '미확인' : `${levels[n.severity]}(${n.score}점)`
const count = r => `위험 ${r.counts.critical}개, 주의 ${r.counts.warning}개, 미확인 ${r.counts.unknown}개`

function target(nodes, q) {
  const match = q.match(/(?:^|[^\d.])(\d+)(?:번|노드)|(?:노드|node|#)(\d+)(?![\d개])|^(\d+)(?=[?!.]*$|의|는|은|상태|영향|점수)/)
  if (match) return Number(match[1] ?? match[2] ?? match[3])
  // Longer names take precedence when the user has given nodes overlapping labels.
  const exact = nodes.filter(n => q.includes(compact(n.name))).sort((a,b) => b.name.length - a.name.length)
  if (exact.length) return exact[0].id
  const crane = q.match(/(\d+)호기/)
  if (crane) return nodes.find(n => /^크레인 \d+·\d+$/.test(n.name)
    && n.name.match(/\d+/g).map(Number).includes(Number(crane[1])))?.id ?? -1
  const partial = nodes.filter(n => n.name.split(/\s+/).some(piece => piece.length >= 2 && q.includes(compact(piece))))
  return partial.length === 1 ? partial[0].id : null
}

function classify(q, explicit) {
  if (/실행해|재시작|재부팅|삭제해|명령해|바꿔|수정해|초기화해|정지해|복구해|차단해|꺼줘|켜줘|종료해|조작해/.test(q)) return 'blocked'
  if (/실험전|전후|개선|실험결과|달라졌|효과/.test(q) || q.includes('비교') && !q.includes('기준')) return 'compare'
  if (/역할|상세|세부|누락(이|은)?(몇|발생|횟수)|연속누락|감소구간|지표(의)?(의미|설명)|무엇을측정|어떤지표/.test(q)) return 'profile'
  if (/우선|먼저|어디부터|순위|가장|제일|전체|요약|몇개|어느노드|어떤노드|위험한노드|점검순서/.test(q)) return 'priority'
  // Korean particles reverse the direction of e.g. "3번이" vs "3번에 영향을 주는 노드".
  if (/(?:이|가|은|는|에서)(?:어디에|어떤노드에|다른노드에)?영향을?(?:주|줘|미치|끼치)|에의존하는노드/.test(q)) return 'impact'
  if (/(?:이|가|은|는)(?:어디서|어디에|어디로부터)?영향을?받|(?:이|가)의존하는노드|의존(?:하는)?대상|어디에의존|무엇에의존|영향을?주는|영향을?미치는|선행노드|상위노드|상류|의존성/.test(q)) return 'dependencies'
  if (/영향|전파|파급|경로|연결|의존|하위노드|연쇄/.test(q)) return 'impact'
  if (/대응|해결|조치|점검|확인할|해야|어떻게하|복구|낮추|대처|추천/.test(q)) return 'response'
  if (/추이|변화|추세|최근|오르|올랐|떨어|내렸|이력|표본|흐름|기록/.test(q)) return 'trend'
  if (explicit || /상태|근거|이유|왜|원인|위험|주의|정상|미확인|지표|값|점수|기준|등급|임계/.test(q)) return 'evidence'
  return 'help'
}

function difference(n, previous) {
  const delta = n.value - previous
  if (!delta) return '변동 없음'
  const unit = n.unit === '%' ? '%p' : n.unit
  return `${number.format(Math.abs(delta))}${unit} ${delta > 0 ? '증가' : '감소'}`
}

function evidence(n) {
  if (n.value == null) return `${label(n)}의 현재 측정값이 없어 등급은 미확인입니다. 새 표본이 들어올 때까지 점수 계산을 보류합니다.`
  const high = n.severity === 'critical'
  const limit = high ? n.critical : n.warn
  const relation = n.value === limit ? '에 도달했습니다' : n.value > limit ? '보다 높습니다' : '보다 낮습니다'
  return `${label(n)}의 현재 등급은 ${grade(n)}입니다. ${n.metric} 값은 ${reading(n)}이며 ${high ? '위험' : '주의'} 기준 ${reading(n,limit)}${relation}.`
}

function comparison(n, before, report, ranked, reply) {
  const old = before?.nodes.find(a => a.id === n.id)
  if (!old) return reply('실험 전 기록이 없습니다. 가상 실험에서 값을 바꾼 뒤 다시 물어보세요.')
  if (old.name !== n.name || old.metric !== n.metric || old.unit !== n.unit)
    return reply('실험 전과 노드 이름, 지표 또는 단위가 달라 같은 기준으로 비교할 수 없습니다.')
  const changed = ranked.filter(a => {
    const b = before.nodes.find(item => item.id === a.id)
    return b && (a.value !== b.value || a.warn !== b.warn || a.critical !== b.critical)
  })
  const delta = old.value == null || n.value == null ? '한쪽에 측정값이 없어 증감 계산을 보류합니다.'
    : `${n.metric} ${reading(old)} → ${reading(n)} (${difference(n,old.value)}).`
  const changedLimit = old.warn !== n.warn || old.critical !== n.critical ? ' 등급 기준도 달라졌습니다.' : ''
  const totals = `전체 위험 노드는 실험 전 ${before.counts.critical}개, 현재 ${report.counts.critical}개입니다.`
  return reply(`${label(n)}의 실험 전후 등급은 ${grade(old)} → ${grade(n)}입니다. ${delta}${changedLimit} ${totals}`, changed)
}

// Input is an assessed report. The caller renders text using textContent or escaping.
export function answer(report, selected, question, baseline=null) {
  const q = compact(question)
  const nodes = report.nodes
  const find = id => nodes.find(n => n.id === id)
  const ranked = report.ranking.map(find)
  const requested = target(nodes, q)
  const intent = classify(q, requested != null)
  const fallback = find(selected) ?? ranked[0]
  if (requested != null && !find(requested)) {
    return {text:'해당 번호를 찾을 수 없습니다. 1~7번 노드 중 하나를 지정해 주세요.', ids:[], focus:fallback.id, intent:'invalid'}
  }
  const n = find(requested) ?? (intent === 'priority' ? ranked[0] : fallback)
  const reply = (text, related=[]) => ({
    text, ids:related.filter(a => a.id !== n.id).map(a => a.id), focus:n.id, intent
  })
  const dependencies = ranked.filter(a => n.dependsOn.includes(a.id))
  const direct = nodes.filter(a => a.dependsOn.includes(n.id))
  const indirect = nodes.filter(a => n.affected.includes(a.id) && !a.dependsOn.includes(n.id))
  const streak = n.streak > 1 ? ` 최근 ${n.streak}개 표본이 연속 ${levels[n.severity]}입니다.` : ''
  switch (intent) {
    case 'profile': {
      const {role,highlights}=nodeInsight(n,baseline?.source??report.source)
      if(n.value==null)return reply(role+' '+evidence(n),dependencies)
      const summary=highlights.filter(h=>h.value!=='—').map(h=>h.label+' '+h.value)
      const detail=summary.length?` 최근 ${n.history.length}개 표본 기준으로 ${summary.join(', ')}입니다.`:''
      return reply(`${role} 현재 ${n.metric} 값은 ${reading(n)}입니다.${detail}`,dependencies)
    }
    case 'priority': {
      if (report.counts.normal === nodes.length)
        return reply(`모든 노드가 정상 범위입니다. ${label(n)}의 측정값은 ${reading(n)}이고 주의 기준은 ${reading(n,n.warn)}입니다.`)
      const pending = ranked.filter(a => a.severity !== 'normal' && a !== n)
      const next = pending.length ? ` 함께 확인할 노드는 ${names(pending.slice(0,2))}입니다.` : ''
      return reply(`현재 ${count(report)}입니다. ${label(n)}의 점검 순위는 ${ranked.indexOf(n)+1}위입니다. ${n.value == null ? '측정값 수신 여부부터 확인하세요.' : n.metric+' 값은 '+reading(n)+'이며 등급은 '+grade(n)+'입니다.'}${next}`, pending)
    }
    case 'impact': {
      if (!direct.length) return reply(`${label(n)}에 의존하는 노드가 등록되어 있지 않습니다. 현재 연결 정보로 확인되는 영향 경로는 없습니다.`)
      const more = indirect.length ? ` 간접적으로 연결된 노드는 ${names(indirect)}입니다.` : ''
      return reply(`${label(n)}에 직접 의존하는 노드는 ${names(direct)}입니다.${more} 실제 영향은 각 노드의 측정값을 대조해 확인하세요.`, [...direct,...indirect])
    }
    case 'dependencies':
      return reply(dependencies.length
        ? `${label(n)}의 의존 대상은 ${dependencies.map(a => label(a)+'('+levels[a.severity]+')').join(', ')}입니다. 변화 시점과 각 노드의 기록을 비교하세요.`
        : `${label(n)}의 의존 대상이 등록되어 있지 않습니다.`, dependencies)
    case 'compare':
      return comparison(n, baseline, report, ranked, reply)
    case 'trend': {
      if (n.value == null) return reply(evidence(n))
      if (n.history.length < 2) return reply(`${label(n)}의 현재 값은 ${reading(n)}입니다. 추이를 보려면 표본이 두 개 이상 필요합니다.`)
      const recent = n.history.slice(-5)
      return reply(`${label(n)}의 최근 ${recent.length}개 표본은 ${recent.map(x => reading(n,x)).join(' → ')}입니다. 직전 표본 대비 ${difference(n,recent.at(-2))}.${streak}`)
    }
    case 'response': {
      if (n.value == null) return reply(`${label(n)}의 측정값이 없습니다. 데이터 출처와 마지막 수신 시각을 확인하고 새 표본이 들어온 뒤 다시 판정하세요.`)
      const {checks}=nodeInsight(n,baseline?.source??report.source)
      return reply(`${label(n)}의 ${n.metric} 값은 ${reading(n)}입니다. 정상 범위는 ${reading(n,n.warn)} 미만입니다. ${checks.join(' ')}`, [...dependencies,...direct.filter(a => !dependencies.includes(a))])
    }
    case 'evidence':
      return reply(evidence(n)+streak, dependencies)
    case 'blocked':
      return reply('대화에서는 설정을 바꾸거나 장비를 제어하지 않습니다. 원하는 노드의 상태와 점검 순서를 물어보세요.')
    default:
      return reply('현재 관측값으로 점검 순서, 등급 근거, 영향 경로, 대응 방법, 추이와 실험 전후 차이를 설명할 수 있습니다. “3번 노드의 상태는?”처럼 물어보세요.')
  }
}

// IDs are editable slots. Only describe a service if its source and fields agree.
const services = [
  ['API 게이트웨이', '응답 지연', 'ms'],
  ['작업 대기열', '대기 작업', '건'],
  ['분석 워커', '처리 지연', 'ms'],
  ['데이터 저장소', '공간 사용률', '%'],
  ['동기화', '동기화 지연', '초'],
  ['모니터링', '누락 표본', '건'],
  ['백업', '백업 경과', '분']
]
const briefNumber = new Intl.NumberFormat('ko-KR', {maximumSignificantDigits: 4})

// The caller escapes all text. A missing reading ends the current series, even
// when the report retains older observations for the historical graph.
export function nodeInsight(n, source) {
  const service = services[n.id-1]
  const demo = source === 'demo' && service && service[0] === n.name &&
    service[1] === n.metric && service[2] === n.unit
  const history = n.value == null ? [] : n.history
  const size = history.length
  const metric = (label, value) => ({label, value: size ? value : '—'})
  const tally = (label, test) => metric(label, history.filter(test).length + '/' + size + '개')
  const average = label => metric(label, briefNumber.format(history.reduce((sum,x) => sum+x, 0) / (size || 1)) + n.unit)
  const changes = history.slice(1).map((x,i) => x - history[i])
  const changeCount = (label, test) => metric(label, changes.length ? changes.filter(test).length + '회' : '—')
  const net = () => {
    const delta = history.at(-1) - history[0]
    const unit = n.unit === '%' ? '%p' : n.unit
    return metric('첫 표본 대비', size < 2 ? '—' : (delta > 0 ? '+' : '') + briefNumber.format(delta) + unit)
  }
  const describe = (role, highlights, checks) => ({
    role, highlights,
    checks: n.value == null ? ['마지막 수신 시각과 데이터 출처의 연결 상태를 확인하세요.',
      '새 표본을 받은 뒤 측정 단위와 판정 기준을 다시 대조하세요.'] : checks
  })
  switch (demo && n.id) {
    case 1: {
      const sorted = [...history].sort((a,b) => a-b)
      const middle = Math.floor(size/2)
      const median = size % 2 ? sorted[middle] : (sorted[middle-1] + sorted[middle]) / 2
      return describe('요청을 받은 뒤 응답을 돌려주기까지 걸린 시간을 측정합니다.',
        [average('평균 지연'), metric('지연 중앙값', size ? reading(n,median) : '—')],
        ['응답이 느려진 시간대에 요청이 몰린 경로를 찾으세요.',
         '같은 시간대의 대기 작업 수와 응답 지연을 비교하세요.'])
    }
    case 2:
      return describe('분석 워커가 처리하기를 기다리는 작업 수를 집계합니다.',
        [net(), changeCount('대기열 증가', x => x > 0)],
        ['대기 작업이 늘어난 구간의 접수 건수와 완료 건수를 비교하세요.',
         '분석 워커의 처리 지연도 같은 구간에 늘었는지 확인하세요.'])
    case 3:
      return describe('분석 워커가 작업을 시작한 뒤 결과를 내기까지 걸린 시간을 측정합니다.',
        [average('평균 처리 지연'), tally('위험 표본', x => x >= n.critical)],
        ['처리 시간이 긴 작업의 입력 크기와 동시 실행 수를 확인하세요.',
         '그 시점의 저장소 응답 시간과 동기화 지연을 대조하세요.'])
    case 4:
      return describe('전체 저장 공간에서 데이터가 차지하는 비율을 측정합니다.',
        [net(), tally('주의 이상 표본', x => x >= n.warn)],
        ['사용률이 오른 시점에 용량이 많이 늘어난 파일이나 테이블을 찾으세요.',
         '남은 공간과 다음 백업에 필요한 용량을 비교하세요.'])
    case 5:
      return describe('원본 데이터가 바뀐 뒤 변경 사항이 반영되기까지 걸린 시간을 측정합니다.',
        [average('평균 반영 지연'), changeCount('지연 감소', x => x < 0)],
        ['원본과 복제본에서 같은 항목의 마지막 변경 시각을 비교하세요.',
         '해당 구간의 전송 재시도 기록과 미반영 항목을 확인하세요.'])
    case 6: {
      let streak = 0
      for (let i=size-1; i>=0 && history[i]>0; i--) streak++
      return describe('각 수집 시점에 도착하지 않은 관측 표본 수를 집계합니다.',
        [tally('누락 발생 표본', x => x > 0), metric('최근 연속 누락', streak + '회')],
        ['누락이 반복된 시점에 어떤 수집기의 기록이 비었는지 확인하세요.',
         '해당 수집기의 전송 시각과 게이트웨이 수신 기록을 대조하세요.'])
    }
    case 7: {
      let lastDrop = size < 2 ? '—' : '없음'
      changes.forEach((delta,i) => {
        if (delta < 0) lastDrop = reading(n,history[i]) + ' → ' + reading(n,history[i+1])
      })
      return describe('마지막 백업 기록 이후 경과한 시간을 분 단위로 표시합니다.',
        [changeCount('경과값 감소', x => x < 0), metric('최근 감소 구간', lastDrop)],
        ['경과 시간이 짧아진 시점이나 예정 시각에 백업 완료 기록이 있는지 확인하세요.',
         '백업 파일 목록과 마지막 복원 시험 결과를 대조하세요.'])
    }
    default:
      return describe(`${n.name}의 ‘${n.metric}’ 관측값을 설정한 주의·위험 기준과 비교합니다.`,
        [tally('주의 이상 표본', x => x >= n.warn), tally('위험 표본', x => x >= n.critical)],
        ['원본 기록과 화면에서 측정 단위와 표본 시각이 일치하는지 확인하세요.',
         '주의·위험 기준을 넘은 구간과 당시의 운영 기록을 대조하세요.'])
  }
}
