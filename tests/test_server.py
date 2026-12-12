import json
from http.client import HTTPConnection
import threading
import unittest
from unittest.mock import patch

import lab
from engine import backtest
from server import Handler, HOST, ThreadingHTTPServer, SYMBOLS, calculate, series


class DashboardTests(unittest.TestCase):
    def test_archived_results_and_default_settings(self):
        for symbol in SYMBOLS:
            report = calculate({"symbol": symbol})
            self.assertEqual(len(report["candidates"]), 7)
            self.assertEqual(len(report["funding"]), 1095)
            self.assertTrue(report["audit"]["passed"])
            self.assertEqual(report["audit"]["fills"], report["test"]["trades"] * 2)
            self.assertAlmostEqual(report["audit"]["pnl"], report["test"]["pnl"])
            self.assertEqual(report["bars"], 8766)
            self.assertEqual(len(report["equity"]), 1754)

    def test_changed_settings_clear_audit(self):
        data = dict(symbol="BTCUSDT", config={"feeBps": 20})
        self.assertIsNone(calculate(data)["audit"])
        self.assertNotEqual(calculate(data)["test"], calculate({"symbol": "BTCUSDT"})["test"])

    def test_replay_matches_prefix(self):
        symbol = "BTCUSDT"
        r = calculate(dict(symbol=symbol))
        b = r["split"][1]
        for n in (1, 2, 63, 570, 1754):
            actual = calculate(dict(symbol=symbol, step=n), replay=True)
            expected = backtest(series(symbol)[:b+n], r["params"], r["config"], start=b, liquidate=False)
            self.assertEqual(actual["equity"], expected["equity"])
            self.assertEqual(actual["metrics"], expected["metrics"])
            self.assertTrue(all(t["exitTime"] <= actual["t"] for t in actual["trades"]))
        for n in (-1, 0, 1755, 2.2, True):
            with self.assertRaises(ValueError):
                calculate(dict(symbol=symbol, step=n), replay=True)

    def test_project_review(self):
        symbol = "BTCUSDT"
        record = json.loads((lab.ROOT / "results" / symbol / "2026-12-12T175243.906544Z.json").read_bytes())
        with patch.object(lab, "latest", return_value=record):
            request = dict(symbol=symbol, reviewTime=record["createdAt"])
            r = calculate(request)
            self.assertEqual(r["selected"], 7)
            self.assertEqual(r["test"], record["test"])
            self.assertEqual(r["params"]["breakout"], 30)
            self.assertEqual(calculate(dict(request, step=250), replay=True)["equity"], r["equity"][:250])
            with self.assertRaises(ValueError):
                calculate(dict(request, config={"capital": 2000}))
            with self.assertRaises(ValueError):
                calculate(dict(request, reviewTime="0"*27))

    def test_local_surface(self):
        with ThreadingHTTPServer((HOST, 0), Handler) as http:
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            try:
                def send(path, body=None, headers=None):
                    con = HTTPConnection(HOST, http.server_port, timeout=5)
                    con.request("GET" if body is None else "POST", path, body,
                                {"Content-Type": "application/json", **(headers or {})})
                    res = con.getresponse()
                    res.read()
                    con.close()
                    return res.status
                self.assertEqual(send("/"), 200)
                self.assertEqual(send("/api/market"), 200)
                self.assertEqual(send("/api/review/BTCUSDT"), 200)
                self.assertEqual(send("/api/research", '{"symbol":"BTCUSDT"}'), 200)
                self.assertEqual(send("/api/replay", '{"symbol":"BTCUSDT","step":50}'), 200)
                self.assertEqual(send("/api/research", '{"symbol":"BTCUSDT","config":{"capital":-1}}'), 400)
                self.assertEqual(send("/api/research", '{"symbol":"BTCUSDT","config":{"slipBps":NaN}}'), 400)
                self.assertEqual(send("/api/research", "{}", {"Origin":"https://example.org"}), 403)
                self.assertEqual(send("/", headers={"Host":"example.org"}), 403)
                for path in ("/api/run", "/api/order", "/.venv", "/data/manifest.json", "/../lab.py"):
                    self.assertEqual(send(path), 404)
            finally:
                http.shutdown()
                thread.join()
