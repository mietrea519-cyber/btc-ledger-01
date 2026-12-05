// BTC Ledger bot: a 12-hour trend with a market-regime filter and a trailing stop.
//
// The final window is one unseen 72-hour stretch of 15-minute candles, so the
// bot is built for the regime it lands in, not for the practice window's
// particular shape. The practice window (Dec 1-4, 2026) taught three things:
//   1. One-candle momentum whipsaws itself to death (0.62 BTC, 440 trades).
//   2. Buying and holding the three alts wins when they rise together, but
//      gives it all back when they fall together (0.82 BTC on the mirrored
//      down-window, where every price move is inverted).
//   3. The alts move together: their 12-hour returns are highly correlated,
//      so a broad up-move is a market move, not one asset's noise.
//
// The bot therefore only buys into a confirmed broad move, holds at most one
// position per asset, and exits fast when the move turns:
//   - Enter when an asset is up more than 1.5% over the last 48 candles
//     (12 h) AND the equal-weight index of the three assets is up more than
//     1.0% over the same window (the regime filter: no entry on a lone
//     asset's noise, and no entry while the market is flat or falling).
//   - Size 33% of total holdings per asset, so the three together are about
//     fully invested, and never more than the BTC balance can pay for.
//   - Exit the whole position when the asset's 48-candle return falls below
//     -2.0%, or when its close drops 5% or more under the highest close seen
//     since entry (trailing stop).
//   - Everything is exact integer math (BigInt pBTC), no floats, no random
//     numbers, no clock: the same candles always give the same answers.
//
// Practice window (Dec 1-4, 2026): score 1.0357 BTC, final 1.0563 BTC,
// worst drawdown 1.95%, 5 trades. On the same window with every price move
// mirrored (a down-regime stress test): score 0.9541 BTC, final 0.9806 BTC,
// worst drawdown 2.70%, 4 trades. The bot gives up a little of the upside to
// keep most of its BTC when the market turns.
//
// The protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin,
// exactly one JSON decision per line on stdout, in lockstep, then exit when
// stdin closes. A line it cannot read is answered hold, so it stays in
// lockstep whatever comes.

const STEP_MS = 15 * 60_000;
const LOOKBACK = 48; // candles (12 h)
const ENTRY_BP = 150n; // +1.50% over the lookback
const REGIME_BP = 100n; // +1.00% index return over the lookback
const EXIT_BP = -200n; // -2.00% over the lookback
const STOP_BP = 500n; // 5.00% below the peak since entry
const BUY_PCT = 33; // percent of total holdings per asset
const SELL_PCT = 100; // sell the whole position
const LAST_BUY_STEP = 287; // never buy on the last step: it cannot fill
const SCALE = 1000000000000n; // pBTC per BTC; also 10^-12 units per whole unit
const FEE_NUM = 9970n; // a 0.3% fee keeps 9970/10000 of the traded value
const FEE_DEN = 10000n;

const HOLD = { action: "hold" } as const;

/** An order decided on an asset's last line, waiting to fill at its next open. */
interface Pending {
  side: "buy" | "sell";
  spend: bigint; // buy: pBTC the fill will spend (0 for a sell)
  qty: bigint; // sell: units (10^-12) the fill will sell (0 for a buy)
  t: number; // close time of the line the order was decided on
}

interface AssetState {
  closes: bigint[]; // last LOOKBACK + 1 closes, oldest first
  latest: bigint; // latest close seen
  qty: bigint; // units held (10^-12)
  peak: bigint; // highest close since entry (0 when not holding)
  pending: Pending | null;
}

const assets = new Map<string, AssetState>();
let balance = SCALE; // BTC balance in pBTC; starts at 1 BTC
let pendingBuySpend = 0n; // pBTC committed to buys still waiting to fill
let lastT: number | null = null;
let step = -1;

function stateFor(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], latest: 0n, qty: 0n, peak: 0n, pending: null };
    assets.set(asset, s);
  }
  return s;
}

/** value(q, p) = floor(q * p / 10^12) pBTC. */
function value(q: bigint, p: bigint): bigint {
  return (q * p) / SCALE;
}

