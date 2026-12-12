"""Historical spot research. No exchange client, account access, or order transport."""
from dataclasses import asdict
from math import fsum, sqrt

from risk import DEFAULTS, MAX_ENTRIES, WINDOW, RiskGuard, validate_config


BASE_PARAMS = dict(fast=12, slow=48, breakout=12, volPct=8, exit=12)
TRIALS = (
    ("빠른 추세", "fast", 8),
    ("긴 추세", "slow", 72),
    ("돌파 확인", "breakout", 24),
    ("변동성 제한", "volPct", 3),
    ("빠른 청산", "exit", 6),
    ("단기 돌파", "breakout", 6),
)


def _validate_bars(bars, minimum):
    if not isinstance(bars, (list, tuple)) or len(bars) < minimum:
        raise ValueError(f"최소 {minimum}개 봉이 필요합니다.")
    previous = -1
    for i, b in enumerate(bars):
        if not isinstance(b, dict) or any(type(b.get(k)) not in (float, int) or
                                          not -1e30 < b[k] < 1e30 for k in "tohlcv"):
            raise ValueError(f"{i}번 봉의 OHLCV 숫자를 확인하세요.")
        if not previous < b["t"] < 1e11 or b["t"] != int(b["t"]):
            raise ValueError(f"{i}번 봉의 시간 순서 또는 초 단위를 확인하세요.")
        if not (1e-12 <= b["l"] <= min(b["o"], b["c"]) <=
                max(b["o"], b["c"]) <= b["h"] <= 1e12) or b["v"] < 0:
            raise ValueError(f"{i}번 봉의 가격 범위 또는 거래량을 확인하세요.")
        previous = b["t"]


def _params(params):
    if params is None:
        params = {}
    if not isinstance(params, dict) or params.keys() - BASE_PARAMS.keys():
        raise ValueError("알 수 없는 전략 변수입니다.")
    p = {**BASE_PARAMS, **params}
    if (any(type(p[k]) is not int or not 1 <= p[k] <= 500 for k in ("fast", "slow", "breakout", "exit"))
            or p["fast"] >= p["slow"] or type(p["volPct"]) not in (float, int)
            or not 0 < p["volPct"] <= 100):
        raise ValueError("전략 변수 범위를 확인하세요.")
    return p


def signals(bars, params=None):
    """Return close-time decisions. Index i never uses any bar beyond i."""
    p = _params(params)
    fast, slow, lookback, tail = (p[k] for k in ("fast", "slow", "breakout", "exit"))
    close = [b["c"] for b in bars]
    high = [b["h"] for b in bars]
    ranges = [100 * (b["h"] - b["l"]) / b["c"] for b in bars]
    entries, exits = [False] * len(bars), [False] * len(bars)
    for i in range(max(slow - 1, lookback, tail - 1, 13), len(bars)):
        n = i + 1
        short_ma = fsum(close[n-fast:n]) / fast
        long_ma = fsum(close[n-slow:n]) / slow
        exits[i] = short_ma <= long_ma or close[i] < fsum(close[n-tail:n]) / tail
        entries[i] = (not exits[i] and bars[i]["v"] > 0 and close[i] > short_ma
                      and close[i] > max(high[i-lookback:i])
                      and fsum(ranges[n-14:n]) / 14 <= p["volPct"])
    return entries, exits


def _simulate(bars, decisions, cfg, start, end, liquidate=True):
    guard = RiskGuard(cfg)
    entry, exit_ = decisions
    peak, drawdown, curve = guard.capital, 0.0, []
    pending_exit = False
    for i in range(start, end):
        b = bars[i]
        if guard.position:
            pending_exit = pending_exit or exit_[i - 1]
            guard.protect(i, b, pending_exit)
            if not guard.position:
                pending_exit = False
        elif i > 0 and entry[i - 1]:
            guard.enter(i, b)
            guard.protect(i, b)  # A newly opened position can stop out in this bar.
        if i == end - 1 and guard.position and liquidate and b["v"] > 0:
            guard.close(i, b, b["c"], "end")
        value = guard.mark(b["c"])
        peak = max(peak, value)
        drawdown = max(drawdown, 100 * (peak - value) / peak)
        curve.append(value)
    trades = guard.trades
    pnl = curve[-1] - guard.capital
    metrics = dict(returnPct=100 * pnl / guard.capital, drawdownPct=drawdown,
                   trades=len(trades), winPct=100 * sum(t["pnl"] > 0 for t in trades) / max(1, len(trades)),
                   pnl=pnl, fees=guard.fees, halted=guard.halted, blocked=guard.blocked,
                   overtrading=guard.blocked > 0, open=bool(guard.position))
    return dict(metrics=metrics, equity=curve, trades=trades,
                openPosition=asdict(guard.position) if guard.position else None)


