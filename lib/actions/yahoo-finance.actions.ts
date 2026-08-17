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

/**
 * Fetch a real-time stock quote using Yahoo Finance.
 * Returns null on failure (no API key needed).
 */
export async function getYahooQuote(
  symbol: string,
): Promise<YahooQuote | null> {
  try {
    const result = await yf.quote(symbol.toUpperCase());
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
      const results = await yf.quote(batch);
      for (const raw of results as unknown[]) {
        const quote = toYahooQuote(raw);
        const symbol = (raw as { symbol?: string }).symbol?.toUpperCase();
        if (symbol && quote.regularMarketPrice != null) {
          quotes.set(symbol, quote);
        }
      }
    } catch (e) {
      console.error(`❌ Yahoo batch quote failed for ${batch.length} symbols:`, e);
    }
    if (i + QUOTE_BATCH_SIZE < symbols.length) {
      await new Promise((resolve) => setTimeout(resolve, QUOTE_BATCH_DELAY_MS));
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

// ── Historical Daily Bars ────────────────────────────────────────────

/**
 * Fetch daily OHLCV bars for a symbol using Yahoo Finance.
 * Returns at least 250 bars for computing indicators, or null on failure.
 */
export async function getYahooHistoricalBars(
  symbol: string,
): Promise<YahooBar[] | null> {
  try {
    const sym = symbol.toUpperCase();
    const end = new Date();
    const start = new Date();
    start.setFullYear(start.getFullYear() - 2); // 2 years back

    console.log(
      `📡 Yahoo bars ${sym}: fetching from ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`,
    );

    const result = await yf.chart(sym, {
      period1: start.toISOString().slice(0, 10),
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
