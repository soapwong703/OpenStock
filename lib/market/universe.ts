/**
 * Market-wide universe layer.
 *
 * Builds the screener universe from the LIVE US stock listing (Finnhub,
 * refreshed/cached daily) instead of a hardcoded list:
 *  1. fetchUSStockList()   — full US listing, filtered to stocks, cached 24h
 *  2. refreshUniverseChunk() — rolling sweep: batch quotes → $2B gate →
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
import { getYahooQuotes, getYahooHistoricalBars, type YahooBar } from "@/lib/actions/yahoo-finance.actions";

export const MIN_MARKET_CAP = 2_000_000_000; // $2B liquidity gate
export const US_LIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // listing changes rarely
// History retention only — daily bars are immutable (raw closes don't change
// day-to-day; only splits/mergers touch them), so the 6-year history stays
// cached long-term and refreshes are incremental tails (see warmBars).
// Freshness is date-gated via barsNeedRefresh, not TTL.
export const BARS_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const BARS_MAX_AGE_DAYS = 3; // refresh when the last cached bar is older than this (covers weekends)
const DELTA_OVERLAP_DAYS = 7; // refetch this many days before the last cached bar (picks up revisions/splits)
const DELTA_RETRY_THROTTLE_MS = 24 * 60 * 60 * 1000; // skip repeat delta attempts that found nothing new
export const QUOTE_CHUNK_SIZE = 2500; // symbols swept per universe run (~50 quote batches)
const BARS_WARM_BUDGET = 150; // bars warmed per universe run
const BARS_WARM_CONCURRENCY = 12;
const MIN_UNIVERSE_SIZE = 20; // fall back to the constant list below this

// ── Daily-bar cache (shared with the scan) ───────────────────────────

/** Parse a cached/tail bar list, coercing dates to Date objects. */
function toYahooBars(raw: unknown): YahooBar[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const bars: YahooBar[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    // Boundary: unvalidated cache/tail JSON — read each field defensively.
    const rec = item as Record<string, unknown>;
    const date = typeof rec.date === "string" || rec.date instanceof Date ? new Date(rec.date) : null;
    if (!date || Number.isNaN(date.getTime())) continue;
    bars.push({
      date,
      open: typeof rec.open === "number" ? rec.open : null,
      high: typeof rec.high === "number" ? rec.high : null,
      low: typeof rec.low === "number" ? rec.low : null,
      close: typeof rec.close === "number" ? rec.close : null,
      volume: typeof rec.volume === "number" ? rec.volume : null,
      adjclose: typeof rec.adjclose === "number" ? rec.adjclose : null,
    });
  }
  return bars;
}

/** Parse the cache entry's `input` metadata (symbol, lastBarDate, lastChecked). */
function parseInput(raw: string | undefined): { lastBarDate?: string; lastChecked?: string } {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: { lastBarDate?: string; lastChecked?: string } = {};
    if ("lastBarDate" in parsed && typeof parsed.lastBarDate === "string") out.lastBarDate = parsed.lastBarDate;
    if ("lastChecked" in parsed && typeof parsed.lastChecked === "string") out.lastChecked = parsed.lastChecked;
    return out;
  } catch {
    return {};
  }
}

