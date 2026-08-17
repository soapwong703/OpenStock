/**
 * Market-wide universe layer.
 *
 * Builds the screener universe from the LIVE US stock listing (Finnhub,
 * refreshed/cached daily) instead of a hardcoded list:
 *  1. fetchUSStockList()   — full US listing, filtered to stocks, cached 24h
 *  2. refreshUniverseChunk() — rolling sweep: batch quotes → $10B gate →
 *     upsert ScreenerUniverse; warms daily bars for gated symbols
 *  3. getScanUniverseSymbols() — the gated universe the scan runs on
 *     (falls back to the legacy constant list until the sweep populates)
 */
import { connectToDatabase } from "@/database/mongoose";
import { Cache } from "@/database/models/ai-cache.model";
import {
  ScreenerUniverse,
  UniverseCursor,
} from "@/database/models/screener-universe.model";
import { SCREENER_UNIVERSE } from "@/lib/constants";
import { getYahooQuotes, getYahooHistoricalBars } from "@/lib/actions/yahoo-finance.actions";

export const MIN_MARKET_CAP = 10_000_000_000; // $10B liquidity gate
export const US_LIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // listing changes rarely
export const BARS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // daily bars change once a day
const QUOTE_CHUNK_SIZE = 2500; // symbols swept per universe run (~50 quote batches)
const BARS_WARM_BUDGET = 150; // bars warmed per universe run
const BARS_WARM_CONCURRENCY = 12;
const MIN_UNIVERSE_SIZE = 20; // fall back to the constant list below this

// Finnhub US listing types that represent equities (not ETFs/funds/warrants).
// Values verified against the live /stock/symbol?exchange=US response.
const STOCK_TYPES = new Set(["Common Stock", "ADR"]);

interface RawFinnhubSymbol {
  symbol?: string;
  description?: string;
  type?: string;
}

export interface UniverseSymbol {
  /** Yahoo-style symbol (dots normalized to dashes, e.g. BRK.B → BRK-B) */
  symbol: string;
  name: string;
}

export interface UniverseRefreshResult {
  processed: number;
  gated: number;
  barsWarmed: number;
  cursorIndex: number;
  total: number;
  error?: string;
}

/** Split an array into fixed-size chunks. */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Pure filter: keep listed stocks, drop funds/instruments, normalize symbols. */
export function filterUsStockList(raw: RawFinnhubSymbol[]): UniverseSymbol[] {
  const seen = new Set<string>();
  const out: UniverseSymbol[] = [];
  for (const item of raw) {
    if (!STOCK_TYPES.has(item.type ?? "")) continue;
    const symbol = item.symbol?.trim().toUpperCase().replace(/\./g, "-");
    const name = item.description?.trim();
    if (!symbol || !name || !/^[A-Z0-9\-^=]+$/.test(symbol)) continue;
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, name });
  }
  return out;
}

function finnhubApiKey(): string {
  return process.env.NEXT_PUBLIC_FINNHUB_API_KEY ?? "";
}

/**
 * Full US stock listing from Finnhub, cached for 24h in the Cache collection.
 * Returns an empty array when the API key is missing or the fetch fails.
 */
export async function fetchUSStockList(): Promise<UniverseSymbol[]> {
  const cacheKey = "finnhub:us-symbols";

  await connectToDatabase();
  const cached = await Cache.findOne({ cacheKey }).lean();
  if (cached && cached.expireAt > new Date()) {
    return JSON.parse(cached.result) as UniverseSymbol[];
  }

  const key = finnhubApiKey();
  if (!key) {
    console.error("Finnhub API key missing — cannot build market universe");
    return [];
  }

  try {
    const res = await fetch(
      `https://finnhub.io/api/v1/stock/symbol?exchange=US&token=${key}`,
      { cache: "no-store" },
    );
    if (!res.ok) {
      console.error(`Finnhub US symbol list failed: ${res.status}`);
      return [];
    }
    const raw = (await res.json()) as RawFinnhubSymbol[];
    const list = filterUsStockList(raw);
    console.log(`🌍 Finnhub US listing: ${raw.length} raw → ${list.length} stocks`);

    await Cache.findOneAndUpdate(
      { cacheKey },
      {
        $set: {
          cacheKey,
          type: "universe-list",
          result: JSON.stringify(list),
          input: JSON.stringify({ source: "finnhub", exchange: "US" }),
          expireAt: new Date(Date.now() + US_LIST_CACHE_TTL_MS),
        },
      },
      { upsert: true },
    );
    return list;
  } catch (error) {
    console.error("Finnhub US symbol list fetch failed:", error);
    return [];
  }
}

/** Run `fn` over items with at most `limit` in flight. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/** The universe the scan runs on: gated DB symbols, or the legacy list. */
export async function getScanUniverseSymbols(): Promise<string[]> {
  await connectToDatabase();
  const docs = await ScreenerUniverse.find({}, { symbol: 1 }).lean();
  const symbols = docs.map((d) => d.symbol);
  if (symbols.length >= MIN_UNIVERSE_SIZE) {
    return symbols;
  }
  return SCREENER_UNIVERSE;
}

