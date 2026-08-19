"use server";

import YahooFinance from "yahoo-finance2";

const yf = new YahooFinance({
  suppressNotices: ["ripHistorical", "yahooSurvey"],
});

/** Shape returned by yahooFinance.quote() for the fields we need */
export interface YahooQuote {
  regularMarketPrice: number | null;
  regularMarketChange: number | null;
  regularMarketChangePercent: number | null;
  regularMarketVolume: number | null;
  marketCap: number | null;
  shortName?: string;
  longName?: string;
}

/** Shape returned by yahooFinance.chart() for each bar */
export interface YahooBar {
  date: Date;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  adjclose?: number | null;
}

/** Shape returned by yahooFinance.quoteSummary() for the profile fields we need */
export interface YahooCompanyProfile {
  name: string | null;
  marketCap: number | null;
  exchange: string | null;
  currency: string | null;
}

// ── Quote ───────────────────────────────────────────────────────────

function toYahooQuote(raw: unknown): YahooQuote {
  const q = raw as {
    regularMarketPrice?: number | null;
    regularMarketChange?: number | null;
    regularMarketChangePercent?: number | null;
    regularMarketVolume?: number | null;
    marketCap?: number | null;
    shortName?: string;
    longName?: string;
  };
  return {
    regularMarketPrice: q.regularMarketPrice ?? null,
    regularMarketChange: q.regularMarketChange ?? null,
    regularMarketChangePercent: q.regularMarketChangePercent ?? null,
    regularMarketVolume: q.regularMarketVolume ?? null,
    marketCap: q.marketCap ?? null,
    shortName: q.shortName,
    longName: q.longName,
  };
}

/** Uppercased `symbol` field of a raw quote response, or null when absent. */
function symbolOf(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || !("symbol" in raw)) return null;
  const s = raw.symbol;
  return typeof s === "string" && s.trim() ? s.trim().toUpperCase() : null;
}

/**
 * Fetch a real-time stock quote using Yahoo Finance.
 * Returns null on failure (no API key needed).
 *
 * Validation is disabled (`validateResult: false`): Yahoo's strict schema
 * rejects sparse edge-case quotes (e.g. OTC symbols like PGBHF that lack
 * `exchange`/`marketState`), and the library then throws for the whole
 * call. Our consumer reads every field defensively, so unvalidated data
 * is fine — nulls just propagate.
 */
export async function getYahooQuote(
  symbol: string,
): Promise<YahooQuote | null> {
  try {
    const result = await yf.quote(symbol.toUpperCase(), undefined, { validateResult: false });
    return toYahooQuote(result);
  } catch (e) {
    console.error(`❌ Yahoo quote failed for ${symbol}:`, e);
    return null;
  }
}

const QUOTE_BATCH_SIZE = 50;
const QUOTE_BATCH_DELAY_MS = 200;

/**
 * Fetch quotes for many symbols using batched Yahoo requests
 * (~50 symbols per request, paced to be gentle on the API).
 * Returns a Map keyed by UPPERCASE symbol. Symbols Yahoo drops from the
 * response (delisted/invalid) are simply absent from the map.
 */
export async function getYahooQuotes(
  symbols: string[],
): Promise<Map<string, YahooQuote>> {
  const quotes = new Map<string, YahooQuote>();

  for (let i = 0; i < symbols.length; i += QUOTE_BATCH_SIZE) {
    const batch = symbols.slice(i, i + QUOTE_BATCH_SIZE).map((s) => s.toUpperCase());
    try {
      // validateResult: false — a single sparse edge-case quote (e.g. OTC
      // PGBHF missing exchange/marketState) would otherwise fail the
      // library's schema check and drop the ENTIRE 50-symbol batch.
      // toYahooQuote below null-guards every field we consume.
      // (Library's unvalidated overload types the result as `any` — treat
      // it as an opaque array of raw quote objects.)
      const results = (await yf.quote(batch, undefined, { validateResult: false })) as unknown[];
      for (const raw of results) {
        const quote = toYahooQuote(raw);
        const symbol = symbolOf(raw);
        if (symbol && quote.regularMarketPrice != null) {
          quotes.set(symbol, quote);
        }
      }
    } catch (e) {
      console.error(`❌ Yahoo batch quote failed for ${batch.length} symbols:`, e);
    }
    if (i + QUOTE_BATCH_SIZE < symbols.length) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, QUOTE_BATCH_DELAY_MS);
      await promise;
    }
  }

  return quotes;
}

