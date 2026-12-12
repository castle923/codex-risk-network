"""Offline adapters: compare decisions and replay the actual, cost-inclusive fill tape."""
import argparse
import hashlib
import json
import math
from pathlib import Path

from engine import research, signals
from market import SYMBOLS, load_bars

ROOT = Path(__file__).resolve().parent


def fingerprint(symbol, report, bars):
    h = hashlib.sha256()
    for file in ("engine.py", "risk.py", "strategies/CodexBreakout.py", "audit.py"):
        h.update((ROOT / file).read_bytes())
    h.update(json.dumps([symbol, bars, report["params"], report["config"], report["trades"]],
                        sort_keys=True, separators=(",", ":")).encode())
    return h.hexdigest()


def saved(symbol, report, bars):
    path = ROOT / "reports" / (symbol + ("-codex.json" if "reviewTime" in report else ".json"))
    if path.is_file():
        audit = json.loads(path.read_text("utf8"))
        if audit.get("fingerprint") == fingerprint(symbol, report, bars):
            return audit
    return None


def verify(symbol, report, bars):
    import freqtrade
    import pandas as pd
    import vectorbt as vbt
    from strategies.CodexBreakout import CodexBreakout

    config = report["config"]
    frame = pd.DataFrame(bars).rename(columns=dict(o="open", c="close", h="high", l="low", v="volume"))
    frame["date"] = pd.to_datetime(frame.pop("t"), unit="s", utc=True)
    strat = CodexBreakout({"dry_run": True, "timeframe": "4h"})
    strat.params = report["params"]
    strat.stoploss = -config["stopPct"] / 100
    metadata = {"pair": symbol[:-4] + "/USDT"}
    frame = strat.advise_indicators(frame, metadata)
    frame = strat.advise_entry(frame, metadata)
    frame = strat.advise_exit(frame, metadata)
    expected = signals(bars, strat.params)
    diffs = [int((frame[col].astype(bool) != values).sum())
             for col, values in zip(("enter_long", "exit_long"), expected)]

    # Each order has its own row so an intrabar stop can follow an open on the same bar.
    events = [(t[key], sign * t["qty"]) for t in report["trades"]
              for key, sign in (("entry", 1), ("exit", -1))]
    profit, orders, fee = 0.0, 0, 0.0
    if events:
        prices, sizes = zip(*events)
        portfolio = vbt.Portfolio.from_orders(
            pd.Series(prices), size=pd.Series(sizes), fees=config["feeBps"] / 10000,
            init_cash=config["capital"], allow_partial=False, raise_reject=True)
        profit = float(portfolio.total_profit())
        orders = int(portfolio.orders.count())
        fee = float(portfolio.orders.fees.sum())
    good = (not any(diffs) and orders == len(events) and not report["openPosition"]
            and math.isclose(fee, report["test"]["fees"], abs_tol=1e-6)
            and math.isclose(profit, report["test"]["pnl"], abs_tol=1e-6))
    return dict(symbol=symbol, fingerprint=fingerprint(symbol, report, bars), passed=good,
                freqtrade=freqtrade.__version__, vectorbt=vbt.__version__, candles=len(frame),
                entryDiff=diffs[0], exitDiff=diffs[1], fills=orders, pnl=profit, fees=fee)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--symbol", choices=SYMBOLS)
    parser.add_argument("--review", action="store_true", help="Compare the latest approved Codex proposal")
    args = parser.parse_args()
    if args.review and not args.symbol:
        parser.error("--review requires --symbol")
    ok = True
    (ROOT / "reports").mkdir(exist_ok=True)
    for pair in ([args.symbol] if args.symbol else SYMBOLS):
        candles = load_bars(pair)
        if args.review:
            from lab import latest, reviewed_trials
            record = latest(pair)
            if not record or not record["accepted"]:
                parser.error("No approved proposal for this pair")
            trials, _ = reviewed_trials(pair, record["createdAt"])
            report = research(candles, trials=trials)
            if report["selected"] != len(trials) or report["test"] != record["test"]:
                parser.error("Stored result differs from this run")
        else:
            report = research(candles)
        result = verify(pair, report, candles)
        path = ROOT / "reports" / (pair + ("-codex.json" if args.review else ".json"))
        path.write_text(json.dumps(result, indent=2), encoding="utf8")
        print(json.dumps(result), flush=True)
        ok &= result["passed"]
    raise SystemExit(0 if ok else 1)
