# BTC Ledger — 12-hour trend bot

![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)
![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mietrea519-cyber/btc-ledger-01/rank.svg)
![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mietrea519-cyber/btc-ledger-01/reward.svg)

A trading bot for the [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/c/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty on make.fun. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles.

**Strategy:** buy 33% of holdings into an asset only when it is up more than 1.5% over the last 48 candles (12 h) *and* the equal-weight index of the three assets is up more than 1.0% over the same window; exit the whole position when the asset's 48-candle return falls below −2.0% or its close drops 5% under the peak since entry. See [STRATEGY.md](STRATEGY.md) for the full rules and evidence.

**Evidence:** practice window (Dec 1–4, 2026), official `grade-local` — score 1.0317 BTC, final 1.0525 BTC, worst drawdown 1.98%, 5 trades, 0 rejected. Mirrored down-regime stress test — score 0.9541 BTC, final 0.9806 BTC, drawdown 2.70%.

**Run:** `node main.ts` (Node 22.18+). One JSON candle per line on stdin, exactly one JSON decision per line on stdout, in lockstep.
