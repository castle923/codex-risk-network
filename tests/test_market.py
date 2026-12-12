"""Offline regression checks for Binance conversion, integrity and cache behavior."""

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import funding
import market


def make_zip(symbol, month):
    scale = 1_000_000 if month >= "2025-01" else 1_000
    times = range(*market._month_bounds(month), market.STEP)
    raw = "".join(f"{t*scale},3,4,2,2.5,123,{(t+market.STEP)*scale-1},1,1,1,1,0\n"
                  for t in times)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr(f"{symbol}-4h-{month}.csv", raw)
    return buf.getvalue()


class MarketTest(unittest.TestCase):
    def test_bundled_data_and_manifest(self):
        manifest = json.loads((market.DATA / "manifest.json").read_text())
        self.assertEqual(list(manifest["symbols"]), list(market.SYMBOLS))
        for symbol in market.SYMBOLS:
            with self.subTest(symbol=symbol):
                bars = market.load_bars(symbol)
                self.assertEqual(len(bars), 8766)
                self.assertEqual(bars[0]["t"], 1640995200)
                self.assertEqual(bars[-1]["t"], 1767225600 - 14400)
                self.assertEqual(set(bars[0]), set("tohlcv"))
                archives = manifest["symbols"][symbol]["archives"]
                self.assertEqual([a["month"] for a in archives], list(market.MONTHS))
                self.assertEqual(sum(a["rows"] for a in archives), len(bars))
                for item in archives:
                    self.assertRegex(item["sha256"], r"^[a-f0-9]{64}$")

    def test_bad_ohlcv_and_time_grid(self):
        header = b"t,o,h,l,c,v\n"
        good = b"0,1,2,1,2,0\n"
        for bad in [good * 2, b"", b"14400,1,2,1,2,0\n", b"0,1,2,1,3,0\n",
                    b"0,1,2,1,2,-1\n", b"0,1,2,1,2,nan\n", b"0,1,inf,1,2,1\n",
                    b"0,1,2,0,2,1\n"]:
            with self.subTest(row=bad), self.assertRaises(ValueError):
                market._parse(header + bad, 0, market.STEP)
        with self.assertRaises(ValueError):
            market.load_bars("../BTCUSDT")

    def test_units_cache_and_bad_checksum(self):
        with tempfile.TemporaryDirectory() as root, patch.object(market, "DATA", Path(root)):
            cache = Path(root) / "cache"
            cache.mkdir()
            for month in ("2024-02", "2024-12", "2025-01"):
                name = f"BTCUSDT-4h-{month}.zip"
                raw = make_zip("BTCUSDT", month)
                checksum = f"{market._sha(raw)}  {name}".encode()
                with patch.object(market, "_fetch", side_effect=[checksum, raw]):
                    bars, _ = market._month("BTCUSDT", month, False)
                start, end = market._month_bounds(month)
                self.assertEqual([b["t"] for b in bars], list(range(start, end, market.STEP)))
                with patch.object(market, "_fetch", side_effect=AssertionError("network")):
                    self.assertEqual(market._month("BTCUSDT", month, False)[0], bars)
                mismatch = f"{'0'*64}  {name}".encode()
                with patch.object(market, "_fetch", side_effect=[mismatch, raw]):
                    with self.assertRaisesRegex(ValueError, "SHA-256"):
                        market._month("BTCUSDT", month, True)
                self.assertEqual((cache / name).read_bytes(), raw)

    def test_incomplete_update_preserves_previous_files(self):
        with tempfile.TemporaryDirectory() as root, patch.object(market, "DATA", Path(root)):
            path = Path(root) / "manifest.json"
            path.write_bytes(b"old manifest")
            with patch.object(market, "SYMBOLS", ("BTCUSDT",)), \
                    patch.object(market, "MONTHS", ("2025-01",)), \
                    patch.object(market, "_fetch", side_effect=OSError("unavailable")), \
                    patch("builtins.print"), self.assertRaises(RuntimeError):
                market.update()
            self.assertEqual(path.read_bytes(), b"old manifest")


class FundingTest(unittest.TestCase):
    def test_2025_benchmark_offline(self):
        with patch.object(market, "_fetch", side_effect=AssertionError("network")):
            for symbol in market.SYMBOLS:
                with self.subTest(symbol=symbol):
                    rows = funding.load_funding(symbol)
                    self.assertEqual(len(rows), 1095)
                    self.assertEqual({r["hours"] for r in rows}, {8})
                    self.assertEqual([r["t"] for r in rows],
                                     list(range(1735689600, 1767225600, 8 * 3600)))
            self.assertEqual(funding.load_funding("BTCUSDT")[0]["rate"], 0.0001)
            self.assertEqual(funding.load_funding("SOLUSDT")[0]["rate"], -0.00005587)
            self.assertEqual(funding.load_funding("BNBUSDT")[0]["rate"], 0.0)
            with self.assertRaises(ValueError):
                funding.load_funding("../ETHUSDT")

    def test_reject_malformed_funding(self):
        header = (",".join(funding.HEADER) + "\n").encode()
        for bad in [b"", b"15,4,0.1", b"15,8,nan", b"1000,8,0", b"0,8,0\n0,8,0"]:
            with self.subTest(row=bad), self.assertRaises(ValueError):
                funding._parse(header + bad, 0, 28800)


if __name__ == "__main__":
    unittest.main()
