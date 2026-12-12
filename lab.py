"""모의 전략 개발과 독립 검토. 명시적 run 명령만 Codex CLI를 시작한다."""

import argparse
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from engine import TRIALS, backtest, development, research
from market import SYMBOLS, load_bars
from risk import DEFAULTS


ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "results"
OPTIONS = dict(fast=[6, 10, 14, 16], slow=[36, 60, 84, 96],
               breakout=[9, 18, 30, 36], volPct=[2, 4, 5, 6], exit=[8, 10, 16, 18])
ROLES = dict(researcher="전략 연구자", critic="독립 반론 검토자", risk="위험 검토자")
FIELDS = {"symbol", "rule", "researcher", "critic", "risk", "accepted", "createdAt", "test"}
STAMP = "%Y-%m-%dT%H:%M:%S.%fZ"


def _text(value, limit=280):
    if (not isinstance(value, str) or not 10 <= len(value.strip()) <= limit
            or len(value) > limit or not value.isprintable() or "<" in value or ">" in value
            or not re.search("[가-힣]", value)):
        raise ValueError("검토 의견은 꺾쇠 없는 한국어 한 줄로 작성해야 합니다.")
    return value.strip()


def _review(role, obj):
    expected = {"key", "value", "comment"} if role == "researcher" else {"approve", "comment"}
    if not isinstance(obj, dict) or obj.keys() != expected:
        raise ValueError("역할별 응답 형식이 잘못되었습니다.")
    if role == "researcher":
        k, v = obj["key"], obj["value"]
        if not isinstance(k, str) or k not in OPTIONS or type(v) is not int or v not in OPTIONS[k]:
            raise ValueError("허용된 전략 변경 한 가지만 제안할 수 있습니다.")
    elif type(obj["approve"]) is not bool:
        raise ValueError("검토 판정은 참 또는 거짓이어야 합니다.")
    return dict(obj, comment=_text(obj["comment"]))


def _valid(record, symbol):
    if (symbol not in SYMBOLS or not isinstance(record, dict) or record.keys() != FIELDS or record["symbol"] != symbol
            or type(record["accepted"]) is not bool or not isinstance(record["createdAt"], str)):
        return False
    date = datetime.strptime(record["createdAt"], STAMP)
    if date.strftime(STAMP) != record["createdAt"]:
        return False
    for field in ("rule", *ROLES):
        _text(record[field], 300)
    if (not record["rule"].endswith(" · 탐색용")
            or any(not record[field].startswith(("동의 · ", "반려 · ")) for field in ("critic", "risk"))
            or record["accepted"] != (" · 변경 채택 · " in record["rule"])
            or (record["accepted"] and any(record[k].startswith("반려") for k in ("critic", "risk")))):
        return False
    m = record["test"]
    flags = ("open", "halted", "overtrading")
    counts = ("blocked", "trades")
    numbers = ("pnl", "returnPct", "fees", "drawdownPct", "winPct")
    return (isinstance(m, dict) and m.keys() == {*flags, *counts, *numbers}
            and all(type(m[k]) is bool for k in flags)
            and all(type(m[k]) is int and 0 <= m[k] <= 10000 for k in counts)
            and all(type(m[k]) in (int, float) and -1e20 < m[k] < 1e20 for k in numbers)
            and m["overtrading"] == (m["blocked"] > 0) and m["fees"] >= 0
            and 0 <= m["drawdownPct"] <= 100 and 0 <= m["winPct"] <= 100
            and math.isclose(m["returnPct"], m["pnl"] * 100 / DEFAULTS["capital"], abs_tol=1e-8))


def latest(symbol):
    """HTTP 읽기 전용 진입점. 해당 심볼의 검증된 최신 요약만 반환한다."""
    if symbol not in SYMBOLS:
        return None
    for path in sorted((RESULTS / symbol).glob("*.json"), reverse=True):
        try:
            if path.is_symlink() or path.stat().st_size > 8192:
                continue
            record = json.loads(path.read_bytes())
            if (_valid(record, symbol)
                    and path.stem == record["createdAt"].replace(":", "")):
                return record
        except (ValueError, OSError, RecursionError):
            continue
    return None


