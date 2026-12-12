"""Offline risk triage. No commands or external model calls."""
from math import floor
from collections import Counter
from datetime import datetime, timezone

LEVELS = ("normal", "warning", "critical", "unknown")

# Example observations in 1-minute steps. Each series has its own unit.
EXAMPLES = (
    ("API 게이트웨이", "응답 지연", "ms", 300, 600, [2],
     [94,105,98,114,104,134,127,110,114,109,116,108,119,154,140,145,132,127,154,145,160,148,153,157,171,156,140,165,149,164],
     "요청이 몰린 시각과 대기열 변화를 비교하세요."),
    ("작업 대기열", "대기 작업", "건", 60, 120, [3],
     [15,14,18,16,22,21,20,25,19,27,22,26,33,23,24,28,26,33,36,47,57,62,68,66,71,78,73,85,81,86],
     "작업 유입량과 완료량을 대조하고 처리 노드의 지연이 먼저 발생했는지 확인하세요."),
    ("분석 워커", "처리 지연", "ms", 400, 800, [4, 5],
     [183,206,170,195,216,184,191,204,228,261,238,220,327,351,401,450,482,531,620,762,807,765,813,866,854,922,895,973,906,948],
     "최근 지연이 시작된 시점의 작업량과 저장소 응답을 비교하세요. 대기열의 적체가 함께 커지는지도 확인하세요."),
    ("데이터 저장소", "공간 사용률", "%", 75, 90, [],
     [63,64,63,64,65,66,66,67,66,68,68,69,69,69,70,71,70,71,72,73,72,73,74,75,76,76,78,79,80,82],
     "저장량 증가 추세를 확인하고 보관 정책과 여유 공간을 검토하세요."),
    ("동기화", "동기화 지연", "초", 10, 30, [4],
     [1,2,2,3,2,1,2,2,3,2,3,3,4,3,2,3,4,6,4,3,5,4,3,2,4,5,4,4,3,4],
     "마지막 동기화 시각과 누락된 항목 수를 확인하세요."),
    ("모니터링", "누락 표본", "건", 5, 12, [1],
     [0,0,0,1,0,0,1,0,1,0,0,2,1,0,0,0,1,1,0,0,0,1,2,1,1,0,1,2,1,1],
     "수집기별 마지막 기록 시각과 누락된 표본을 확인하세요."),
    ("백업", "백업 경과", "분", 45, 90, [4],
     [16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15],
     "백업 기록 및 마지막 복구 검증 결과를 확인하세요."),
)


def demo(step=30):
    if type(step) is not int or not 1 <= step <= 30:
        raise ValueError("예시 구간은 1~30분입니다.")
    nodes = []
    for i, (name, metric, unit, warn, critical, deps, history, action) in enumerate(EXAMPLES, 1):
        nodes.append(dict(id=i, name=name, metric=metric, unit=unit, warn=warn, critical=critical,
                          dependsOn=list(deps), value=history[step-1], history=history[:step],
                          detail="", action=action))
    return dict(name="서비스 운영", source="demo", status="sample",
                note=f"예시 데이터 · 1분 간격 · {step}/30", nodes=nodes)


def _text(value, limit, required=False):
    if (not isinstance(value, str) or len(value) > limit or not value.isprintable()
            or required and not value.strip()):
        raise ValueError(f"항목 이름과 내용을 확인하세요. 최대 {limit}자입니다.")
    return value.strip()


def _number(x):
    if type(x) not in (int, float) or not 0 <= x <= 1_000_000_000:
        raise ValueError("측정값과 기준은 0~10억 사이의 숫자여야 합니다.")
    return x


def _node(data):
    if not isinstance(data, dict) or type(data.get("id")) is not int:
        raise ValueError("노드 번호가 필요합니다.")
    index = data["id"]
    deps = data.get("dependsOn", [])
    if (index not in range(1, 8) or not isinstance(deps, list)
            or any(type(i) is not int or not 1 <= i <= 7 or i == index for i in deps)
            or len(set(deps)) != len(deps)):
        raise ValueError("연결은 자신을 제외한 1~7번 사이의 고유 번호여야 합니다.")
    warn, critical = _number(data.get("warn")), _number(data.get("critical"))
    if not 0 < warn < critical:
        raise ValueError("주의 기준은 0보다 크고 위험 기준보다 작아야 합니다.")
    value = data.get("value")
    history = data.get("history", [])
    if not isinstance(history, list) or len(history) > 30:
        raise ValueError("노드별 기록은 최대 30개입니다.")
    history = [_number(v) for v in history]
    if value is not None:
        _number(value)
        if not history or history[-1] != value:
            history = (history + [value])[-30:]
    return dict(id=index, name=_text(data.get("name"), 12, True),
                metric=_text(data.get("metric"), 24, True), unit=_text(data.get("unit", ""), 8),
                value=value, warn=warn, critical=critical, dependsOn=sorted(deps), history=history,
                detail=_text(data.get("detail", ""), 240), action=_text(data.get("action", ""), 300))


