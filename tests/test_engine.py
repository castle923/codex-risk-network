"""Deterministic, local-only controls and temporal isolation tests."""
import json
import math
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import BASE_PARAMS, backtest, development, regimes, research, signals
from risk import MAX_ENTRIES, WINDOW, RiskGuard, validate_config


def bar(i, o=100, h=101, l=99, c=100, v=15):
    return dict(t=1_700_000_000 + i * 14400, o=o, h=h, l=l, c=c, v=v)


def market(n=1500):
    prices = [100 + 7 * math.sin(i * 0.13) + i * 0.1 for i in range(n)]
    return [bar(i, c-.1, c+.1, c-.2, c) for i, c in enumerate(prices)]


FREE = dict(feeBps=0, slipBps=0)


class RiskTests(unittest.TestCase):
    def test_invalid_config(self):
        for args in ({"feeBps": -1}, {"slipBps": math.nan}, {"capital": math.inf},
                     {"positionPct": True}, {"stopPct": 0}, {"maxLossPct": "5"},
                     {"positionPct": 110}, {"order": "buy"}, []):
            with self.subTest(args=args), self.assertRaises(ValueError):
                validate_config(args)

    def test_position_budget_fees_slippage_and_no_pyramiding(self):
        g = RiskGuard(dict(positionPct=20, feeBps=10, slipBps=5))
        g.enter(0, bar(0))
        self.assertAlmostEqual(g.cash, 8000)
        self.assertAlmostEqual(g.position.price, 100.05)
        self.assertAlmostEqual(g.position.qty * 100.05 * 1.001, 2000)
        g.enter(1, bar(1))
        self.assertEqual(g.position.index, 0)
        g.protect(2, bar(2), True)
        self.assertAlmostEqual(g.trades[0]["exit"], 99.95)
        self.assertAlmostEqual(g.cash, 8000 + 2000 / 1.001 / 100.05 * 99.95 * .999)
        self.assertAlmostEqual(g.cash - g.capital, g.trades[0]["pnl"])
        self.assertAlmostEqual(g.fees, g.trades[0]["fees"])

    def test_gap_exit_and_permanent_halt(self):
        g = RiskGuard(dict(FREE, positionPct=100, maxLossPct=8))
        g.enter(0, bar(0))
        g.protect(1, bar(1, 80, 95, 79, 90))
        self.assertEqual(g.cash, 8000)
        self.assertEqual(g.trades[-1]["exit"], 80)
        self.assertEqual(g.trades[-1]["reason"], "max_loss")
        self.assertTrue(g.halted)
        g.enter(2, bar(2))
        self.assertIsNone(g.position)

    def test_cash_floor_accounts_for_costs(self):
        g = RiskGuard(dict(positionPct=100, maxLossPct=1, stopPct=10))
        g.enter(0, bar(0))
        g.protect(0, bar(0, l=90))
        self.assertTrue(g.halted)
        self.assertAlmostEqual(g.cash, 9900)
        g = RiskGuard(dict(positionPct=100, maxLossPct=.1))
        g.enter(0, bar(0))
        self.assertTrue(g.halted)
        self.assertEqual(g.cash, g.capital)

    def test_stop_in_entry_bar_and_signal_exit_precedence(self):
        g = RiskGuard(FREE)
        g.enter(0, bar(0))
        g.protect(0, bar(0, l=95))
        self.assertEqual(g.trades[0]["reason"], "stop")
        self.assertEqual(g.trades[0]["exit"], 97)
        self.assertFalse(g.halted)
        g.enter(1, bar(1))
        g.protect(2, bar(2, l=95), True)
        self.assertEqual(g.trades[1]["exit"], 100)

    def test_cap_rolling_window(self):
        g = RiskGuard(FREE)
        for i in range(MAX_ENTRIES):
            g.enter(i, bar(i))
            g.protect(i, bar(i, l=96))
        g.enter(WINDOW-1, bar(WINDOW-1))
        self.assertEqual(g.blocked, 1)
        self.assertIsNone(g.position)
        g.enter(WINDOW, bar(WINDOW))
        self.assertIsNotNone(g.position)


