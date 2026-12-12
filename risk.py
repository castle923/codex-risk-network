"""Cash-only controls shared by the research engine and historical paper replay."""
from collections import deque
from dataclasses import dataclass
from math import isfinite


DEFAULTS = dict(feeBps=10, slipBps=5, positionPct=20, stopPct=3, maxLossPct=8, capital=10000)
BOUNDS = {
    "feeBps": (0, 100), "slipBps": (0, 100), "positionPct": (1, 100),
    "stopPct": (0.1, 30), "maxLossPct": (0.1, 50), "capital": (10, 1_000_000_000),
}
WINDOW, MAX_ENTRIES = 100, 6


def validate_config(config=None):
    if config is None:
        config = {}
    if not isinstance(config, dict) or config.keys() - DEFAULTS.keys():
        raise ValueError("알 수 없는 위험 설정입니다.")
    cfg = {**DEFAULTS, **config}
    for key, (lo, hi) in BOUNDS.items():
        x = cfg[key]
        if type(x) not in (float, int) or not lo <= x <= hi or not isfinite(x):
            raise ValueError(f"{key} 값은 {lo}~{hi} 사이의 숫자여야 합니다.")
    return cfg


@dataclass(frozen=True)
class Position:
    index: int
    time: int
    price: float
    qty: float
    fee: float
    stop: float
    loss_limit: float


class RiskGuard:
    """Single spot position. Limit new entries and close on the first breached floor.

    The loss floor is relative to starting cash. Exit fees and slippage enter the
    trigger calculation. Gaps can still cross the floor at a worse price.
    """

    def __init__(self, config=None):
        cfg = validate_config(config)
        self.capital = self.cash = cfg["capital"]
        self.floor = self.capital * (1 - cfg["maxLossPct"] / 100)
        self.fraction = cfg["positionPct"] / 100
        self.stop_fraction = cfg["stopPct"] / 100
        self.fee = cfg["feeBps"] / 10000
        self.slip = cfg["slipBps"] / 10000
        self.fees = 0.0
        self.halted = False
        self.blocked = 0
        self.position = None
        self.entries = deque()
        self.trades = []

    def enter(self, i, bar):
        if self.halted or self.position or bar["v"] == 0:
            return
        while self.entries and self.entries[0] <= i - WINDOW:
            self.entries.popleft()
        if len(self.entries) >= MAX_ENTRIES:
            self.blocked += 1
            return
        price = bar["o"] * (1 + self.slip)
        budget = self.cash * self.fraction
        cost = budget / (1 + self.fee)
        qty = cost / price
        opening_fee = cost * self.fee
        remaining_cash = self.cash - budget
        # If even an immediate exit consumes the remaining budget, do not enter.
        limit = (self.floor - remaining_cash) / (qty * (1 - self.slip) * (1 - self.fee))
        if limit >= bar["o"]:
            self.halted = True
            return
        self.position = Position(i, bar["t"], price, qty, opening_fee,
                                 price * (1 - self.stop_fraction), limit)
        self.entries.append(i)
        self.cash = remaining_cash
        self.fees += opening_fee

    def protect(self, i, bar, signal_exit=False):
        p = self.position
        if not p or bar["v"] == 0:
            return
        trigger = max(p.stop, p.loss_limit)
        if bar["o"] <= trigger or (not signal_exit and bar["l"] <= trigger):
            # A stop penetrated at the open cannot fill at yesterday's stop price.
            reason = "max_loss" if p.loss_limit >= p.stop or bar["o"] <= p.loss_limit else "stop"
            self.close(i, bar, min(bar["o"], trigger), reason)
        elif signal_exit:
            self.close(i, bar, bar["o"], "signal")

    def close(self, i, bar, price, reason):
        p = self.position
        fill = price * (1 - self.slip)
        closing_fee = fill * p.qty * self.fee
        self.cash += fill * p.qty - closing_fee
        self.fees += closing_fee
        self.position = None
        self.halted = reason == "max_loss" or self.cash <= self.floor
        self.trades.append(dict(
            entryTime=p.time, exitTime=bar["t"], entryIndex=p.index, exitIndex=i,
            entry=p.price, exit=fill, qty=p.qty, fees=p.fee + closing_fee,
            pnl=(fill - p.price) * p.qty - p.fee - closing_fee, reason=reason,
        ))

    def mark(self, last):
        return self.cash + (self.position.qty * last if self.position else 0)
