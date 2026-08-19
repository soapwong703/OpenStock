/**
 * Pure client-side sorting for the screener table.
 *
 * No I/O. Applied AFTER filtering (see lib/screener/filters.ts); a null
 * sort preserves the scan's original order. Null metrics always sort last,
 * regardless of direction.
 */
import type { ScreenerHitData } from "@/database/models/screener.model";

export type ScreenerSortKey =
  | "score"
  | "rsRating"
  | "symbol"
  | "price"
  | "changePercent"
  | "marketCap"
  | "volume"
  | "rsi14"
  | "pctFrom52wHigh";

export type ScreenerSortDir = "asc" | "desc";

export interface ScreenerSort {
  key: ScreenerSortKey;
  dir: ScreenerSortDir;
}

const ACCESSORS: Record<ScreenerSortKey, (r: ScreenerHitData) => number | string | null> = {
  score: (r) => r.score,
  rsRating: (r) => r.rsRating,
  symbol: (r) => r.symbol,
  price: (r) => r.price,
  changePercent: (r) => r.changePercent,
  marketCap: (r) => r.marketCap,
  volume: (r) => r.volume,
  rsi14: (r) => r.rsi14,
  pctFrom52wHigh: (r) => r.pctFrom52wHigh,
};

/**
 * Sort rows by `sort`. Returns the input array untouched (same reference)
 * when sort is null, preserving the scan's original order.
 */
export function sortRows(rows: ScreenerHitData[], sort: ScreenerSort | null): ScreenerHitData[] {
  if (!sort) return rows;
  const { key, dir } = sort;
  const mult = dir === "asc" ? 1 : -1;
  const accessor = ACCESSORS[key];
  return [...rows].sort((a, b) => {
    const va = accessor(a);
    const vb = accessor(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1; // nulls always last
    if (vb == null) return -1;
    if (typeof va === "string" || typeof vb === "string") {
      return String(va).localeCompare(String(vb)) * mult;
    }
    return (va < vb ? -1 : va > vb ? 1 : 0) * mult;
  });
}