def rating(value, warn, critical):
    """Scores represent distance from thresholds, not probability."""
    if value is None:
        return "unknown", None
    if value >= 2 * critical:
        return "critical", 100
    if value >= critical:
        return "critical", min(100, 75 + floor(25 * (value-critical) / critical))
    if value >= warn:
        return "warning", min(74, 40 + floor(35 * (value-warn) / (critical-warn)))
    return "normal", min(39, floor(40 * value / warn))


def _downstream(nodes, start):
    # A cycle must not make a node its own dependent.
    seen, pending = {start}, [start]
    while pending:
        current = pending.pop()
        for item in nodes:
            if current in item["dependsOn"] and item["id"] not in seen:
                pending.append(item["id"])
                seen.add(item["id"])
    return sorted(seen - {start})


def _explain(n):
    v, warn, high, unit = n["value"], n["warn"], n["critical"], n["unit"]
    if v is None:
        return "현재 표본이 없어 위험 등급을 판정할 수 없습니다."
    level = n["severity"]
    threshold = high if level == "critical" else warn
    reason = "위험" if level == "critical" else "주의"
    side = "미만" if level == "normal" else "이상"
    return f"{n['metric']} {v:,}{unit} · {reason} 기준 {threshold:,}{unit} {side}"


def assess(data):
    """Recompute decisions even when input is an imported report."""
    if not isinstance(data, dict) or not isinstance(data.get("nodes"), list) or len(data["nodes"]) != 7:
        raise ValueError("노드 7개의 관측값을 입력하세요.")
    source = data.get("source", "custom")
    if source not in ("custom", "warehouse", "demo", "simulation"):
        raise ValueError("지원하지 않는 데이터 출처입니다.")
    nodes = sorted((_node(n) for n in data["nodes"]), key=lambda n: n["id"])
    if [n["id"] for n in nodes] != list(range(1, 8)) or len({n["name"] for n in nodes}) != 7:
        raise ValueError("7개의 노드 이름과 번호는 중복될 수 없습니다.")
    events = []
    for n in nodes:
        warn, high = n["warn"], n["critical"]
        n["severity"], n["score"] = rating(n["value"], warn, high)
        n["affected"] = _downstream(nodes, n["id"])
        n["evidence"] = _explain(n)
        n["streak"] = 0
        levels = [rating(x, warn, high)[0] for x in n["history"]]
        for level in reversed(levels):
            if level != n["severity"]:
                break
            n["streak"] += 1
        for i, level in enumerate(levels):
            if level != (levels[i-1] if i else "normal"):
                events.append(dict(id=n["id"], ago=len(levels)-1-i+int(n["value"] is None), severity=level,
                                   value=n["history"][i]))
        if n["severity"] == "unknown":
            events.append(dict(id=n["id"], ago=0, severity="unknown", value=None))
        n["recommendation"] = (n["action"] if n["value"] is not None else "") or {
            "unknown": "최근 표본이 없는 이유를 확인하고 값을 다시 입력하세요.",
            "critical": "원본 측정값을 대조한 뒤 직접 연결된 노드의 상태를 먼저 점검하세요.",
            "warning": "다음 표본과 비교해 기준 초과가 지속되는지 확인하세요.",
            "normal": "현재 주의 기준 미만입니다. 다음 표본의 변화를 확인하세요.",
        }[n["severity"]]
    priority = {"critical": 3, "unknown": 2, "warning": 1, "normal": 0}
    ranked = sorted(nodes, key=lambda n: (-priority[n["severity"]], -(n["score"] or 0),
                                           -len(n["affected"]), n["id"]))
    count = Counter(n["severity"] for n in nodes)
    trend = []
    # Compare the highest measured score at each relative sample, even when
    # some nodes have shorter observation histories.
    series = [(n, (n["history"] + [None] if n["value"] is None else n["history"])[-30:])
              for n in nodes]
    for age in reversed(range(max(len(values) for _, values in series))):
        scores = [rating(values[-1-age], n["warn"], n["critical"])
                  for n, values in series if len(values) > age and values[-1-age] is not None]
        level, score = max(scores, key=lambda pair: pair[1], default=("unknown", None))
        trend.append(dict(severity=level, score=score))
    return dict(version=2, source=source, name=_text(data.get("name", "사용자 입력"), 40, True),
                status=_text(data.get("status", "manual"), 24), note=_text(data.get("note", ""), 240),
                createdAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                nodes=nodes, counts={key: count[key] for key in LEVELS},
                trend=trend, ranking=[n["id"] for n in ranked],
                events=sorted(events, key=lambda event: event["ago"]))


def simulate(data, node_id, value):
    """Append a hypothetical sample to a copy of the supplied snapshot only."""
    if type(node_id) is not int or not 1 <= node_id <= 7:
        raise ValueError("실험할 노드를 선택하세요.")
    if value is not None:
        _number(value)
    nodes = assess(data)["nodes"]
    for node in nodes:
        # The last known value is held constant for every other node. A missing
        # observation breaks continuity, so a later series starts a new streak.
        current = value if node["id"] == node_id else node["value"]
        history = node["history"] if node["value"] is not None else []
        if current is not None:
            history = [*history, current][-30:]
        node.update(value=current, history=history, detail="", action="")
    return assess(dict(source="simulation", status="hypothetical", name="가상 실험",
                       note="가상 표본 · 선택한 노드 외의 값은 직전 상태로 유지", nodes=nodes))