/** ISO calendar date (YYYY-MM-DD) of the last bar in an ascending series, or null. */
export function lastBarDateIso(bars: { date: Date | string }[] | null | undefined): string | null {
  if (!bars || bars.length === 0) return null;
  const last = bars[bars.length - 1];
  const d = last.date instanceof Date ? last.date : new Date(last.date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Whether cached bars are missing the recent tail. Null/absent → refresh.
 * Cutoff is `today - BARS_MAX_AGE_DAYS`, so a Friday bar stays current
 * through the weekend and the Monday session (the previous trading day),
 * and the next delta runs once the last bar falls behind that window.
 */
export function barsNeedRefresh(lastBarDate: string | null): boolean {
  if (!lastBarDate) return true;
  const cutoff = new Date(Date.now() - BARS_MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);
  return lastBarDate < cutoff;
}

/** Merge a cached history with a fetched tail: dedupe by date, tail wins, ascending. */
export function mergeBars(cached: YahooBar[], tail: YahooBar[]): YahooBar[] {
  const byDate = new Map<string, YahooBar>();
  // Cached first, tail last — a revised bar for an overlapping date wins.
  for (const b of [...cached, ...tail]) {
    const d = b.date instanceof Date ? b.date : new Date(b.date);
    if (Number.isNaN(d.getTime())) continue;
    byDate.set(d.toISOString().slice(0, 10), { ...b, date: d });
  }
  return [...byDate.values()].sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** Daily bars for a symbol from the shared cache, or null when uncached. */
export async function getCachedBars(symbol: string): Promise<YahooBar[] | null> {
  const cacheKey = `yahoo-bars:${symbol}`;
  const cached = await Cache.findOne({ cacheKey }).lean();
  if (!cached || cached.expireAt <= new Date()) return null;
  const bars = toYahooBars(cached.result);
  return bars.length > 0 ? bars : null;
}

/** Persist bars with refresh metadata (lastBarDate, lastChecked) + retention TTL. */
async function saveBars(cacheKey: string, symbol: string, bars: YahooBar[], lastCheckedAt: Date): Promise<void> {
  const lastBarDate = lastBarDateIso(bars);
  await Cache.findOneAndUpdate(
    { cacheKey },
    {
      $set: {
        cacheKey,
        type: "yahoo-bars",
        result: JSON.stringify(bars),
        input: JSON.stringify({ symbol, lastBarDate, lastChecked: lastCheckedAt.toISOString() }),
        expireAt: new Date(Date.now() + BARS_CACHE_TTL_MS),
      },
    },
    { upsert: true },
  );
}

/**
 * Fetch and cache daily bars for a symbol.
 *
 * First fetch: full 6-year history. Later refreshes: only the missing tail
 * — a small overlap window behind the last cached bar through today — which
 * is appended to the cached history (immutable day-to-day; the overlap
 * picks up recent revisions/corporate-action adjustments). A stale bar with
 * nothing new on Yahoo is throttled for 24h so dead symbols don't hammer
 * the API on every scan.
 */
export async function warmBars(symbol: string): Promise<YahooBar[] | null> {
  const cacheKey = `yahoo-bars:${symbol}`;
  const existing = await Cache.findOne({ cacheKey }).lean();

  if (existing) {
    const cached = toYahooBars(existing.result);
    if (cached.length > 0) {
      const lastDate = lastBarDateIso(cached);
      if (!lastDate || !barsNeedRefresh(lastDate)) {
        // Current through the previous trading day — immutable history, no fetch.
        return cached;
      }
      const input = parseInput(existing.input);
      const lastChecked = input.lastChecked ? new Date(input.lastChecked) : null;
      if (lastChecked && Date.now() - lastChecked.getTime() < DELTA_RETRY_THROTTLE_MS) {
        return cached; // recent delta found nothing new — don't retry yet
      }
      // Delta: refetch the tail behind the last cached bar and append.
      const overlapStart = new Date(new Date(`${lastDate}T00:00:00Z`).getTime() - DELTA_OVERLAP_DAYS * 86_400_000);
      const tail = await getYahooHistoricalBars(symbol, overlapStart);
      if (!tail) return cached;
      const merged = mergeBars(cached, tail);
      await saveBars(cacheKey, symbol, merged, new Date());
      return merged;
    }
  }

  // No usable cached history — full 6-year fetch.
  const bars = await getYahooHistoricalBars(symbol);
  if (!bars) return null;
  await saveBars(cacheKey, symbol, bars, new Date());
  return bars;
}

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
 *  - gate by market cap ≥ $2B and upsert ScreenerUniverse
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

  // ── Warm daily bars for gated symbols missing them or with a stale tail ──
  // Missing → full 6-year fetch; stale (last bar older than the cutoff) →
  // incremental delta via warmBars. `input.lastBarDate` is a cheap marker so
  // staleness is checked without parsing every cached history.
  const gatedDocs = await ScreenerUniverse.find({}, { symbol: 1 }).lean();
  const gatedKeys = gatedDocs.map((d) => `yahoo-bars:${d.symbol}`);
  const cachedDocs = await Cache.find(
    { cacheKey: { $in: gatedKeys } },
    { cacheKey: 1, input: 1 },
  ).lean();
  const cachedByKey = new Map(cachedDocs.map((d) => [d.cacheKey, d]));

  const toWarm = gatedDocs
    .map((d) => d.symbol)
    .filter((sym) => {
      const cached = cachedByKey.get(`yahoo-bars:${sym}`);
      if (!cached) return true; // no history yet — full fetch
      const input = parseInput(cached.input);
      return barsNeedRefresh(input.lastBarDate ?? null); // stale tail — delta
    })
    .slice(0, BARS_WARM_BUDGET);

  let barsWarmed = 0;
  await mapLimit(toWarm, BARS_WARM_CONCURRENCY, async (symbol) => {
    const bars = await warmBars(symbol);
    if (bars) barsWarmed++;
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
