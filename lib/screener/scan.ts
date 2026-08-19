/**
 * Screener scan engine.
 *
 * Scans the LIVE market universe (ScreenerUniverse, gated to US-listed
 * stocks with market cap ≥ $2B by lib/market/universe.ts — falls back to
 * the legacy constant list until the sweep populates). Bars come from the
 * shared `yahoo-bars:` cache; quotes are fetched in paced batches; live
 * price/volume overlay keeps the signals fresh throughout the trading day.
 *
 * Per-symbol signals: Stage 2, GC-20/50, GC-50/200, GC-retest, breakout,
 * volume confirmation, RSI, and an IBD-style RS rating (weighted 3/6/12-
 * month return percentile-ranked across the whole scanned universe).
 *
 * Screen criteria follow ScreenerDesignDoc.md Phase 1 exactly — they are
 * VIEW filters, all default-ON (lib/screener/filters.ts): MA stack with a
 * rising 200-day MA, RS ≥ 90, within 15% of the 52-week high, volume ≥
 * 1.5× average, up-volume accumulation, EPS YoY > 20%, sales YoY > 15%,
 * market cap ≥ $2B, beta > 1, $900M+ monthly dollar volume, and the
 * S&P 500 / Nasdaq above their 200-day MAs. Every symbol with valid bars
 * becomes a `rows` entry; `hits` = the default-filtered subset (the
 * doc's Step-1 candidate list, targeting ~10-30 names).
 *
 * Used by both the intraday Inngest cron and the manual "scan now" action.
 */
import { connectToDatabase } from "@/database/mongoose";
import { Cache } from "@/database/models/ai-cache.model";
import { ScreenerScan, type ScreenerHitData, type ScanResult } from "@/database/models/screener.model";
import {
  getYahooFundamentals,
  getYahooQuotes,
  type YahooFundamentals,
  type YahooQuote,
} from "@/lib/actions/yahoo-finance.actions";
import {
  MIN_MARKET_CAP,
  barsNeedRefresh,
  getCachedBars,
  getScanUniverseSymbols,
  lastBarDateIso,
  mapLimit,
  warmBars,
} from "@/lib/market/universe";
import { applyScreenerFilters, DEFAULT_FILTERS, type ScreenerFilterState } from "@/lib/screener/filters";
import {
  avg,
  beta5y,
  computeScore,
  detectBreakout,
  detectGcRetest,
  detectGoldenCross,
  detectStage2,
  pctFrom52wHigh,
  percentileRank,
  rsi,
  rsScore,
  sma,
} from "@/lib/technical/indicators";

const MIN_VALID_CLOSES = 254; // need 12 months of bars for the RS rating
const GOLDEN_CROSS_WINDOW_DAYS = 15;
const SHORT_CROSS_WINDOW_DAYS = 15;
const BREAKOUT_LOOKBACK = 60; // prior N daily highs = resistance
const DOLLAR_VOLUME_DAYS = 21; // ~1 trading month
const BETA_WINDOW_DAYS = 1260; // ~5 years of trading sessions
const CONCURRENCY = 12; // gentle on Yahoo rate limits
const BARS_FETCH_BUDGET_PER_SCAN = 100; // lazy bar fetches allowed per scan (warms cache)
const FUNDAMENTALS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // YoY growth changes quarterly
const FUNDAMENTALS_FETCH_BUDGET_PER_SCAN = 60; // lazy fundamentals fetches per scan
const FUNDAMENTALS_CONCURRENCY = 6; // gentle on Yahoo quoteSummary rate limits

function lastOrNull(arr: (number | null)[]): number | null {
  return arr[arr.length - 1] ?? null;
}

function prevOrNull(arr: (number | null)[]): number | null {
  return arr[arr.length - 2] ?? null;
}

/** Cached Yahoo fundamentals for a symbol, or null when uncached/expired. */
async function getCachedFundamentals(symbol: string): Promise<YahooFundamentals | null> {
  const cacheKey = `yahoo-fundamentals:${symbol}`;
  const cached = await Cache.findOne({ cacheKey }).lean();
  if (!cached || cached.expireAt <= new Date()) return null;
  return JSON.parse(cached.result) as YahooFundamentals | null;
}

/** Fetch and cache Yahoo fundamentals (lazy warming during a scan, 24h TTL). */
async function warmFundamentals(symbol: string): Promise<YahooFundamentals | null> {
  const cacheKey = `yahoo-fundamentals:${symbol}`;
  const data = await getYahooFundamentals(symbol);
  if (!data) return null;
  await Cache.findOneAndUpdate(
    { cacheKey },
    {
      $set: {
        cacheKey,
        type: "yahoo-fundamentals",
        result: JSON.stringify(data),
        input: JSON.stringify({ symbol }),
        expireAt: new Date(Date.now() + FUNDAMENTALS_CACHE_TTL_MS),
      },
    },
    { upsert: true },
  );
  return data;
}