def backtest(bars, params=None, config=None, start=0, end=None, *, liquidate=True):
    """Run [start, end) from cash, using earlier bars only for indicator warmup.

    A final closing sale is a valuation convention. For one-bar-at-a-time replay
    set liquidate=False to keep an open position across updates.
    """
    _validate_bars(bars, 1)
    end = len(bars) if end is None else end
    if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(bars):
        raise ValueError("테스트 범위가 잘못되었습니다.")
    return _simulate(bars, signals(bars[:end], params), validate_config(config), start, end, liquidate)


def _reject(train, validation):
    if train["overtrading"] or validation["overtrading"]:
        return "거래 빈도 상한 초과"
    if train["halted"] or validation["halted"]:
        return "누적 손실 한도 발동"
    if train["open"] or validation["open"]:
        return "마지막 봉 유동성 부족"
    if train["trades"] < 2 or validation["trades"] < 2:
        return "완료된 거래 표본 부족"
    return ""


def _select(development, cut, cfg, *, trials=None):
    """Never pass holdout bars to this function, even for indicator calculation."""
    history = []
    selected = 0
    proposals = TRIALS if trials is None else trials
    for i, (name, key, value) in enumerate((("추세 돌파", None, None), *proposals)):
        p = BASE_PARAMS.copy() if not i else history[selected]["params"].copy()
        if i:
            rule = f"{key} {p[key]} → {value}"
            p[key] = value
        else:
            rule = "이동평균 추세 + 직전 고점 돌파"
        decisions = signals(development, p)
        train = _simulate(development, decisions, cfg, 0, cut)["metrics"]
        val = _simulate(development, decisions, cfg, cut, len(development))["metrics"]
        reject = _reject(train, val)
        if i and not reject:
            prev = history[selected]["validation"]
            if val["returnPct"] <= prev["returnPct"] + 1e-9:
                reject = "검증 순수익률 미개선"
            elif val["returnPct"] - val["drawdownPct"] <= prev["returnPct"] - prev["drawdownPct"]:
                reject = "낙폭을 반영한 검증 점수 미개선"
        if not reject:
            selected = i
        reason = ("검증 순수익률과 낙폭 반영 점수 개선" if i else "기준 전략") if not reject else reject
        history.append(dict(name=name, rule=rule, params=p, train=train, validation=val,
                            accepted=not reject, reason=reason))
    return history, selected


def regimes(bars, params=None, config=None):
    """Describe extreme training windows. Their boundaries are retrospective.

    Scan 30-day windows in daily steps on the supplied 4h series. Dispersion is
    the population standard deviation of 4h close-to-close percentage returns,
    using the first open as the first reference. Windows may overlap.
    """
    _validate_bars(bars, 1)
    cfg = validate_config(config)
    decisions = signals(bars, params)
    width = min(180, len(bars))
    windows = []
    for left in range(0, len(bars) - width + 1, 6):
        right = left + width
        move = 100 * (bars[right-1]["c"] / bars[left]["o"] - 1)
        returns = [100 * (bars[i]["c"] / (bars[i-1]["c"] if i > left else bars[i]["o"]) - 1)
                   for i in range(left, right)]
        mean = fsum(returns) / width
        vol = sqrt(fsum((r - mean) ** 2 for r in returns) / width)
        windows.append((left, right, move, vol))
    best = max(windows, key=lambda w: w[2])
    worst = min(windows, key=lambda w: w[2])
    volatile = max(windows, key=lambda w: w[3])
    observations = []
    for label, (left, right, move, vol) in (
        ("강한 상승" if best[2] > 0 else "최고 수익률", best),
        ("급락" if worst[2] < 0 else "최저 수익률", worst),
        ("고변동", volatile),
    ):
        m = _simulate(bars, decisions, cfg, left, right)["metrics"]
        observations.append(dict(name=label, fromTime=bars[left]["t"], toTime=bars[right-1]["t"],
                                 marketPct=move, volatilityPct=vol, metrics=m))
    return observations


