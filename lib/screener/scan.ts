/**
 * Screener scan engine.
 *
 * Scans the LIVE market universe (ScreenerUniverse, gated to market cap
 * ≥ $10B by lib/market/universe.ts — falls back to the legacy constant
 * list until the sweep populates). Bars come from the shared `yahoo-bars:`
 * cache; quotes are fetched in paced batches; live price/volume overlay
 * keeps the signals fresh throughout the trading day.
 *
 * Per-symbol signals: Stage 2, GC-20/50, GC-50/200, GC-retest, breakout,
 * volume confirmation, RSI, and an IBD-style RS rating (weighted 3/6/12-
 * month return percentile-ranked across the whole scanned universe).
 * Hard filters: market cap ≥ $10B, RS Rating > 95, score ≥ 2.
 *
 * Used by both the intraday Inngest cron and the manual "scan now" action.
 */
import { connectToDatabase } from "@/database/mongoose";
import { Cache } from "@/database/models/ai-cache.model";
import { ScreenerScan, type ScreenerHitData, type ScanResult } from "@/database/models/screener.model";
import { getYahooHistoricalBars, getYahooQuotes, type YahooQuote } from "@/lib/actions/yahoo-finance.actions";
import {
  BARS_CACHE_TTL_MS,
  MIN_MARKET_CAP,
  getScanUniverseSymbols,
  mapLimit,
} from "@/lib/market/universe";
import {
  avg,
  computeScore,
  detectBreakout,
  detectGcRetest,
  detectGoldenCross,
  detectStage2,
  percentileRank,
  rsi,
  rsScore,
  sma,
} from "@/lib/technical/indicators";

const MIN_VALID_CLOSES = 254; // need 12 months of bars for the RS rating
const GOLDEN_CROSS_WINDOW_DAYS = 15;
const SHORT_CROSS_WINDOW_DAYS = 15;
const BREAKOUT_LOOKBACK = 60; // prior N daily highs = resistance
const MIN_SCORE = 2; // a hit needs at least one meaningful signal
const MIN_RS_RATING = 95; // top ~5% by 12-month relative strength
const CONCURRENCY = 12; // gentle on Yahoo rate limits
const BARS_FETCH_BUDGET_PER_SCAN = 100; // lazy bar fetches allowed per scan (warms cache)

function lastOrNull(arr: (number | null)[]): number | null {
  return arr[arr.length - 1] ?? null;
}

function prevOrNull(arr: (number | null)[]): number | null {
  return arr[arr.length - 2] ?? null;
}

/** Daily bars for a symbol from the shared cache, or null when uncached. */
async function getCachedBars(symbol: string) {
  const cacheKey = `yahoo-bars:${symbol}`;
  const cached = await Cache.findOne({ cacheKey }).lean();
  if (!cached || cached.expireAt <= new Date()) return null;
  return JSON.parse(cached.result) as Awaited<ReturnType<typeof getYahooHistoricalBars>>;
}

/** Fetch and cache daily bars (lazy warming during a scan). */
async function warmBars(symbol: string) {
  const cacheKey = `yahoo-bars:${symbol}`;
  const bars = await getYahooHistoricalBars(symbol);
  if (!bars) return null;
  await Cache.findOneAndUpdate(
    { cacheKey },
    {
      $set: {
        cacheKey,
        type: "yahoo-bars",
        result: JSON.stringify(bars),
        input: JSON.stringify({ symbol }),
        expireAt: new Date(Date.now() + BARS_CACHE_TTL_MS),
      },
    },
    { upsert: true },
  );
  return bars;
}

interface ScanOutcome {
  /** Qualified hit (before the RS percentile gate) or null */
  hit: Omit<ScreenerHitData, "rsRating"> | null;
  /** Raw weighted 3/6/12-month return for RS ranking (null when bars too short) */
  rsScore: number | null;
}

/**
 * Scan one symbol. `quote` comes from the batched quote pass; bars come
 * from cache (with a bounded lazy-fetch budget so a cold universe warms
 * itself across scans).
 */
