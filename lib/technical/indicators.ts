/**
 * Pure technical-analysis signal detection for the screener.
 *
 * No I/O, no dependencies — every function is deterministic so the
 * detectors can be unit-tested and reused by the scan cron, the manual
 * "scan now" action, and future features.
 */

export interface Stage2Input {
  price: number;
  sma50: number;
  sma150: number;
  sma150Prev: number;
  sma200: number;
  sma200Prev: number;
}

export interface GoldenCrossResult {
  /** 50-day SMA crossed above 200-day SMA within the lookback window */
  fresh: boolean;
  /** 50-day SMA is currently above 200-day SMA */
  active: boolean;
  /** Sessions since the most recent 50/200 cross, or null if never crossed */
  daysSinceCross: number | null;
}

export interface BreakoutResult {
  breakout: boolean;
  /** Highest high of the lookback window (resistance level that was broken) */
  priorHigh: number | null;
}

/** Simple moving average over the whole series; null until `period` bars exist. */
export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period - 1) {
      out.push(sum / period);
      sum -= values[i - period + 1];
    } else {
      out.push(null);
    }
  }
  return out;
}

export function avg(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Stan Weinstein Stage 2 (markup phase):
 *  - price above the 50-day MA, the 30-week (150-day) MA, and the 200-day MA
 *  - 150-day MA above the 200-day MA
 *  - both long-term MAs rising (200 flat counts as not falling)
 */
export function detectStage2({
  price,
  sma50,
  sma150,
  sma150Prev,
  sma200,
  sma200Prev,
}: Stage2Input): boolean {
  if (
    !(price > 0) ||
    !(sma50 > 0) ||
    !(sma150 > 0) ||
    !(sma200 > 0)
  ) {
    return false;
  }
  const priceAbove50 = price > sma50;
  const priceAbove150 = price > sma150;
  const priceAbove200 = price > sma200;
  const ma150Above200 = sma150 > sma200;
  const ma150Rising = sma150 > sma150Prev;
  const ma200NotFalling = sma200 >= sma200Prev;
  return (
    priceAbove50 &&
    priceAbove150 &&
    priceAbove200 &&
    ma150Above200 &&
    ma150Rising &&
    ma200NotFalling
  );
}

/**
 * Golden cross: 50-day SMA crosses above 200-day SMA.
 * `fresh` when the most recent cross happened within `windowDays` sessions.
 */
export function detectGoldenCross(
  sma50: (number | null)[],
  sma200: (number | null)[],
  windowDays = 15,
): GoldenCrossResult {
  const n = Math.min(sma50.length, sma200.length);
  if (n < 2) return { fresh: false, active: false, daysSinceCross: null };

  let lastCrossDay: number | null = null;
  let prevAbove: boolean | null = null;

  for (let i = 0; i < n; i++) {
    const a = sma50[i];
    const b = sma200[i];
    if (a == null || b == null) {
      prevAbove = null;
      continue;
    }
    const above = a > b;
    if (prevAbove !== null && above && !prevAbove) {
      lastCrossDay = i;
    }
    prevAbove = above;
  }

  const lastAbove =
    sma50[n - 1] != null && sma200[n - 1] != null && sma50[n - 1]! > sma200[n - 1]!;

  if (lastCrossDay === null) {
    return { fresh: false, active: lastAbove, daysSinceCross: null };
  }

  const daysSince = n - 1 - lastCrossDay;
  return {
    fresh: daysSince <= windowDays,
    active: true,
    daysSinceCross: daysSince,
  };
}

/**
 * Breakout: current price closes above the highest high of the prior
 * lookback window (default 60 sessions) — the resistance level.
 * Needs at least 20 valid prior highs to avoid noise.
 */
export function detectBreakout(
  currentPrice: number,
  priorHighs: number[],
): BreakoutResult {
  const valid = priorHighs.filter((h): h is number => h != null && h > 0);
  if (!(currentPrice > 0) || valid.length < 20) {
    return { breakout: false, priorHigh: null };
  }
  const priorHigh = Math.max(...valid);
  return { breakout: currentPrice > priorHigh, priorHigh };
}

/**
 * Relative Strength Index (Wilder's smoothing). Returns 0-100, or null
 * when there is not enough data.
 */
export function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = Math.max(diff, 0);
    const loss = Math.max(-diff, 0);
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/**
 * Golden-cross retest: after a recent 50/200 golden cross, price pulls
 * back to the (rising) 50-day MA and holds/bounces — the classic stage-2
 * entry. Conditions:
 *  - a 50/200 cross happened within `maxCrossAgeDays` sessions
 *  - the 50-day MA is rising
 *  - price currently sits above the 50-day MA
 *  - within the last `windowDays`, a session touched the MA (low within
 *    0.5% of it) and closed back above it
 */
export function detectGcRetest(opts: {
  lows: number[];
  closes: number[];
  sma50: (number | null)[];
  daysSinceCross: number | null;
  maxCrossAgeDays?: number;
  windowDays?: number;
}): boolean {
  const {
    lows,
    closes,
    sma50,
    daysSinceCross,
    maxCrossAgeDays = 60,
    windowDays = 10,
  } = opts;

  if (daysSinceCross == null || daysSinceCross > maxCrossAgeDays) return false;

  const n = Math.min(lows.length, closes.length, sma50.length);
  if (n < 2) return false;

  const sma50Now = sma50[n - 1];
  const sma50Prev = sma50[n - 2];
  const priceNow = closes[n - 1];
  if (sma50Now == null || sma50Prev == null || priceNow == null) return false;

  // 50-day MA must be rising and price must be above it
  if (!(sma50Now > sma50Prev) || !(priceNow > sma50Now)) return false;

  // Some session in the window touched the MA and held above it
  for (let i = Math.max(1, n - windowDays); i < n; i++) {
    const low = lows[i];
    const close = closes[i];
    const ma = sma50[i];
    if (low == null || close == null || ma == null) continue;
    if (low <= ma * 1.005 && close > ma) return true;
  }

  return false;
}

export interface ScoreInput {
  stage2: boolean;
  gc20_50: GoldenCrossResult;
  gc50_200: GoldenCrossResult;
  gcRetest: boolean;
  breakout: boolean;
  volumeConfirmed: boolean;
}

/** Opportunity score 0-11. Higher = more confirmed signals stacked. */
export function computeScore({
  stage2,
  gc20_50,
  gc50_200,
  gcRetest,
  breakout,
  volumeConfirmed,
}: ScoreInput): number {
  let score = 0;
  if (stage2) score += 3;
  // A cross only counts while it is still in force: `fresh` without
  // `active` means price crossed back below within the window.
  if (gc20_50.fresh && gc20_50.active) score += 1;
  if (gc50_200.fresh && gc50_200.active) score += 2;
  else if (gc50_200.active) score += 1;
  if (gcRetest) score += 2;
  // Breakouts need volume to be trusted: a confirmed breakout scores 3
  // (breakout + volume bundled), an unconfirmed one only 1. Volume alone
  // (no breakout) still earns 1 as a liquidity signal.
  if (breakout && volumeConfirmed) score += 3;
  else if (breakout) score += 1;
  else if (volumeConfirmed) score += 1;
  return score;
}

// ── Relative Strength (IBD-style) ────────────────────────────────────

const RS_TRADING_DAYS_3M = 63;
const RS_TRADING_DAYS_6M = 126;
const RS_TRADING_DAYS_12M = 252;

/**
 * IBD-style RS score: weighted 3/6/12-month price performance
 * (weights 40/20/40). Returns null when fewer than ~12 months of bars
 * are available.
 */
export function rsScore(closes: number[]): number | null {
  const n = closes.length;
  if (n <= RS_TRADING_DAYS_12M) return null;

  const ret = (days: number) => {
    const prev = closes[n - 1 - days];
    const now = closes[n - 1];
    if (!(prev > 0)) return null;
    return (now - prev) / prev;
  };

  const r3 = ret(RS_TRADING_DAYS_3M);
  const r6 = ret(RS_TRADING_DAYS_6M);
  const r12 = ret(RS_TRADING_DAYS_12M);
  if (r3 == null || r6 == null || r12 == null) return null;

  return 0.4 * r3 + 0.2 * r6 + 0.4 * r12;
}

/**
 * Percentile rank of `value` within `values`, mapped to the 1-99 scale
 * (like IBD's RS Rating). Top 1% ≈ 99, top 5% ≈ 95.
 */
export function percentileRank(values: number[], value: number): number {
  if (values.length === 0) return 50;
  const below = values.filter((v) => v < value).length;
  const pct = (below / values.length) * 100;
  return Math.max(1, Math.min(99, Math.round(pct)));
}

/**
 * % distance of price from the trailing-252-day high; negative = below it.
 * Returns null when there are no highs or either input is non-positive.
 */
export function pctFrom52wHigh(highs: number[], price: number): number | null {
  if (highs.length === 0) return null;
  const high = Math.max(...highs.slice(-252));
  if (!(high > 0) || !(price > 0)) return null;
  return (price / high - 1) * 100;
}

/**
 * Beta vs the market (S&P 500) over the trailing window: covariance of
 * daily returns divided by market variance. Returns null when the
 * overlapping history is too short or the market is flat.
 */
export function beta5y(
  symbolCloses: number[],
  marketCloses: number[],
  windowDays = 1260, // ~5 years of trading sessions
  minReturns = 500, // need at least ~2 years of overlap to trust it
): number | null {
  const n = Math.min(symbolCloses.length, marketCloses.length, windowDays);
  if (n < minReturns + 1) return null;

  const sym = symbolCloses.slice(-n);
  const mkt = marketCloses.slice(-n);

  const symRet: number[] = [];
  const mktRet: number[] = [];
  for (let i = 1; i < n; i++) {
    const ps = sym[i - 1];
    const pm = mkt[i - 1];
    const cs = sym[i];
    const cm = mkt[i];
    if (!(ps > 0) || !(pm > 0) || !(cs > 0) || !(cm > 0)) continue;
    symRet.push(cs / ps - 1);
    mktRet.push(cm / pm - 1);
  }
  if (symRet.length < minReturns) return null;

  const symMean = avg(symRet) ?? 0;
  const mktMean = avg(mktRet) ?? 0;

  let cov = 0;
  let mktVar = 0;
  for (let i = 0; i < symRet.length; i++) {
    cov += (symRet[i] - symMean) * (mktRet[i] - mktMean);
    mktVar += (mktRet[i] - mktMean) ** 2;
  }
  if (mktVar === 0) return null;
  return cov / mktVar;
}