def development(bars, config=None, *, cut=None, trials=None):
    """Supply only training + validation bars. No test data is necessary."""
    _validate_bars(bars, 240)
    cfg = validate_config(config)
    a = len(bars) * 3 // 4 if cut is None else cut
    if type(a) is not int or not 180 <= a <= len(bars) - 60:
        raise ValueError("학습 구간 180봉, 검증 구간 60봉 이상이 필요합니다.")
    history, selected = _select(bars, a, cfg, trials=trials)
    winner = history[selected]
    p = winner["params"]
    stress_cfg = {**cfg, **{k: min(100, max(2 * cfg[k], cfg[k] + 5))
                           for k in ("feeBps", "slipBps")}}
    stress = _simulate(bars, signals(bars, p), stress_cfg, a, len(bars))["metrics"]
    return dict(config=cfg, params=p, candidates=history, selected=selected, cut=a,
                qualified=winner["accepted"], stress=stress, stressConfig=stress_cfg,
                regimes=regimes(bars[:a], p, cfg))


def research(bars, config=None, *, trials=None):
    """Select on the first 80% and evaluate the frozen decision on the last 20%."""
    _validate_bars(bars, 300)
    a, b = len(bars) * 3 // 5, len(bars) * 4 // 5
    dev = development(bars[:b], config, cut=a, trials=trials)
    cfg, p = dev["config"], dev["params"]
    winner = dev["candidates"][dev["selected"]]
    stress, stress_cfg = dev["stress"], dev["stressConfig"]
    decisions = signals(bars, p)
    prefix_ok = all(old == new[:b] for old, new in zip(signals(bars[:b], p), decisions))
    result = _simulate(bars, decisions, cfg, b, len(bars))
    test = result["metrics"]
    checks = [
        dict(name="미래 데이터 참조", passed=prefix_ok,
             detail=f"최종 구간 추가 전후 {b}개 봉의 진입·청산 신호 비교"),
        dict(name="후보 선별", passed=winner["accepted"],
             detail=winner["reason"] if winner["accepted"] else "모두 탈락 · 기준 전략 결과는 진단용"),
        dict(name="거래 비용 스트레스",
             passed=not _reject(winner["train"], stress) and stress["returnPct"] > 0 and stress_cfg != cfg,
             detail=f"검증 수수료 {stress_cfg['feeBps']:g}bp · 슬리피지 {stress_cfg['slipBps']:g}bp · {stress['returnPct']:+.2f}%"),
        dict(name="최종 구간 거래 빈도", passed=not test["overtrading"],
             detail=f"최근 {WINDOW}봉당 최대 {MAX_ENTRIES}회 진입 · {test['blocked']}건 차단"),
        dict(name="최종 구간 손실 한도", passed=not test["halted"],
             detail=f"초기 자금의 {cfg['maxLossPct']:g}% · " + ("중단" if test["halted"] else "미발동")),
        dict(name="최종 구간 표본", passed=test["trades"] >= 2 and not test["open"],
             detail=f"청산 {test['trades']}건 · 미청산 {int(test['open'])}건"),
        dict(name="최종 구간 비용 차감 수익", passed=test["returnPct"] > 0,
             detail=f"검증에 쓰지 않은 마지막 {len(bars)-b}개 봉 · {test['returnPct']:+.2f}%"),
    ]
    return dict(**dev, split=[a, b], checks=checks, test=test,
                equity=result["equity"], trades=result["trades"], openPosition=result["openPosition"])
