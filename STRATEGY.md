# Strategy: 12-hour trend with a market-regime filter and a trailing stop

## The idea

The final window is one unseen 72-hour stretch of 15-minute candles, so the
bot is built for the regime it lands in, not for the practice window's
particular shape. The practice window (Dec 1–4, 2026) taught three things:

1. One-candle momentum whipsaws itself to death (0.62 BTC, 440 trades).
2. Buying and holding the three alts wins when they rise together, but gives
   it all back when they fall together (0.82 BTC on the mirrored
   down-window, where every price move is inverted).
3. The alts move together: their 12-hour returns are highly correlated, so a
   broad up-move is a market move, not one asset's noise.

The bot therefore only buys into a confirmed broad move, holds at most one
position per asset, and exits fast when the move turns.

## Rules

- **Enter** when an asset is up more than 1.5% over the last 48 candles
  (12 h) AND the equal-weight index of ETH, SOL and RAY is up more than 1.0%
  over the same window (the regime filter: no entry on a lone asset's noise,
  and no entry while the market is flat or falling).
- **Size** 33% of total holdings per asset, so the three together are about
  fully invested, and never more than the BTC balance can pay for (a buy is
  sized down when the balance is short, and skipped when it would fall under
  the 20% minimum).
- **Exit** the whole position when the asset's 48-candle return falls below
  −2.0%, or when its close drops 5% or more under the highest close seen
  since entry (trailing stop).
- **Ledger.** The bot tracks its own BTC balance, positions and pending
  orders exactly as the replay does (fills at the next candle's open, 0.3%
  fee, an order whose asset has no candle at the next step never fills), so
  it never sends a buy the balance cannot pay for and never re-buys an asset
  it already holds.
- **Deterministic.** Exact integer math (BigInt pBTC), no floats, no random
  numbers, no clock: the same candles always give the same answers.

## Evidence

- Practice window (Dec 1–4, 2026), official `grade-local`: score
  **1.0317 BTC**, final 1.0525 BTC, worst drawdown 1.98%, 5 trades,
  0 rejected.
- Same window with every price move mirrored (a down-regime stress test):
  score **0.9541 BTC**, final 0.9806 BTC, worst drawdown 2.70%, 4 trades,
  0 rejected. The bot gives up a little of the upside to keep most of its
  BTC when the market turns.
