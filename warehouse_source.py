"""Read-only snapshots from the local ROS 2 warehouse simulator, on demand."""
from collections import deque
from http.client import HTTPConnection, HTTPException
import json
import math
from threading import Lock
from time import monotonic


_LOCK = Lock()
_HISTORY = deque(maxlen=30)
_PHASES = ("to_rack", "store", "retrieve", "to_dock", "unload", "pickup")
_MAX_SAFE = 2**53 - 1


class _Unavailable(Exception):
    """Only local explanatory strings may reach the UI."""


def _number(value):
    return type(value) in (int, float) and abs(value) <= _MAX_SAFE and math.isfinite(value)


def _frame(data):
    if not (isinstance(data, dict) and type(data.get("seq")) is int
            and 0 <= data["seq"] <= _MAX_SAFE and _number(data.get("time")) and data["time"] >= 0
            and type(data.get("paused")) is bool and _number(data.get("speed"))
            and data["speed"] in (0.5, 1, 2) and isinstance(data.get("cranes"), list)
            and len(data["cranes"]) == 14):
        raise _Unavailable("창고 시뮬레이터의 상태 형식이 올바르지 않습니다.")
    for i, c in enumerate(data["cranes"], 1):
        if not (isinstance(c, dict) and type(c.get("id")) is int and c["id"] == i
                and type(c.get("cycles")) is int and 0 <= c["cycles"] <= _MAX_SAFE
                and all(type(c.get(k)) is bool for k in ("fault", "stored", "loaded"))
                and all(_number(c.get(k)) for k in ("x", "z", "lift", "fork", "vx", "vy"))
                and type(c.get("bay")) is int and 1 <= c["bay"] <= 32
                and type(c.get("level")) is int and 1 <= c["level"] <= 11
                and type(c.get("side")) is int and c["side"] in (-1, 1)
                and c.get("phase") in _PHASES):
            raise _Unavailable("14대의 크레인 상태를 모두 검증할 수 없습니다.")
    return data


def _read_stream(response, deadline):
    # The gateway can send a cached frame immediately. Require fresh evidence
    # on this connection even if the previous poll was several minutes ago.
    pending = b""
    budget = 65536
    first = None
    while budget and monotonic() < deadline:
        chunk = response.read1(min(8192, budget))
        if not chunk:
            break
        budget -= len(chunk)
        lines = (pending + chunk).split(b"\n")
        pending = lines.pop()
        for line in lines:
            if not line.startswith(b"data:"):
                continue
            current = _frame(json.loads(line[5:]))
            if first is None:
                first = current
                continue
            if (current["seq"] > first["seq"] and current["time"] >= first["time"]
                    and (current["paused"] or current["time"] > first["time"])):
                return current
    raise _Unavailable("창고 상태의 새 프레임이 확인되지 않습니다.")


def _get(stream, deadline):
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise TimeoutError
    conn = HTTPConnection("127.0.0.1", 47832, timeout=min(remaining, 0.8))
    try:
        conn.request("GET", "/api/stream" if stream else "/api/health")
        with conn.getresponse() as response:
            media = "text/event-stream" if stream else "application/json"
            if response.status != 200 or response.headers.get_content_type() != media:
                raise _Unavailable("창고 서버 응답 형식이나 상태 코드를 확인하세요.")
            if stream:
                return _read_stream(response, deadline)
            body = response.read(1025)
            if len(body) > 1024:
                raise _Unavailable("창고 연결 정보의 크기가 허용 범위를 넘었습니다.")
            info = json.loads(body)
            if not isinstance(info, dict) or info.get("name") != "warehouse-ros2":
                raise _Unavailable("로컬 47832 포트의 서버가 자동화 창고와 일치하지 않습니다.")
            if info.get("connected") is not True:
                raise _Unavailable("창고 서버와 ROS 2 시뮬레이터가 연결되지 않았습니다.")
    finally:
        conn.close()


def _report(frame=None, note=""):
    status = "unavailable" if frame is None else ("paused" if frame["paused"] else "connected")
    result = dict(name="자동화 창고", source="warehouse", status=status, note=note, nodes=[])
    for i in range(7):
        a, b = 2*i + 1, 2*i + 2
        history = [values[i] for _, _, values in _HISTORY] if frame else []
        if frame:
            pair = frame["cranes"][a-1:b]
            detail = " · ".join(
                f"{c['id']:02d}호기 {'장애' if c['fault'] else '장애 없음'} / 하역 {c['cycles']:,}회"
                for c in pair)
            if frame["paused"]:
                detail = "일시 정지 중 · " + detail
            action = ("창고 시뮬레이터에서 해당 호기의 경보 표시와 하역 기록을 비교하세요."
                      if history[-1] else "다음 표본에서 두 호기의 장애 표시 변화를 확인하세요.")
        else:
            detail = note
            action = "창고 시뮬레이터의 연결 표시를 확인하세요."
        result["nodes"].append(dict(
            id=i+1, name=f"크레인 {a:02d}·{b:02d}", metric="장애 호기", unit="대",
            value=history[-1] if history else None, warn=1, critical=2,
            dependsOn=[], history=history, detail=detail, action=action))
    return result


def _snapshot():
    try:
        deadline = monotonic() + 1.5
        _get(False, deadline)
        frame = _get(True, deadline)
        seq, clock = frame["seq"], frame["time"]
        if _HISTORY:
            last_seq, last_clock, _ = _HISTORY[-1]
            if seq < last_seq or clock < last_clock:
                _HISTORY.clear()  # Simulator restart. Never mix runs in one graph.
            elif seq == last_seq or (clock == last_clock and not frame["paused"]):
                return _report(note="같은 창고 상태가 반복 수신되어 판정을 보류합니다.")
        cranes = frame["cranes"]
        values = tuple(sum(c["fault"] for c in cranes[k:k+2]) for k in range(0, 14, 2))
        _HISTORY.append((seq, clock, values))
        label = "일시 정지" if frame["paused"] else "연결됨"
        return _report(frame, f"ROS 2 시뮬레이터 {label} · 가상 시각 {clock:,.1f}초 · 읽기 전용")
    except _Unavailable as exc:
        note = str(exc)
    except TimeoutError:
        note = "창고 시뮬레이터의 새 상태 수신 시간이 초과됐습니다."
    except (OSError, HTTPException):
        note = "로컬 창고 서버(127.0.0.1:47832)에 연결할 수 없습니다."
    except (ValueError, RecursionError, OverflowError):
        note = "창고 시뮬레이터의 상태 데이터를 해석할 수 없습니다."
    _HISTORY.clear()
    return _report(note=note)


def snapshot():
    """Return one sample per call. No polling thread or command endpoint."""
    if not _LOCK.acquire(timeout=0.5):
        return _report(note="이전 창고 상태 조회가 아직 끝나지 않았습니다.")
    try:
        return _snapshot()
    finally:
        _LOCK.release()