class EngineTests(unittest.TestCase):
    def test_next_open_and_zero_volume(self):
        bars = [bar(0), bar(1, 110, 111, 109, 110), bar(2, 110, 110, 110, 110, 0),
                bar(3, 115, 116, 114, 115)]
        with patch("engine.signals", return_value=([True, False, False, False],
                                                   [False, True, False, False])):
            r = backtest(bars, config=FREE)
        t, = r["trades"]
        self.assertEqual((t["entry"], t["entryIndex"]), (110, 1))
        self.assertEqual((t["exit"], t["exitIndex"]), (115, 3))
        self.assertEqual(r["equity"][0], 10000)

    def test_bad_input(self):
        for bars in ([], [bar(0), bar(0)], [bar(1), bar(0)], [bar(0, v=-1)],
                     [bar(0, l=105)], [bar(0, o=math.inf)], [bar(0, h=math.nan)]):
            with self.subTest(bars=bars), self.assertRaises(ValueError):
                backtest(bars)
        with self.assertRaises(ValueError):
            research(market(299))
        with self.assertRaises(ValueError):
            backtest(market(100), params={"fast": 48})
        with self.assertRaises(ValueError):
            backtest(market(100), start=60, end=60)

    def test_replay_causality(self):
        bars = market(300)
        full = backtest(bars, liquidate=False)
        active = full["trades"][0]["entryIndex"]
        entry, exit_ = signals(bars)
        for n in (1, 46, active+1, 156, 290):
            self.assertEqual(signals(bars[:n]), (entry[:n], exit_[:n]))
            replay = backtest(bars[:n], liquidate=False)
            self.assertEqual(full["equity"][:n], replay["equity"])
            if n == active+1:
                self.assertIsNotNone(replay["openPosition"])
                self.assertEqual(replay["trades"], [])

    def test_holdout_never_affects_selection_and_failures_revert(self):
        bars = market()
        original = research(bars)
        self.assertEqual(original["split"], [900, 1200])
        bars[1200:] = [bar(i) for i in range(1200, len(bars))]
        changed = research(bars)
        for k in ("selected", "candidates", "params", "stress", "regimes"):
            self.assertEqual(original[k], changed[k])
        self.assertNotEqual(original["test"], changed["test"])
        parent = original["candidates"][0]
        self.assertEqual(parent["params"], BASE_PARAMS)
        saw_rejection = False
        for trial in original["candidates"][1:]:
            self.assertEqual(sum(parent["params"][k] != trial["params"][k] for k in BASE_PARAMS), 1)
            if trial["accepted"]:
                self.assertGreater(trial["validation"]["returnPct"], parent["validation"]["returnPct"])
                parent = trial
            else:
                saw_rejection = True
        self.assertTrue(saw_rejection)
        self.assertEqual(parent["params"], original["params"])
        self.assertAlmostEqual(sum(t["pnl"] for t in original["trades"]), original["test"]["pnl"])
        self.assertEqual(len(original["equity"]), 300)
        json.dumps(original, allow_nan=False)

    def test_development_only_and_custom_trials(self):
        bars = market(1501)
        proposals = (("test", "fast", 7), ("test2", "breakout", 17))
        r = research(bars, trials=proposals)
        a, b = r["split"]
        dev = development(bars[:b], cut=a, trials=proposals)
        self.assertEqual({k: r[k] for k in dev}, dev)
        self.assertNotIn("test", dev)
        self.assertEqual(len(dev["candidates"]), 3)
        self.assertEqual(dev["candidates"][1]["params"]["fast"], 7)
        self.assertEqual(len(development(bars[:b], trials=())["candidates"]), 1)
        self.assertEqual(dev["regimes"], regimes(bars[:a], dev["params"], dev["config"]))
        self.assertEqual(len(dev["regimes"]), 3)
        for window in dev["regimes"]:
            self.assertLess(window["toTime"], bars[a]["t"])
            self.assertEqual(window["toTime"] - window["fromTime"], 179 * 14400)
            self.assertGreaterEqual(window["volatilityPct"], 0)

    def test_no_qualifying_candidate(self):
        r = research([bar(i) for i in range(500)])
        self.assertFalse(r["qualified"])
        self.assertFalse(any(c["accepted"] for c in r["candidates"]))
        self.assertEqual(r["test"]["trades"], 0)
        self.assertFalse(all(c["passed"] for c in r["checks"]))

    def test_excessive_trades_disqualify_even_if_under_loss_limit(self):
        bars = [bar(i, l=96) for i in range(500)]
        with patch("engine.signals", side_effect=lambda series, p: ([True]*len(series), [False]*len(series))):
            r = research(bars, dict(FREE, positionPct=1))
        self.assertFalse(r["qualified"])
        self.assertFalse(r["test"]["halted"])
        self.assertTrue(r["test"]["overtrading"])
        self.assertEqual(r["test"]["trades"], MAX_ENTRIES)
        self.assertFalse(any(c["accepted"] for c in r["candidates"]))


if __name__ == "__main__":
    unittest.main()