interface ScanOutcome {
  /** Full row (before the RS percentile gate) or null */
  row: Omit<ScreenerHitData, "rsRating"> | null;
  /** Raw weighted 3/6/12-month return for RS ranking (null when bars too short) */
  rsScore: number | null;
}

/**
 * Scan one symbol. `quote` comes from the batched quote pass; bars come
 * from cache (with a bounded lazy-fetch budget so a cold universe warms
 * itself across scans). Every symbol with valid bars becomes a row — the
 * doc's criteria are all applied later as view filters.
 */
async function scanSymbol(
  symbol: string,
  quote: YahooQuote | undefined,
  barsBudget: { remaining: number },
  marketCloses: number[],
  marketAboveSma200: boolean,
): Promise<ScanOutcome> {
  if (!quote || quote.regularMarketPrice == null) {
    return { row: null, rsScore: null };
  }
  // Defense-in-depth: the universe is gated, but a quote can go stale
  if (quote.marketCap == null || quote.marketCap < MIN_MARKET_CAP) {
    return { row: null, rsScore: null };
  }

  let bars = await getCachedBars(symbol);
  // Refresh when missing OR when the cached tail has gone stale (falls
  // behind the previous trading day) — warmBars fetches only the delta.
  if (bars && barsNeedRefresh(lastBarDateIso(bars)) && barsBudget.remaining > 0) {
    barsBudget.remaining--;
    bars = (await warmBars(symbol)) ?? bars;
  } else if (!bars && barsBudget.remaining > 0) {
    barsBudget.remaining--;
    bars = await warmBars(symbol);
  }
  if (!bars) return { row: null, rsScore: null };

  const closes = bars.map((b) => b.close).filter((v): v is number => v != null);
  const highs = bars.map((b) => b.high).filter((v): v is number => v != null);
  const lows = bars.map((b) => b.low).filter((v): v is number => v != null);
  const volumes = bars.map((b) => b.volume).filter((v): v is number => v != null);

  if (closes.length < MIN_VALID_CLOSES || highs.length < MIN_VALID_CLOSES || lows.length < MIN_VALID_CLOSES) {
    return { row: null, rsScore: null };
  }

  const rs = rsScore(closes);

  const sma20Series = sma(closes, 20);
  const sma50Series = sma(closes, 50);
  const sma150Series = sma(closes, 150);
  const sma200Series = sma(closes, 200);

  const price = quote.regularMarketPrice;
  const sma20Now = lastOrNull(sma20Series);
  const sma50Now = lastOrNull(sma50Series);
  const sma150Now = lastOrNull(sma150Series);
  const sma150Prev = prevOrNull(sma150Series);
  const sma200Now = lastOrNull(sma200Series);
  const sma200Prev = prevOrNull(sma200Series);
  if (sma50Now == null || sma150Now == null || sma200Now == null) {
    return { row: null, rsScore: rs };
  }

  // 200-day MA above its value 21 sessions ago = rising for at least a
  // month (the doc's long-MA-direction criterion). False when the
  // 21-sessions-ago value is unavailable.
  const sma200Prev21 = sma200Series[sma200Series.length - 22] ?? null;
  const sma200Rising = sma200Prev21 != null && sma200Now > sma200Prev21;

  const beta = beta5y(closes, marketCloses, BETA_WINDOW_DAYS);

  const dollarVols: number[] = [];
  for (const b of bars) {
    if (b.close != null && b.volume != null) dollarVols.push(b.close * b.volume);
  }
  // TOTAL dollar volume over the trailing month (completed sessions only,
  // excluding the possibly-forming bar). Needs a full 21-session window.
  const monthDollarVols = dollarVols.slice(-(DOLLAR_VOLUME_DAYS + 1), -1);
  const totalDollarVol1M = monthDollarVols.length < DOLLAR_VOLUME_DAYS
    ? null
    : monthDollarVols.reduce((a, b) => a + b, 0);

  // Volume accumulation (VCP): over the trailing month of completed
  // sessions, the average up-day volume must exceed the average down-day
  // volume — pullbacks happen on shrinking volume, no panic selling.
  let volumeAccumulation = false;
  {
    const upVols: number[] = [];
    const downVols: number[] = [];
    for (let i = Math.max(1, bars.length - DOLLAR_VOLUME_DAYS - 1); i < bars.length - 1; i++) {
      const prev = bars[i - 1];
      const cur = bars[i];
      if (prev.close == null || cur.close == null || cur.volume == null) continue;
      if (cur.close > prev.close) upVols.push(cur.volume);
      else if (cur.close < prev.close) downVols.push(cur.volume);
    }
    if (upVols.length >= 3 && downVols.length >= 3) {
      const upAvg = upVols.reduce((a, b) => a + b, 0) / upVols.length;
      const downAvg = downVols.reduce((a, b) => a + b, 0) / downVols.length;
      volumeAccumulation = upAvg > downAvg;
    }
  }

  const stage2 = detectStage2({
    price,
    sma50: sma50Now,
    sma150: sma150Now,
    sma150Prev: sma150Prev ?? 0,
    sma200: sma200Now,
    sma200Prev: sma200Prev ?? 0,
  });

  const gc20_50 = detectGoldenCross(sma20Series, sma50Series, SHORT_CROSS_WINDOW_DAYS);
  const gc50_200 = detectGoldenCross(sma50Series, sma200Series, GOLDEN_CROSS_WINDOW_DAYS);
  const gcRetest = detectGcRetest({
    lows,
    closes,
    sma50: sma50Series,
    daysSinceCross: gc50_200.daysSinceCross,
  });

  // Resistance = highest high of the prior N sessions (exclude the most
  // recent daily bar, which may still be forming intraday).
  const priorHighs = highs.slice(Math.max(0, highs.length - BREAKOUT_LOOKBACK - 1), highs.length - 1);
  const bk = detectBreakout(price, priorHighs);

  // Previous completed session's volume: the most recent bar that is not
  // today (today's bar may still be forming intraday).
  const todayStr = new Date().toISOString().slice(0, 10);
  let prevDayVolume: number | null = null;
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i];
    if (b.volume == null) continue;
    if (b.date.toISOString().slice(0, 10) === todayStr) continue;
    prevDayVolume = b.volume;
    break;
  }

  // Doc volume criterion (breakout-day volume ≥ 1.5× average) is a
  // COMPLETED-session test: the last completed session's volume vs the
  // trailing 20 completed sessions. The live quote volume would be a
  // partial-day count mid-session and systematically fail the default-on
  // filter during market hours.
  const avgVolume20 = avg(volumes.slice(-21, -1));
  const volumeRatio =
    prevDayVolume != null && avgVolume20 != null && avgVolume20 > 0
      ? prevDayVolume / avgVolume20
      : null;
  const volumeConfirmed = volumeRatio != null && volumeRatio >= 1;

  const score = computeScore({
    stage2,
    gc20_50,
    gc50_200,
    gcRetest,
    breakout: bk.breakout,
    volumeConfirmed,
  });

  return {
    row: {
      symbol,
      name: quote.longName ?? quote.shortName ?? symbol,
      price,
      change: quote.regularMarketChange ?? 0,
      changePercent: quote.regularMarketChangePercent ?? 0,
      marketCap: quote.marketCap,
      stage2,
      gc20_50: gc20_50.fresh,
      gc50_200: gc50_200.fresh,
      gcRetest,
      goldenCrossActive: gc50_200.active,
      daysSinceCross: gc50_200.daysSinceCross,
      breakout: bk.breakout,
      priorHigh: bk.priorHigh,
      volumeConfirmed,
      volumeRatio,
      volume: prevDayVolume,
      score,
      rsi14: rsi(closes, 14),
      sma20: sma20Now,
      sma50: sma50Now,
      sma150: sma150Now,
      sma200: sma200Now,
      pctFrom52wHigh: pctFrom52wHigh(highs, price),
      beta,
      dollarVolume1M: totalDollarVol1M,
      sma200Rising,
      volumeAccumulation,
      marketAboveSma200,
      epsGrowthYoY: null, // merged in scanUniverse's fundamentals pass
      salesGrowthYoY: null,
    },
    rsScore: rs,
  };
}