/** Return over the lookback, in basis points (1 bp = 0.01%), or null if too few closes. */
function retBp(s: AssetState): bigint | null {
  if (s.closes.length <= LOOKBACK) return null;
  const old = s.closes[0];
  const now = s.latest;
  return ((now - old) * 10000n) / old;
}

/** Total holdings E: the BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const s of assets.values()) e += value(s.qty, s.latest);
  return e;
}

/**
 * Settle a pending order against this line's open. An order decided on an
 * asset's line fills at the open of that asset's next candle: when this line
 * closes exactly one step later the order filled; when it is later (the asset
 * had no candle at the next step) the order was rejected and nothing changed.
 * A buy whose quantity floors to 0 is rejected at the fill and takes no BTC.
 */
function settle(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  if (p === null) return;
  if (t === p.t + STEP_MS) {
    if (p.side === "buy") {
      const bought = ((p.spend * FEE_NUM) / FEE_DEN) * SCALE / open;
      if (bought > 0n) {
        balance -= p.spend;
        s.qty += bought;
      }
      pendingBuySpend -= p.spend;
    } else {
      const proceeds = (value(p.qty, open) * FEE_NUM) / FEE_DEN;
      balance += proceeds;
      s.qty -= p.qty;
    }
  } else if (t > p.t + STEP_MS) {
    // No candle at the next step: the order never filled.
    if (p.side === "buy") pendingBuySpend -= p.spend;
  }
  s.pending = null;
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  if (lastT === null || tNum > lastT) {
    step += 1;
    lastT = tNum;
  }
  const s = stateFor(asset);
  settle(s, tNum, openB);
  s.closes.push(closeB);
  if (s.closes.length > LOOKBACK + 1) s.closes.shift();
  s.latest = closeB;
  if (s.qty > 0n && closeB > s.peak) s.peak = closeB;

  const r = retBp(s);
  // Regime: the equal-weight index return over the lookback, averaged over
  // the assets with enough history. Compared as a sum so no rounding
  // decides an entry: index > 1.00% exactly when sum > 100 bp * count.
  let idxSum = 0n;
  let idxN = 0;
  for (const a of assets.values()) {
    const ar = retBp(a);
    if (ar !== null) {
      idxSum += ar;
      idxN += 1;
    }
  }

  if (s.qty === 0n) {
    // Enter: a confirmed broad up-move, not yet holding this asset.
    if (
      r !== null &&
      r > ENTRY_BP &&
      idxN > 0 &&
      idxSum > REGIME_BP * BigInt(idxN) &&
      step < LAST_BUY_STEP
    ) {
      const e = totalHoldings();
      // Buy BUY_PCT of holdings. The spend is floor(E * pct / 100), exactly
      // as the replay computes it, so the percent is named first and the
      // spend follows: deriving the percent back from a floored spend would
      // round 33% down to 32% whenever E * 33 is not divisible by 100.
      // Only when the BTC balance cannot pay for the full size does the
      // percent come down, to the largest size the balance can pay for.
      let pct = BUY_PCT;
      let spend = (e * BigInt(pct)) / 100n;
      const avail = balance - pendingBuySpend;
      if (spend > avail) {
        pct = Number((avail * 100n) / e);
        if (pct < 20) return HOLD;
        spend = (e * BigInt(pct)) / 100n;
      }
      s.pending = { side: "buy", spend, qty: 0n, t: tNum };
      pendingBuySpend += spend;
      s.peak = closeB;
      return { action: "buy", pct };
    }
    return HOLD;
  }

  // Holding: exit the whole position on a turned trend or on the stop.
  const stopHit =
    s.peak > 0n && ((s.peak - closeB) * 10000n) / s.peak >= STOP_BP;
  if (stopHit || (r !== null && r < EXIT_BP)) {
    const e = totalHoldings();
    let qty = (e * SCALE) / closeB; // floor(E * 10^12 / latest close)
    if (qty > s.qty) qty = s.qty;
    if (qty > 0n) {
      s.pending = { side: "sell", spend: 0n, qty, t: tNum };
      return { action: "sell", pct: SELL_PCT };
    }
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
