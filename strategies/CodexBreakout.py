"""Signal adapter for offline Freqtrade analysis. Execution lives in risk.py."""
from freqtrade.strategy import IStrategy


class CodexBreakout(IStrategy):
    INTERFACE_VERSION = 3
    timeframe = "4h"
    startup_candle_count = 72
    can_short = False
    minimal_roi = {}
    stoploss = -0.03
    params = dict(fast=12, slow=48, breakout=12, volPct=8, exit=12)

    def __init__(self, config):
        if not config.get("dry_run") or getattr(config.get("runmode"), "value", "") == "live":
            raise ValueError("Offline analysis only")
        super().__init__(config)

    def populate_indicators(self, dataframe, metadata):
        p, df = self.params, dataframe
        for name in ("fast", "slow", "exit"):
            df[name] = df.close.rolling(p[name]).mean()
        df["resistance"] = df.high.shift(1).rolling(p["breakout"]).max()
        df["vol_pct"] = ((df.high - df.low) * 100 / df.close).rolling(14).mean()
        df["ready"] = df[["fast", "slow", "exit", "resistance", "vol_pct"]].notna().all(axis=1)
        df["leave"] = df.ready & ((df.fast <= df.slow) | (df.close < df["exit"]))
        return df

    def populate_entry_trend(self, dataframe, metadata):
        df = dataframe
        df["enter_long"] = (df.ready & ~df.leave & (df.volume > 0) &
                            (df.close > df.fast) & (df.close > df.resistance) &
                            (df.vol_pct <= self.params["volPct"])).astype(int)
        return df

    def populate_exit_trend(self, dataframe, metadata):
        dataframe["exit_long"] = dataframe.leave.astype(int)
        return dataframe
