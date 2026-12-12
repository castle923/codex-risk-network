"""Optional, human-initiated review of a fixed seven-node dashboard snapshot."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from risk_agent import assess


ROOT = Path(__file__).resolve().parent
REVIEWS = ROOT / "results" / "risk-reviews"
IDS = tuple(range(1, 8))
STAMP = "%Y-%m-%dT%H:%M:%S.%fZ"


def _require(condition):
    if not condition:
        raise ValueError("보고서 또는 검토 응답의 형식과 범위를 확인하세요.")


def _number(value):
    # assess already enforces the numeric limits. JSON in a browser serializes 2.0 as 2.
    return int(value) if value is not None and value == int(value) else value


def _snapshot(report):
    """Only the second return value can be used as model input."""
    verified = assess(report)
    _require("source" in report)
    nodes, payload = [], []
    for raw, node in zip(sorted(report["nodes"], key=lambda n: n["id"]), verified["nodes"]):
        _require(raw.get("severity") == node["severity"] and "score" in raw
                 and type(raw["score"]) is not bool and raw["score"] == node["score"])
        public = dict(id=node["id"], severity=node["severity"], score=node["score"],
                      dependsOn=node["dependsOn"], history=[_number(v) for v in node["history"]])
        for key in ("value", "warn", "critical"):
            public[key] = _number(node[key])
        payload.append(public)
        private = {k: node[k] for k in ("name", "metric", "unit", "detail", "action")}
        nodes.append({**public, **private})
    identity = {k: verified[k] for k in ("source", "name", "status")}
    canonical = json.dumps(dict(identity, nodes=nodes), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf8")).hexdigest(), payload


def fingerprint(report):
    return _snapshot(report)[0]


def _text(text, limit):
    _require(isinstance(text, str) and 1 <= len(text) <= limit and text.isprintable()
             and re.search("[가-힣]", text) and not re.search(r"[<>`]|://|www\.", text, re.I))
    return text.strip()


def _answer(data):
    _require(isinstance(data, dict) and data.keys() == {"summary", "advice"})
    advice = []
    _require(type(data["advice"]) is list and len(data["advice"]) == 7)
    for item in data["advice"]:
        _require(isinstance(item, dict) and item.keys() == {"id", "comment"}
                 and type(item["id"]) is int)
        advice.append(dict(id=item["id"], comment=_text(item["comment"], 180)))
    advice.sort(key=lambda item: item["id"])
    _require(tuple(item["id"] for item in advice) == IDS)
    return dict(summary=_text(data["summary"], 240), advice=advice)


def _read(path, limit):
    _require(path.suffix.lower() == ".json" and not path.is_symlink() and path.is_file())
    with path.open("rb") as stream:
        contents = stream.read(limit + 1)
    _require(len(contents) <= limit)
    return json.loads(contents.decode("utf-8-sig"))


def latest(report):
    """Local lookup only. Never invokes Codex, creates files or accepts a path from HTTP."""
    try:
        key = fingerprint(report)
        directory = REVIEWS / key
        if not directory.is_dir() or directory.is_symlink():
            return None
        for path in sorted(directory.glob("*.json"), reverse=True):
            try:
                data = _read(path, 16384)
                _require(isinstance(data, dict) and data.pop("fingerprint", None) == key)
                stamp = data.pop("createdAt", None)
                _require(isinstance(stamp, str) and path.stem == stamp.replace(":", ""))
                _require(datetime.strptime(stamp, STAMP).strftime(STAMP) == stamp)
                return dict(fingerprint=key, createdAt=stamp, **_answer(data))
            except (ValueError, OSError, RecursionError):
                continue
    except (ValueError, OSError, ArithmeticError):
        pass
    return None


def _schema(**properties):
    return dict(type="object", properties=properties, required=list(properties),
                additionalProperties=False)


def _ask(payload):
    executable = shutil.which("codex")
    if not executable:
        raise RuntimeError("Codex CLI 설치와 PATH를 확인하세요.")
    text = {"type": "string"}
    item = _schema(id={"type": "integer", "enum": list(IDS)}, comment=text)
    schema = _schema(summary=text, advice={"type": "array", "items": item})
    role = (ROOT / ".codex/agents/operations-risk.toml").read_text("utf8")
    skill = (ROOT / ".agents/skills/risk-review/SKILL.md").read_text("utf8")
    prompt = "\n".join([role, skill, "아래 수치만 검토하고 JSON만 반환하세요.", payload])
    with tempfile.TemporaryDirectory(prefix="ops-review-") as cwd:
        spec, result = Path(cwd) / "schema.json", Path(cwd) / "answer.json"
        spec.write_text(json.dumps(schema), encoding="utf8")
        command = [executable, "exec", "--ephemeral", "--sandbox", "read-only",
                   "--skip-git-repo-check", "--output-schema", str(spec),
                   "--output-last-message", str(result), "-"]
        proc = subprocess.run(command, cwd=cwd, input=prompt.encode("utf8"), timeout=300,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if proc.returncode or not result.is_file():
            raise RuntimeError("검토에 실패했습니다. Codex CLI 로그인과 모델 연결을 확인하세요.")
        return _answer(_read(result, 16384))


def main():
    parser = argparse.ArgumentParser(description="위험 네트워크의 익명 수치 검토")
    parser.add_argument("report", nargs="?")
    raw = parser.parse_args().report or input("내보낸 보고서 JSON 경로를 입력하거나 파일을 끌어 놓으세요.\n")
    raw = raw.strip().strip('"')
    if not raw:
        return
    key, nodes = _snapshot(_read(Path(raw), 512 * 1024))
    payload = json.dumps(nodes, allow_nan=False)
    print("Codex CLI에 보낼 노드 번호, 의존 관계, 등급과 수치입니다.\n" + payload)
    print("보고서 이름과 설명은 제외합니다. 계정 사용량이 발생할 수 있습니다.")
    if input("위 자료를 Codex에 전송하려면 YES를 입력하세요. 그 외 입력은 취소합니다. ").strip() != "YES":
        print("전송을 취소했습니다.")
        return
    answer = _ask(payload)
    now = datetime.now(timezone.utc).strftime(STAMP)
    record = dict(fingerprint=key, createdAt=now, **answer)
    folder = REVIEWS / key
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / (now.replace(":", "") + ".json")
    with path.open("x", encoding="utf8") as out:
        json.dump(record, out, ensure_ascii=False, indent=2)
    print(answer["summary"])
    for item in answer["advice"]:
        print(f"{item['id']:02}  {item['comment']}")
    print("저장 완료 ·", path)


if __name__ == "__main__":
    try:
        main()
    except (OSError, EOFError, subprocess.TimeoutExpired, RecursionError, ArithmeticError):
        raise SystemExit("보고서 경로와 파일 상태, Codex CLI 응답 시간을 확인하세요.") from None
    except (ValueError, RuntimeError) as error:
        raise SystemExit(f"검토 중단 · {error}") from None
