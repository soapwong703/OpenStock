/**
 * Screener view filters for the table.
 *
 * Pure, no I/O — takes the widened scan payload (`rows` from the scan)
 * and a filter state, returns the matching subset. Every criterion is
 * toggleable so the user sees different result sets instantly without a
 * re-scan. The default state is the doc's Phase-1 screen (ScreenerDesignDoc.md)
 * with every criterion ON — it reproduces the scan's persisted `hits`.
 */
import type { ScreenerHitData } from "@/database/models/screener.model";

export interface ScreenerFilterState {
  maStack: boolean;             // price > sma20 > sma50 > sma200
  sma200Rising: boolean;        // 200MA up ≥ 1 month
  rsFilter: boolean;            // RS ≥ minRs
  minRs: number;
  near52wHigh: boolean;         // within maxPctFrom52wHigh of the 52w high
  maxPctFrom52wHigh: number;    // 0-100; matches pctFrom52wHigh >= -value
  volumeFilter: boolean;        // volume ratio ≥ minVolumeRatio
  minVolumeRatio: number;
  accumulationFilter: boolean;  // up-volume > down-volume (VCP)
  epsFilter: boolean;           // EPS YoY > minEpsGrowthPct
  minEpsGrowthPct: number;
  salesFilter: boolean;         // sales YoY > minSalesGrowthPct
  minSalesGrowthPct: number;
  marketCapFilter: boolean;     // cap ≥ minMarketCapB
  minMarketCapB: number;        // floor in billions
  betaFilter: boolean;          // beta > minBeta
  minBeta: number;
  dollarVolFilter: boolean;     // 1-month $vol > minDollarVol1M
  minDollarVol1M: number;       // floor in millions of USD
  marketRegime: boolean;        // S&P 500 & Nasdaq above their 200-day MAs
}

/**
 * Defaults = the doc's Phase-1 screen, all criteria ON. `hits` persisted
 * by the scan is exactly this filter applied at scan time.
 */
export const DEFAULT_FILTERS: ScreenerFilterState = {
  maStack: true,
  sma200Rising: true,
  rsFilter: true,
  minRs: 90,
  near52wHigh: true,
  maxPctFrom52wHigh: 15,
  volumeFilter: true,
  minVolumeRatio: 1.5,
  accumulationFilter: true,
  epsFilter: true,
  minEpsGrowthPct: 20,
  salesFilter: true,
  minSalesGrowthPct: 15,
  marketCapFilter: true,
  minMarketCapB: 2,
  betaFilter: true,
  minBeta: 1,
  dollarVolFilter: true,
  minDollarVol1M: 900,
  marketRegime: true,
};

/** AND of all enabled criteria. Null metrics fail the enabled check. */
export function applyScreenerFilters(
  rows: ScreenerHitData[],
  f: ScreenerFilterState,
): ScreenerHitData[] {
  return rows.filter((r) => {
    if (
      f.maStack &&
      !(r.sma20 != null && r.sma50 != null && r.sma200 != null &&
        r.price > r.sma20 && r.sma20 > r.sma50 && r.sma50 > r.sma200)
    ) {
      return false;
    }
    if (f.sma200Rising && r.sma200Rising !== true) return false;
    if (f.rsFilter && (r.rsRating ?? 0) < f.minRs) return false;
    if (f.near52wHigh && (r.pctFrom52wHigh == null || r.pctFrom52wHigh < -f.maxPctFrom52wHigh)) return false;
    if (f.volumeFilter && (r.volumeRatio == null || r.volumeRatio < f.minVolumeRatio)) return false;
    if (f.accumulationFilter && r.volumeAccumulation !== true) return false;
    if (f.epsFilter && (r.epsGrowthYoY == null || r.epsGrowthYoY <= f.minEpsGrowthPct)) return false;
    if (f.salesFilter && (r.salesGrowthYoY == null || r.salesGrowthYoY <= f.minSalesGrowthPct)) return false;
    if (f.marketCapFilter && (r.marketCap == null || r.marketCap < f.minMarketCapB * 1e9)) return false;
    if (f.betaFilter && (r.beta == null || r.beta <= f.minBeta)) return false;
    if (f.dollarVolFilter && (r.dollarVolume1M == null || r.dollarVolume1M <= f.minDollarVol1M * 1e6)) return false;
    if (f.marketRegime && r.marketAboveSma200 !== true) return false;
    return true;
  });
}

export const FILTER_BOOLEAN_KEYS = [
  "maStack",
  "sma200Rising",
  "rsFilter",
  "near52wHigh",
  "volumeFilter",
  "accumulationFilter",
  "epsFilter",
  "salesFilter",
  "marketCapFilter",
  "betaFilter",
  "dollarVolFilter",
  "marketRegime",
] as const;

export const FILTER_NUMERIC_KEYS = [
  "minRs",
  "maxPctFrom52wHigh",
  "minVolumeRatio",
  "minEpsGrowthPct",
  "minSalesGrowthPct",
  "minMarketCapB",
  "minBeta",
  "minDollarVol1M",
] as const;

/**
 * Validate untrusted persisted filter state (e.g. localStorage) and merge
 * it over DEFAULT_FILTERS. Unknown, missing, or malformed fields fall back
 * to the defaults.
 */
export function sanitizeFilterState(raw: unknown): ScreenerFilterState {
  const out: ScreenerFilterState = { ...DEFAULT_FILTERS };
  if (!raw || typeof raw !== "object") return out;
  const rec = raw as Record<string, unknown>;
  for (const k of FILTER_BOOLEAN_KEYS) {
    if (typeof rec[k] === "boolean") out[k] = rec[k];
  }
  for (const k of FILTER_NUMERIC_KEYS) {
    if (typeof rec[k] === "number" && Number.isFinite(rec[k])) out[k] = rec[k];
  }
  return out;
}

/**
 * Encode a filter state as FLAT, human-readable query params — no JSON,
 * no percent-encoding. Booleans appear as `key=1`/`key=0` only when they
 * differ from the default (all defaults are true, so toggles-off show as
 * `key=0`); numbers only when they differ from the default.
 * Example: `maStack=0&minRs=80&near52wHigh=0&maxPctFrom52wHigh=3`.
 */
export function filtersToUrlParams(f: ScreenerFilterState): URLSearchParams {
  const params = new URLSearchParams();
  for (const k of FILTER_BOOLEAN_KEYS) {
    if (f[k] !== DEFAULT_FILTERS[k]) params.set(k, f[k] ? "1" : "0");
  }
  for (const k of FILTER_NUMERIC_KEYS) {
    if (f[k] !== DEFAULT_FILTERS[k]) params.set(k, String(f[k]));
  }
  return params;
}

/** Whether the query string carries any screener filter params. */
export function filtersInUrl(params: URLSearchParams): boolean {
  return (
    FILTER_BOOLEAN_KEYS.some((k) => params.has(k)) ||
    FILTER_NUMERIC_KEYS.some((k) => params.has(k))
  );
}

/** Parse flat query params back into a full filter state (defaults for absent keys). */
export function filtersFromUrlParams(params: URLSearchParams): ScreenerFilterState {
  const f: ScreenerFilterState = { ...DEFAULT_FILTERS };
  for (const k of FILTER_BOOLEAN_KEYS) {
    const v = params.get(k);
    if (v != null) f[k] = v === "1" || v === "true";
  }
  for (const k of FILTER_NUMERIC_KEYS) {
    const v = params.get(k);
    if (v != null && v !== "") {
      const n = Number(v);
      if (Number.isFinite(n)) f[k] = n;
    }
  }
  return f;
}
