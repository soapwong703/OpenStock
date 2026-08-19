/**
 * Client-side ticker search for the screener table.
 *
 * Pure, no I/O — case-insensitive substring match on the stock ticker
 * (symbol). Empty or whitespace-only queries return the input unchanged,
 * so the panel filters remain the only gate.
 */
import type { ScreenerHitData } from "@/database/models/screener.model";

export function searchRowsBySymbol(rows: ScreenerHitData[], query: string): ScreenerHitData[] {
  const q = query.trim().toUpperCase();
  if (!q) return rows;
  return rows.filter((r) => r.symbol.toUpperCase().includes(q));
}