async function scanSymbol(
  symbol: string,
  quote: YahooQuote | undefined,
  barsBudget: { remaining: number },
): Promise<ScanOutcome> {
  if (!quote || quote.regularMarketPrice == null) {
    return { hit: null, rsScore: null };
  }
  // Defense-in-depth: the universe is gated, but a quote can go stale
  if (quote.marketCap == null || quote.marketCap < MIN_MARKET_CAP) {
    return { hit: null, rsScore: null };
  }

  let bars = await getCachedBars(symbol);
  if (!bars && barsBudget.remaining > 0) {
    barsBudget.remaining--;
    bars = await warmBars(symbol);
  }
  if (!bars) return { hit: null, rsScore: null };

  const closes = bars.map((b) => b.close).filter((v): v is number => v != null);
  const highs = bars.map((b) => b.high).filter((v): v is number => v != null);
  const lows = bars.map((b) => b.low).filter((v): v is number => v != null);
  const volumes = bars.map((b) => b.volume).filter((v): v is number => v != null);

  if (closes.length < MIN_VALID_CLOSES || highs.length < MIN_VALID_CLOSES || lows.length < MIN_VALID_CLOSES) {
    return { hit: null, rsScore: null };
  }

  const rs = rsScore(closes);

  const sma20Series = sma(closes, 20);
  const sma50Series = sma(closes, 50);
  const sma150Series = sma(closes, 150);
  const sma200Series = sma(closes, 200);

  const price = quote.regularMarketPrice;
  const sma50Now = lastOrNull(sma50Series);
  const sma150Now = lastOrNull(sma150Series);
  const sma150Prev = prevOrNull(sma150Series);
  const sma200Now = lastOrNull(sma200Series);
  const sma200Prev = prevOrNull(sma200Series);
  if (sma50Now == null || sma150Now == null || sma200Now == null) {
    return { hit: null, rsScore: rs };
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

  const avgVolume20 = avg(volumes.slice(-20));
  const volumeRatio =
    quote.regularMarketVolume != null && avgVolume20 != null && avgVolume20 > 0
      ? quote.regularMarketVolume / avgVolume20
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
  if (score < MIN_SCORE) {
    return { hit: null, rsScore: rs };
  }

  return {
    hit: {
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
      score,
      rsi14: rsi(closes, 14),
      sma50: sma50Now,
      sma200: sma200Now,
    },
    rsScore: rs,
  };
}

/** Scan the live universe and return the qualifying hits (RS > 95). */
export async function scanUniverse(): Promise<{ scanned: number; hits: ScreenerHitData[] }> {
  await connectToDatabase();

  const symbols = await getScanUniverseSymbols();
  const quotes = await getYahooQuotes(symbols);
  const barsBudget = { remaining: BARS_FETCH_BUDGET_PER_SCAN };

  const outcomes = await mapLimit(symbols, CONCURRENCY, (symbol) =>
    scanSymbol(symbol, quotes.get(symbol.toUpperCase()), barsBudget).catch((error) => {
      console.error(`Screener failed for ${symbol}:`, error);
      return { hit: null, rsScore: null } satisfies ScanOutcome;
    }),
  );

  // Rank RS scores across the whole scanned universe (IBD-style percentile)
  const rsScores = outcomes
    .map((o) => o.rsScore)
    .filter((v): v is number => v != null);
  const withRating: ScreenerHitData[] = [];
  for (const outcome of outcomes) {
    if (!outcome.hit) continue;
    const rsRating = outcome.rsScore != null ? percentileRank(rsScores, outcome.rsScore) : null;
    if (rsRating == null || rsRating < MIN_RS_RATING) continue;
    withRating.push({ ...outcome.hit, rsRating });
  }

  const hits = withRating.sort((a, b) => b.score - a.score || b.changePercent - a.changePercent);

  return { scanned: symbols.length, hits };
}

/** Run a scan and persist it as a ScreenerScan document. */
export async function persistScan(type: "intraday" | "manual"): Promise<ScanResult> {
  const { scanned, hits } = await scanUniverse();

  const doc = await ScreenerScan.create({
    type,
    generatedAt: new Date(),
    scanned,
    hits,
  });

  return {
    scanId: doc.id,
    type,
    generatedAt: doc.generatedAt,
    scanned,
    hits,
  };
}
