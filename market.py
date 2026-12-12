"""Offline Binance spot bars. Only the explicit 'update' command uses the network.

Source and schema: https://github.com/binance/binance-public-data#spot
"""

import argparse
import calendar
import csv
import hashlib
import io
import json
import math
import os
import re
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.request import urlopen


DATA = Path(__file__).resolve().parent / "data"
SOURCE = "https://data.binance.vision/data/spot/monthly/klines"
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT")
MONTHS = tuple(f"{y}-{m:02}" for y in range(2022, 2026) for m in range(1, 13))
STEP = 4 * 3600
FIELDS = ("t", "o", "h", "l", "c", "v")


def _month_bounds(month):
    year, number = map(int, month.split("-"))
    first = int(datetime(year, number, 1, tzinfo=timezone.utc).timestamp())
    return first, first + 86400 * calendar.monthrange(year, number)[1]


START = _month_bounds(MONTHS[0])[0]
STOP = _month_bounds(MONTHS[-1])[1]


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _save(path, data):
    """Commit a complete file, retaining a previous, different version."""
    if path.exists():
        previous = path.read_bytes()
        if previous == data:
            return
        backup = path.with_name(f"{path.name}.{_sha(previous)}.bak")
        if not backup.exists():
            with backup.open("xb") as out:
                out.write(previous)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
    try:
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def _fetch(url, limit):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=20) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError("Unexpectedly large response")
            return data
        except (OSError, HTTPException):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def _checksum(body, filename):
    parts = body.decode("ascii").split()
    if (len(parts) != 2 or parts[1].lstrip("*") != filename
            or not re.fullmatch("[0-9a-fA-F]{64}", parts[0])):
        raise ValueError(f"Malformed checksum for {filename}")
    return parts[0].lower()


def _parse(raw, start, stop, scale=None):
    """Check every expected UTC opening time. Never fill, sort or drop bad bars."""
    rows = csv.reader(io.StringIO(raw.decode("ascii")))
    if scale is None and next(rows, None) != list(FIELDS):
        raise ValueError("Unexpected OHLCV header")
    result = []
    expected = start
    for row in rows:
        if len(row) != (6 if scale is None else 12):
            raise ValueError(f"Invalid column count at {expected}")
        if expected >= stop or int(row[0]) != expected * (scale or 1):
            raise ValueError(f"Missing, duplicate or unordered bar at {expected}")
        if scale and int(row[6]) != (expected + STEP) * scale - 1:
            raise ValueError(f"Invalid close time at {expected}")
        o, h, low, c, v = map(float, row[1:6])
        if not (all(map(math.isfinite, (o, h, low, c, v)))
                and 0 < low <= min(o, c) <= max(o, c) <= h and v >= 0):
            raise ValueError(f"Invalid OHLCV at {expected}")
        result.append(dict(t=expected, o=o, h=h, l=low, c=c, v=v))
        expected += STEP
    if expected != stop:
        raise ValueError(f"Truncated bars at {expected}")
    return result


def _read_archive(path, url, month, refresh, parse):
    """Validate a Binance monthly ZIP and its CSV before committing either cache file."""
    name = path.name
    checksum_path = path.with_suffix(".zip.CHECKSUM")
    data = path.read_bytes() if path.is_file() else b""
    expected = None
    if not refresh and data and checksum_path.is_file():
        try:
            expected = _checksum(checksum_path.read_bytes(), name)
        except ValueError:
            pass
    if expected != _sha(data):
        body = _fetch(url + ".CHECKSUM", 512)
        expected = _checksum(body, name)
        if _sha(data) != expected:
            data = _fetch(url, 1024 * 1024)
        if _sha(data) != expected:
            raise ValueError(f"SHA-256 mismatch for {name}")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if archive.namelist() != [path.with_suffix(".csv").name]:
            raise ValueError(f"Unexpected ZIP contents in {name}")
        info = archive.infolist()[0]
        if info.file_size > 1024 * 1024:
            raise ValueError(f"Uncompressed file too large in {name}")
        raw = archive.read(info)
    records = parse(raw, *_month_bounds(month))
    _save(path, data)
    _save(checksum_path, f"{expected}  {name}\n".encode("ascii"))
    return records, dict(month=month, url=url, sha256=expected, rows=len(records))


def _month(symbol, month, refresh):
    name = f"{symbol}-4h-{month}.zip"
    url = f"{SOURCE}/{symbol}/4h/{name}"
    scale = 1_000_000 if month >= "2025-01" else 1_000
    return _read_archive(DATA / "cache" / name, url, month, refresh,
                         lambda raw, start, stop: _parse(raw, start, stop, scale))


def _collect(months, read_month, refresh):
    chunks, errors = {}, []
    with ThreadPoolExecutor(max_workers=5) as pool:
        pending = {pool.submit(read_month, s, m, refresh): (s, m)
                   for s in SYMBOLS for m in months}
        for i, job in enumerate(as_completed(pending), 1):
            key = pending[job]
            try:
                chunks[key] = job.result()
            except Exception as exc:
                errors.append(f"{key[0]} {key[1]}: {exc}")
                print(errors[-1], flush=True)
            if i % 24 == 0 or i == len(pending):
                print(f"{i}/{len(pending)} processed, {len(errors)} errors", flush=True)
    if errors:
        raise RuntimeError("Incomplete data. Existing dataset preserved.\n" + "\n".join(errors))
    return chunks


def update(refresh=False):
    """Resume partial transfers and publish only when all archives pass validation."""
    (DATA / "cache").mkdir(parents=True, exist_ok=True)
    chunks = _collect(MONTHS, _month, refresh)
    manifest = dict(source=SOURCE, interval="4h", timestamp="UTC open, unix seconds",
                    start=START, end_exclusive=STOP, symbols={})
    merged = {}
    for symbol in SYMBOLS:
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        sources = []
        for month in MONTHS:
            bars, source = chunks[symbol, month]
            writer.writerows(bars)
            sources.append(source)
        raw = buf.getvalue().encode("ascii")
        count = len(_parse(raw, START, STOP))
        name = f"{symbol}-4h.csv"
        merged[name] = raw
        manifest["symbols"][symbol] = dict(file=name, rows=count, sha256=_sha(raw),
                                           archives=sources)
    for name, raw in merged.items():
        _save(DATA / name, raw)
    _save(DATA / "manifest.json", (json.dumps(manifest, indent=2) + "\n").encode())
    return manifest


def load_bars(symbol):
    """Read a verified local 4h series, without contacting the exchange."""
    if symbol not in SYMBOLS:
        raise ValueError(f"Unsupported symbol: {symbol}")
    try:
        manifest = json.loads((DATA / "manifest.json").read_text(encoding="utf-8"))
        raw = (DATA / f"{symbol}-4h.csv").read_bytes()
    except FileNotFoundError as exc:
        raise FileNotFoundError("Missing market data. Run python market.py update") from exc
    entry = manifest["symbols"][symbol]
    if _sha(raw) != entry["sha256"]:
        raise ValueError(f"SHA-256 mismatch for {symbol}")
    bars = _parse(raw, START, STOP)
    if len(bars) != entry["rows"]:
        raise ValueError(f"Unexpected bar count for {symbol}")
    return bars


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("update", "verify"))
    parser.add_argument("--refresh", action="store_true",
                        help="Check upstream checksums even for cached archives on update")
    args = parser.parse_args()
    if args.command == "update":
        update(refresh=args.refresh)
    for pair in SYMBOLS:
        series = load_bars(pair)
        print(f"{pair}: {len(series)} verified UTC 4h bars")