// ── Company Profile ──────────────────────────────────────────────────

/**
 * Fetch company profile (name, market cap, etc.) using Yahoo Finance.
 * Returns null on failure.
 */
export async function getYahooCompanyProfile(
  symbol: string,
): Promise<YahooCompanyProfile | null> {
  try {
    const sym = symbol.toUpperCase();
    const summary = await yf.quoteSummary(sym, {
      modules: ["assetProfile", "price"],
    });

    return {
      name: summary.price?.longName ?? summary.price?.shortName ?? null,
      marketCap: summary.price?.marketCap ?? null,
      exchange: summary.price?.exchangeName ?? null,
      currency: summary.price?.currency ?? null,
    };
  } catch (e) {
    console.error(`❌ Yahoo profile failed for ${symbol}:`, e);
    return null;
  }
}

// ── Fundamentals ────────────────────────────────────────────────────

/** YoY growth percentages from Yahoo quoteSummary financialData. */
export interface YahooFundamentals {
  earningsGrowthYoY: number | null; // EPS growth YoY, already a %
  revenueGrowthYoY: number | null; // revenue growth YoY, already a %
}

/**
 * Fetch YoY earnings/revenue growth for a symbol (quoteSummary
 * `financialData` module). Yahoo returns the growth rates as DECIMAL
 * ratios (e.g. 0.287 = +28.7% YoY) — they are converted to percentage
 * points here so filters like "EPS YoY > 20" work on 20, not 0.2.
 * Returns null on failure or missing data.
 */
export async function getYahooFundamentals(
  symbol: string,
): Promise<YahooFundamentals | null> {
  try {
    const sym = symbol.toUpperCase();
    const summary = await yf.quoteSummary(sym, { modules: ["financialData"] });

    const fin = summary?.financialData;
    if (!fin) return null;

    const pct = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) ? v * 100 : null;

    return {
      earningsGrowthYoY: pct(fin.earningsGrowth),
      revenueGrowthYoY: pct(fin.revenueGrowth),
    };
  } catch (e) {
    console.error(`❌ Yahoo fundamentals failed for ${symbol}:`, e);
    return null;
  }
}

// ── Historical Daily Bars ────────────────────────────────────────────

/**
 * Fetch daily OHLCV bars for a symbol using Yahoo Finance.
 *
 * With no `start`, returns 6 years of daily bars (enough for the 5-year
 * beta window plus indicator warm-up). With a `start` date, returns only
 * the bars from that date onward — the incremental tail used to refresh a
 * cached history instead of re-fetching the full 6 years. Returns null on
 * failure.
 */
export async function getYahooHistoricalBars(
  symbol: string,
  start?: string | Date,
): Promise<YahooBar[] | null> {
  try {
    const sym = symbol.toUpperCase();
    const end = new Date();
    const startDate = start ? new Date(start) : new Date();
    if (!start) startDate.setFullYear(startDate.getFullYear() - 6); // 6 years back
    if (startDate.getTime() > end.getTime()) return [];

    console.log(
      `📡 Yahoo bars ${sym}: fetching from ${startDate.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}${start ? " (delta)" : ""}`,
    );

    const result = await yf.chart(sym, {
      period1: startDate.toISOString().slice(0, 10),
      period2: end.toISOString().slice(0, 10),
      interval: "1d",
    });

    const bars = result.quotes as YahooBar[];
    if (!bars || bars.length === 0) {
      console.log(`📡 Yahoo bars ${sym}: empty response`);
      return null;
    }

    console.log(`✅ Yahoo bars ${sym}: ${bars.length} days`);
    return bars;
  } catch (e) {
    console.error(`❌ Yahoo bars failed for ${symbol}:`, e);
    if (e instanceof Error) {
      console.error(`   Message: ${e.message}`);
      console.error(`   Stack: ${e.stack?.split("\n").slice(0, 3).join("\n")}`);
    }
    return null;
  }
}
