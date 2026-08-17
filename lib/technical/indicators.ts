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
 *  - price above the 30-week (150-day) MA and above the 200-day MA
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
  const priceAbove150 = price > sma150;
  const priceAbove200 = price > sma200;
  const ma150Above200 = sma150 > sma200;
  const ma150Rising = sma150 > sma150Prev;
  const ma200NotFalling = sma200 >= sma200Prev;
  return (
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
  if (gc20_50.fresh) score += 1;
  if (gc50_200.fresh) score += 2;
  else if (gc50_200.active) score += 1;
  if (gcRetest) score += 2;
  if (breakout) score += 2;
  if (volumeConfirmed) score += 1;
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