/** Index close above its 200-day SMA (false when fewer than 200 closes). */
function indexAboveSma200(closes: number[]): boolean {
  if (closes.length < 200) return false;
  const lastClose = closes[closes.length - 1];
  const ma200 = closes.slice(-200).reduce((a, b) => a + b, 0) / 200;
  return lastClose > ma200;
}

/** Scan the live universe: every valid symbol becomes a row; hits = default-filtered subset. */
export async function scanUniverse(): Promise<{
  scanned: number;
  rows: ScreenerHitData[];
  hits: ScreenerHitData[];
  sp500AboveSma200: boolean;
  nasdaqAboveSma200: boolean;
}> {
  await connectToDatabase();

  const symbols = await getScanUniverseSymbols();
  const quotes = await getYahooQuotes(symbols);
  const barsBudget = { remaining: BARS_FETCH_BUDGET_PER_SCAN };

  // S&P 500 benchmark for the 5-year beta, plus the S&P 500 / Nasdaq
  // regime flags — cached like any symbol bars, warmed once per scan when
  // missing. `marketAboveSma200` (both indices above their 200-day MAs)
  // is stamped on every row as the doc's market-environment criterion.
  let marketCloses: number[] = [];
  let sp500AboveSma200 = false;
  {
    let marketBars = await getCachedBars("^GSPC");
    if (!marketBars || barsNeedRefresh(lastBarDateIso(marketBars))) {
      marketBars = (await warmBars("^GSPC")) ?? marketBars;
    }
    if (marketBars) {
      marketCloses = marketBars.map((b) => b.close).filter((v): v is number => v != null);
      sp500AboveSma200 = indexAboveSma200(marketCloses);
    }
  }
  let nasdaqAboveSma200 = false;
  {
    let nasdaqBars = await getCachedBars("^IXIC");
    if (!nasdaqBars || barsNeedRefresh(lastBarDateIso(nasdaqBars))) {
      nasdaqBars = (await warmBars("^IXIC")) ?? nasdaqBars;
    }
    if (nasdaqBars) {
      const nasdaqCloses = nasdaqBars.map((b) => b.close).filter((v): v is number => v != null);
      nasdaqAboveSma200 = indexAboveSma200(nasdaqCloses);
    }
  }
  const marketAboveSma200 = sp500AboveSma200 && nasdaqAboveSma200;

  const outcomes = await mapLimit(symbols, CONCURRENCY, (symbol) =>
    scanSymbol(symbol, quotes.get(symbol.toUpperCase()), barsBudget, marketCloses, marketAboveSma200).catch(
      (error) => {
        console.error(`Screener failed for ${symbol}:`, error);
        return { row: null, rsScore: null } satisfies ScanOutcome;
      },
    ),
  );

  // Rank RS scores across the whole scanned universe (IBD-style percentile)
  const rsScores = outcomes
    .map((o) => o.rsScore)
    .filter((v): v is number => v != null);
  const rows: ScreenerHitData[] = [];
  for (const outcome of outcomes) {
    if (!outcome.row) continue;
    const rsRating = outcome.rsScore != null ? percentileRank(rsScores, outcome.rsScore) : null;
    rows.push({ ...outcome.row, rsRating });
  }

  rows.sort((a, b) => b.score - a.score || b.changePercent - a.changePercent);

  // Fundamentals pass: warm YoY EPS/sales growth for the technical-pass
  // rows only (bounded budget so a cold cache warms itself across scans).
  // Rows we cannot fetch keep nulls and are excluded by the default-on
  // EPS/sales filters until warmed.
  const TECH_GATE: ScreenerFilterState = { ...DEFAULT_FILTERS, epsFilter: false, salesFilter: false };
  const technicalRows = applyScreenerFilters(rows, TECH_GATE);
  const fundBudget = { remaining: FUNDAMENTALS_FETCH_BUDGET_PER_SCAN };
  await mapLimit(technicalRows, FUNDAMENTALS_CONCURRENCY, async (row) => {
    let fund = await getCachedFundamentals(row.symbol);
    if (!fund && fundBudget.remaining > 0) {
      fundBudget.remaining--;
      fund = await warmFundamentals(row.symbol);
    }
    if (!fund) return;
    row.epsGrowthYoY = fund.earningsGrowthYoY;
    row.salesGrowthYoY = fund.revenueGrowthYoY;
  });

  const hits = applyScreenerFilters(rows, DEFAULT_FILTERS);

  return { scanned: symbols.length, rows, hits, sp500AboveSma200, nasdaqAboveSma200 };
}

/** Run a scan and persist it as a ScreenerScan document. */
export async function persistScan(type: "intraday" | "manual"): Promise<ScanResult> {
  const { scanned, rows, hits, sp500AboveSma200, nasdaqAboveSma200 } = await scanUniverse();

  const doc = await ScreenerScan.create({
    type,
    generatedAt: new Date(),
    scanned,
    rows,
    hits,
    sp500AboveSma200,
    nasdaqAboveSma200,
  });

  return {
    scanId: doc.id,
    type,
    generatedAt: doc.generatedAt,
    scanned,
    rows,
    hits,
    sp500AboveSma200,
    nasdaqAboveSma200,
  };
}
