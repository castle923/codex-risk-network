"""Separate 2025 Binance USD-M perpetual funding benchmark, in raw fractions."""

import argparse
import csv
import io
import json
import math

from market import DATA, SYMBOLS, _collect, _month_bounds, _read_archive, _save, _sha


SOURCE = "https://data.binance.vision/data/futures/um/monthly/fundingRate"
ROOT = DATA / "funding"
CACHE = DATA / "cache" / "funding"
MONTHS = tuple(f"2025-{m:02}" for m in range(1, 13))
START = _month_bounds(MONTHS[0])[0]
STOP = _month_bounds(MONTHS[-1])[1]
HEADER = ["calc_time", "funding_interval_hours", "last_funding_rate"]


def _parse(raw, start, stop):
    """For this dataset validate every 00, 08 and 16 UTC settlement separately."""
    rows = csv.reader(io.StringIO(raw.decode("ascii")))
    if next(rows, None) != HEADER:
        raise ValueError("Unexpected funding header")
    records = []
    expected = start
    for row in rows:
        timestamp, hours, rate = row
        stamp = int(timestamp)
        # Binance calc_time can be a few milliseconds after the scheduled hour.
        if expected >= stop or stamp // 1000 != expected:
            raise ValueError(f"Missing, duplicate or unordered settlement at {expected}, got {stamp}")
        if int(hours) != 8 or not math.isfinite(float(rate)):
            raise ValueError(f"Invalid funding interval or rate at {expected}")
        records.append(row)
        expected += 8 * 3600
    if expected != stop:
        raise ValueError(f"Truncated funding series at {expected}")
    return records


def _month(symbol, month, refresh):
    name = f"{symbol}-fundingRate-{month}.zip"
    return _read_archive(CACHE / name, f"{SOURCE}/{symbol}/{name}", month, refresh, _parse)


def update(refresh=False):
    """Rebuild the separate, checksum-verified benchmark from monthly archives."""
    CACHE.mkdir(parents=True, exist_ok=True)
    chunks = _collect(MONTHS, _month, refresh)
    manifest = dict(source=SOURCE, timestamp="UTC calc_time, unix milliseconds",
                    rate="raw fraction per settlement", start_seconds=START,
                    end_exclusive_seconds=STOP, symbols={})
    merged = {}
    for symbol in SYMBOLS:
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(HEADER)
        archives = []
        for month in MONTHS:
            rows, source = chunks[symbol, month]
            writer.writerows(rows)
            archives.append(source)
        raw = buf.getvalue().encode("ascii")
        count = len(_parse(raw, START, STOP))
        name = f"{symbol}-fundingRate-2025.csv"
        merged[name] = raw
        manifest["symbols"][symbol] = dict(file=name, rows=count, sha256=_sha(raw),
                                           archives=archives)
    ROOT.mkdir(parents=True, exist_ok=True)
    for name, raw in merged.items():
        _save(ROOT / name, raw)
    _save(ROOT / "manifest.json", (json.dumps(manifest, indent=2) + "\n").encode())
    return manifest


def load_funding(symbol):
    """Read archived rates offline. Return integer Unix seconds and raw rates."""
    if symbol not in SYMBOLS:
        raise ValueError(f"Unsupported symbol: {symbol}")
    try:
        manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
        raw = (ROOT / f"{symbol}-fundingRate-2025.csv").read_bytes()
    except FileNotFoundError as exc:
        raise FileNotFoundError("Missing benchmark. Run python funding.py update") from exc
    entry = manifest["symbols"][symbol]
    if _sha(raw) != entry["sha256"]:
        raise ValueError(f"Funding SHA-256 mismatch for {symbol}")
    rows = _parse(raw, START, STOP)
    if len(rows) != entry["rows"]:
        raise ValueError(f"Unexpected funding record count for {symbol}")
    return [dict(t=int(t) // 1000, rate=float(rate), hours=int(hours))
            for t, hours, rate in rows]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("update", "verify"))
    parser.add_argument("--refresh", action="store_true",
                        help="Check upstream checksums even for cached archives on update")
    args = parser.parse_args()
    if args.command == "update":
        update(refresh=args.refresh)
    for pair in SYMBOLS:
        print(f"{pair}: {len(load_funding(pair))} verified funding records")