def reviewed_trials(symbol, created_at):
    """Only replay a still-current, approved proposal from the fixed parameter grid."""
    record = latest(symbol)
    if not record or not record["accepted"] or created_at != record["createdAt"]:
        raise ValueError("최신 검토를 다시 확인하세요.")
    match = re.fullmatch(r"([A-Za-z]+) \d+ → (\d+) · 변경 채택 · 탐색용", record["rule"])
    if not match:
        raise ValueError("규칙을 확인하세요.")
    key, value = match.group(1), int(match.group(2))
    if value not in OPTIONS.get(key, ()):
        raise ValueError("알 수 없는 변경입니다.")
    return (*TRIALS, ("Codex 제안", key, value)), record


def _ask(role, payload, default_effort):
    exe = shutil.which("codex")
    if not exe:
        raise RuntimeError("Codex CLI를 찾을 수 없습니다. 설치와 PATH를 확인하세요.")
    print(f"{ROLES[role]}에게 개발 통계만 전달합니다.", file=sys.stderr, flush=True)
    skill = (ROOT / ".agents/skills/alpha-research/SKILL.md").read_text("utf8")
    instructions = (ROOT / ".codex/agents" / f"alpha-{role}.toml").read_text("utf8")
    if default_effort:
        instructions = "\n".join(line for line in instructions.splitlines()
                                 if not line.startswith("model_reasoning_effort"))
    fields = dict(comment={"type": "string"})
    if role == "researcher":
        fields.update(key={"type": "string", "enum": list(OPTIONS)}, value={"type": "integer"})
    else:
        fields.update(approve={"type": "boolean"})
    schema = dict(type="object", properties=fields, required=list(fields), additionalProperties=False)
    # Separate sessions. No project files, previous decisions or raw bars in the working directory.
    prompt = ("다음 alpha-research 스킬과 역할 정의를 적용해 요청한 JSON만 반환하세요.\n"
              + skill + "\n" + instructions + "\n개발 통계\n"
              + json.dumps(payload, ensure_ascii=False, allow_nan=False))
    with tempfile.TemporaryDirectory(prefix="alpha-review-") as folder:
        spec, output = Path(folder) / "schema.json", Path(folder) / "answer.json"
        spec.write_text(json.dumps(schema), encoding="utf8")
        command = [exe, "exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only",
                   "--output-schema", str(spec), "--output-last-message", str(output)]
        if not default_effort:
            command += ["-c", 'model_reasoning_effort="xhigh"']
        proc = subprocess.run(command + ["-"], cwd=folder, input=prompt.encode("utf8"),
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=900)
        if proc.returncode or not output.is_file():
            raise RuntimeError(f"{ROLES[role]} 호출 실패. Codex CLI 상태와 모델 지원을 확인하세요. "
                               "xhigh 미지원 모델은 run 명령에 --default-effort를 추가하세요.")
        if output.stat().st_size > 4096:
            raise ValueError("Codex 응답 크기 제한을 초과했습니다.")
        return json.loads(output.read_bytes())


