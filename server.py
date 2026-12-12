"""Loopback-only web console. No broker, credential handling, or shell endpoint."""
import argparse
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import webbrowser
from urllib.request import urlopen

from audit import saved
from engine import backtest, research
from funding import load_funding
from market import SYMBOLS, load_bars
from risk import BOUNDS, DEFAULTS, validate_config
import risk_agent
import risk_review
import warehouse_source

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
HOST = "127.0.0.1"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
         ".woff2": "font/woff2", ".svg": "image/svg+xml"}
ASSETS = {"/" + path.relative_to(PUBLIC).as_posix(): path for path in PUBLIC.rglob("*")
          if path.suffix in TYPES and path.is_file() and not path.is_symlink()}
ASSETS["/"] = PUBLIC / "index.html"
ASSETS["/alpha"] = PUBLIC / "alpha.html"


def evaluate_network(payload):
    if not isinstance(payload, dict):
        raise ValueError("위험 네트워크의 입력 형식을 확인하세요.")
    mode = payload.get("mode")
    if mode == "demo":
        data = risk_agent.demo(payload.get("step", 30))
    elif mode == "warehouse":
        data = warehouse_source.snapshot()
    elif mode == "simulation":
        if "value" not in payload:
            raise ValueError("가상 측정값을 지정하세요.")
        report = risk_agent.simulate(payload.get("data"), payload.get("node"), payload["value"])
        return {"report": report, "review": None, "mode": mode}
    elif mode in ("import", "custom"):
        data = payload.get("data")
        if not isinstance(data, dict):
            raise ValueError("보고서 형식을 확인하세요.")
        if mode == "custom":
            data = dict(data, source="custom", status="manual", note="사용자가 지정한 측정값과 기준")
    else:
        raise ValueError("데이터 출처를 선택하세요.")
    report = risk_agent.assess(data)
    return {"report": report, "review": risk_review.latest(report), "mode": mode}


@lru_cache(maxsize=6)
def series(symbol):
    if symbol not in SYMBOLS:
        raise ValueError("미지원 종목입니다.")
    return load_bars(symbol)


def market():
    quotes = []
    for symbol in SYMBOLS:
        bars = series(symbol)
        quotes.append(dict(symbol=symbol, last=bars[-1]["c"], t=bars[-1]["t"],
                           dayPct=(bars[-1]["c"] / bars[-7]["c"] - 1) * 100,
                           candles=[[b[k] for k in "tohlcv"] for b in bars[-84:]]))
    return dict(quotes=quotes, defaults=DEFAULTS, bounds=BOUNDS)


@lru_cache(maxsize=12)
def analyze(symbol, settings, review_time=None):
    bars = series(symbol)
    if review_time:
        from lab import reviewed_trials
        trials, record = reviewed_trials(symbol, review_time)
        outcome = research(bars, trials=trials)
        if (dict(settings) != DEFAULTS or outcome["selected"] != len(trials)
                or outcome["test"] != record["test"]):
            raise ValueError("저장된 결과와 재현 결과가 다릅니다.")
        outcome["reviewTime"] = review_time
    else:
        outcome = research(bars, dict(settings))
    a, b = outcome["split"]
    funding = load_funding(symbol)
    market_close = [bar["c"] for bar in bars]
    return dict(**outcome, symbol=symbol, bars=len(bars), audit=saved(symbol, outcome, bars),
                times=[bars[i]["t"] for i in (0, a, b, -1)], close=market_close,
                funding=[[f["t"], f["rate"]] for f in funding])


def calculate(payload, replay=False):
    if not isinstance(payload, dict) or set(payload) - {"symbol", "config", "step", "reviewTime"}:
        raise ValueError("잘못된 요청입니다.")
    symbol = payload.get("symbol")
    if symbol not in SYMBOLS:
        raise ValueError("종목을 확인하세요.")
    cfg = validate_config(payload.get("config"))
    stamp = payload.get("reviewTime")
    if stamp is not None and (not isinstance(stamp, str) or len(stamp) != 27):
        raise ValueError("검토 시각 오류")
    report = analyze(symbol, tuple(sorted(cfg.items())), stamp)
    if replay:
        count = payload.get("step")
        b = report["split"][1]
        if type(count) is not int or not 1 <= count <= report["bars"] - b:
            raise ValueError("모의 재생 범위를 확인하세요.")
        # Warm up indicators using earlier history. Never pass a future price to the replay.
        bars = series(symbol)[max(0, b - 100):b + count]
        snap = backtest(bars, report["params"], cfg, start=len(bars)-count, liquidate=False)
        return dict(**snap, step=count, t=bars[-1]["t"], close=bars[-1]["c"])
    return report


class Handler(BaseHTTPRequestHandler):
    def respond(self, code, body, mime="application/json; charset=utf-8"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        host = self.headers.get("Host")
        return (host == f"{HOST}:{self.server.server_port}"
                and self.headers.get("Origin", f"http://{host}") == f"http://{host}")

    def do_GET(self):
        if not self.allowed():
            return self.respond(403, {})
        path = self.path.split("?")[0]
        if path == "/api/health":
            return self.respond(200, {"app": "codex-alpha", "mode": "risk-network", "version": 2, "interactive": True})
        if path in ASSETS:
            file = ASSETS[path]
            return self.respond(200, file.read_bytes(), TYPES[file.suffix])
        try:
            if path == "/api/market":
                return self.respond(200, market())
            if path.startswith("/api/review/") and path.split("/")[-1] in SYMBOLS:
                from lab import latest
                return self.respond(200, latest(path.split("/")[-1]))
        except (ValueError, OSError, ImportError, KeyError):
            return self.respond(422, {"error": "로컬 데이터 또는 검토 기록을 확인하세요."})
        return self.respond(404, {})

    def do_POST(self):
        if not self.allowed():
            return self.respond(403, {})
        if self.path not in ("/api/research", "/api/replay", "/api/risk"):
            return self.respond(404, {})
        if self.headers.get_content_type() != "application/json":
            return self.respond(415, {})
        try:
            length = int(self.headers.get("Content-Length", 0))
            maximum = 512 * 1024 if self.path == "/api/risk" else 2048
            if not 1 <= length <= maximum:
                return self.respond(413, {})
            data = json.loads(self.rfile.read(length))
            if self.path == "/api/risk":
                try:
                    return self.respond(200, evaluate_network(data))
                except ValueError as exc:
                    return self.respond(400, {"error": str(exc)})
            self.respond(200, calculate(data, self.path == "/api/replay"))
        except (ValueError, TypeError, KeyError, RecursionError):
            self.respond(400, {"error": "입력값이나 데이터 검증에 실패했습니다. 설정 범위를 확인하세요."})
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            return
        except OSError:
            self.respond(422, {"error": "시세 파일을 찾을 수 없습니다."})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=47835)
    p.add_argument("--open", action="store_true")
    opts = p.parse_args()
    address = f"http://{HOST}:{opts.port}/"
    try:
        server = ThreadingHTTPServer((HOST, opts.port), Handler)
    except OSError:
        if opts.open:
            with urlopen(address + "api/health", timeout=2) as response:
                info = json.load(response)
                if info.get("app") == "codex-alpha" and info.get("mode") == "risk-network":
                    webbrowser.open(address)
                    sys.exit(0)
        raise
    with server:
        print(f"Codex Risk Network | Local analysis | {address}", flush=True)
        if opts.open:
            webbrowser.open(address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