/**
 * One rolling sweep step:
 *  - quote the next chunk of the full US listing (batched, paced)
 *  - gate by market cap ≥ $10B and upsert ScreenerUniverse
 *  - warm daily bars (Cache) for gated symbols that are missing them
 */
export async function refreshUniverseChunk(): Promise<UniverseRefreshResult> {
  await connectToDatabase();

  const list = await fetchUSStockList();
  if (list.length === 0) {
    return {
      processed: 0,
      gated: 0,
      barsWarmed: 0,
      cursorIndex: 0,
      total: 0,
      error: "Empty US symbol list (check FINNHUB key / network)",
    };
  }

  // ── Cursor state ────────────────────────────────────────────────────
  let cursor = await UniverseCursor.findOne({ key: "us-symbols" }).lean();
  if (!cursor || cursor.total !== list.length || cursor.index >= list.length) {
    await UniverseCursor.findOneAndUpdate(
      { key: "us-symbols" },
      { $set: { index: 0, total: list.length, updatedAt: new Date() } },
      { upsert: true },
    );
    cursor = await UniverseCursor.findOne({ key: "us-symbols" }).lean();
  }
  const startIndex = cursor?.index ?? 0;

  // ── Quote sweep for this chunk ──────────────────────────────────────
  const chunkSymbols = list.slice(startIndex, startIndex + QUOTE_CHUNK_SIZE);
  const quotes = await getYahooQuotes(chunkSymbols.map((s) => s.symbol));

  const now = new Date();
  const writes: { symbol: string; name: string; marketCap: number; price: number; updatedAt: Date }[] = [];
  for (const sym of chunkSymbols) {
    const quote = quotes.get(sym.symbol);
    if (!quote) continue;
    if (quote.marketCap == null || quote.marketCap < MIN_MARKET_CAP) continue;
    writes.push({
      symbol: sym.symbol,
      name: quote.longName ?? quote.shortName ?? sym.name,
      marketCap: quote.marketCap,
      price: quote.regularMarketPrice ?? 0,
      updatedAt: now,
    });
  }
  if (writes.length > 0) {
    await ScreenerUniverse.bulkWrite(
      writes.map((w) => ({
        updateOne: {
          filter: { symbol: w.symbol },
          update: { $set: w },
          upsert: true,
        },
      })),
    );
  }

  // ── Advance cursor (wrap to 0 after a full pass) ───────────────────
  let nextIndex = startIndex + QUOTE_CHUNK_SIZE;
  if (nextIndex >= list.length) {
    nextIndex = 0;
    // Full pass complete — drop symbols that were not seen this cycle
    // (delisted, or no longer clearing the gate).
    const cutoff = new Date(now.getTime() - US_LIST_CACHE_TTL_MS);
    const removed = await ScreenerUniverse.deleteMany({ updatedAt: { $lt: cutoff } });
    if (removed.deletedCount > 0) {
      console.log(`🧹 Universe cleanup: removed ${removed.deletedCount} stale symbols`);
    }
  }
  await UniverseCursor.updateOne(
    { key: "us-symbols" },
    { $set: { index: nextIndex, total: list.length, updatedAt: new Date() } },
  );

  // ── Warm daily bars for gated symbols missing them ──────────────────
  const gatedDocs = await ScreenerUniverse.find({}, { symbol: 1 }).lean();
  const gatedKeys = gatedDocs.map((d) => `yahoo-bars:${d.symbol}`);
  const cachedDocs = await Cache.find(
    { cacheKey: { $in: gatedKeys } },
    { cacheKey: 1 },
  ).lean();
  const cachedSet = new Set(cachedDocs.map((d) => d.cacheKey));

  const missing = gatedDocs
    .map((d) => d.symbol)
    .filter((sym) => !cachedSet.has(`yahoo-bars:${sym}`))
    .slice(0, BARS_WARM_BUDGET);

  let barsWarmed = 0;
  await mapLimit(missing, BARS_WARM_CONCURRENCY, async (symbol) => {
    const bars = await getYahooHistoricalBars(symbol);
    if (!bars) return;
    await Cache.findOneAndUpdate(
      { cacheKey: `yahoo-bars:${symbol}` },
      {
        $set: {
          cacheKey: `yahoo-bars:${symbol}`,
          type: "yahoo-bars",
          result: JSON.stringify(bars),
          input: JSON.stringify({ symbol }),
          expireAt: new Date(Date.now() + BARS_CACHE_TTL_MS),
        },
      },
      { upsert: true },
    );
    barsWarmed++;
  });

  console.log(
    `🌍 Universe sweep: processed ${chunkSymbols.length}, gated ${writes.length}, ` +
      `cursor ${startIndex} → ${nextIndex}/${list.length}, bars warmed ${barsWarmed}`,
  );

  return {
    processed: chunkSymbols.length,
    gated: writes.length,
    barsWarmed,
    cursorIndex: nextIndex,
    total: list.length,
  };
}