def _develop(symbol, bars):
    cut = len(bars) * 3 // 5
    dev = bars[:len(bars) * 4 // 5]
    baseline = development(dev, cut=cut)
    return dev, dict(symbol=symbol, developmentBars=len(dev), options=OPTIONS, **baseline)


def develop(symbol):
    return _develop(symbol, load_bars(symbol))[1]


def _compare(dev, baseline, proposal):
    cut = baseline["cut"]
    trials = (*TRIALS, ("Codex 제안", proposal["key"], proposal["value"]))
    candidate = development(dev, cut=cut, trials=trials)["candidates"][-1]
    stress = backtest(dev, candidate["params"], baseline["stressConfig"], start=cut)["metrics"]
    previous = baseline["candidates"][baseline["selected"]]
    # Give reviewers the same numeric evidence without the selector's verdict or the
    # researcher's justification. An unsuccessful trial's own stress is tested above.
    evidence = dict(symbol=baseline["symbol"], previous=previous, proposal=candidate,
                    config=baseline["config"], stressConfig=baseline["stressConfig"],
                    previousStress=baseline["stress"], proposalStress=stress)
    return trials, evidence


def _decide(evidence, critic, risk):
    proposed, stress = evidence["proposal"], evidence["proposalStress"]
    failures = []
    if not proposed["accepted"]:
        failures.append(proposed["reason"])
    if (stress["returnPct"] <= 0 or stress["overtrading"] or stress["halted"]
            or stress["open"] or stress["trades"] < 2):
        failures.append("비용 스트레스 탈락")
    if not critic["approve"]:
        failures.append("반론 검토 반려")
    if not risk["approve"]:
        failures.append("위험 검토 반려")
    return failures


def run(symbol, default_effort=False, *, reviewer=None):
    """Use only development data until both independent reviews and the decision are frozen."""
    ask = reviewer or _ask
    bars = load_bars(symbol)
    dev, baseline = _develop(symbol, bars)
    proposal = _review("researcher", ask("researcher", baseline, default_effort))
    trials, evidence = _compare(dev, baseline, proposal)
    independent = evidence.copy()
    for candidate in ("previous", "proposal"):
        independent[candidate] = {k: v for k, v in evidence[candidate].items()
                                  if k not in ("accepted", "reason")}
    critic = _review("critic", ask("critic", independent, default_effort))
    risk = _review("risk", ask("risk", independent, default_effort))
    failures = _decide(evidence, critic, risk)
    accepted = not failures
    frozen = evidence["proposal"] if accepted else evidence["previous"]
    # This is the only run over the final period. Its result cannot revise the decision.
    result = research(bars, trials=trials if accepted else TRIALS)
    if result["params"] != frozen["params"] or result["config"] != DEFAULTS:
        raise RuntimeError("확정한 전략 또는 위험 설정과 평가 결과가 다릅니다.")
    status = "변경 채택" if accepted else "기존 후보 유지 · " + ", ".join(failures)
    if not result["qualified"]:
        status += " · 적격 후보 없음"

    def opinion(review):
        return ("동의 · " if review["approve"] else "반려 · ") + review["comment"]

    record = dict(symbol=symbol, rule=f"{evidence['proposal']['rule']} · {status} · 탐색용",
                  researcher=proposal["comment"], critic=opinion(critic), risk=opinion(risk),
                  accepted=accepted, createdAt=datetime.now(timezone.utc).strftime(STAMP),
                  test=result["test"])
    if not _valid(record, symbol):
        raise ValueError("연구 결과 형식을 확인하세요.")
    folder = RESULTS / symbol
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / (record["createdAt"].replace(":", "") + ".json")
    with path.open("x", encoding="utf8") as out:
        json.dump(record, out, ensure_ascii=False, allow_nan=False, indent=2)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("develop", "run"))
    parser.add_argument("symbol", nargs="?", choices=SYMBOLS)
    parser.add_argument("--default-effort", action="store_true", help="모델의 기본 추론 강도 사용")
    args = parser.parse_args()
    symbol = args.symbol
    if args.command == "run":
        print("Codex 역할 3개에 개발 통계를 전달하며 계정 사용량이 발생할 수 있습니다.\n"
              "과거 모의 연구 전용입니다. 이전에 본 최종 구간의 재평가는 탐색용입니다.", file=sys.stderr)
        if not symbol:
            print("  ".join(f"{i}. {s}" for i, s in enumerate(SYMBOLS, 1)))
            choice = input("연구할 종목 번호를 입력하세요. 빈 입력은 취소합니다. ").strip()
            if not choice:
                return
            if choice not in [str(i) for i in range(1, len(SYMBOLS) + 1)]:
                raise ValueError("목록의 종목 번호를 입력하세요.")
            symbol = SYMBOLS[int(choice) - 1]
        report = run(symbol, args.default_effort)
        print(f"최종 평가 완료 · results/{symbol}/ · 모의 연구", file=sys.stderr)
    else:
        report = develop(symbol or SYMBOLS[0])
    print(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        raise SystemExit(f"연구 중단 · {exc}") from None
