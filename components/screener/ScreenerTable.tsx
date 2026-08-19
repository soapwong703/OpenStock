"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ScreenerScanData, ScreenerHitData } from "@/database/models/screener.model";
import {
  applyScreenerFilters,
  DEFAULT_FILTERS,
  filtersFromUrlParams,
  filtersInUrl,
  filtersToUrlParams,
  sanitizeFilterState,
  type ScreenerFilterState,
} from "@/lib/screener/filters";
import { sortRows, type ScreenerSort, type ScreenerSortKey } from "@/lib/screener/sort";
import { searchRowsBySymbol } from "@/lib/screener/search";
import { formatCurrency, formatMarketCapValue } from "@/lib/utils";
import WatchlistButton from "@/components/WatchlistButton";

function SignalBadge({ on, label, className }: { on: boolean; label: string; className: string }) {
  if (!on) return null;
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${className}`}>
      {label}
    </span>
  );
}

function ToggleChip({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors border ${
        on
          ? "bg-teal-500/15 border-teal-500/40 text-teal-300"
          : "border-gray-800 text-gray-400 hover:text-gray-200 hover:border-gray-700"
      }`}
    >
      {label}
    </button>
  );
}

function NumField({
  label,
  value,
  onChange,
  step = 1,
  suffix,
  className = "",
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  step?: number;
  suffix?: string;
  className?: string;
}) {
  return (
    <label className={`flex items-center gap-1.5 text-xs text-gray-400 ${className}`}>
      {label ? <span>{label}</span> : null}
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-16 rounded-md border border-gray-800 bg-gray-950 px-2 py-1 text-xs text-gray-200 focus:border-teal-500/50 focus:outline-none"
      />
      {suffix ? <span>{suffix}</span> : null}
    </label>
  );
}

/** Non-interactive status chip for the scan's market-regime flags. */
function RegimeChip({ label, value }: { label: string; value: boolean | undefined }) {
  const text = value === undefined ? "—" : value ? "✓" : "✗";
  const tone =
    value === undefined
      ? "border-gray-800 text-gray-600"
      : value
        ? "border-emerald-500/40 text-emerald-400"
        : "border-red-500/40 text-red-400";
  return (
    <span className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${tone}`}>
      {label} {text}
    </span>
  );
}

const SORT_DEFAULT_DIR: Record<ScreenerSortKey, "asc" | "desc"> = {
  score: "desc",
  rsRating: "desc",
  symbol: "asc",
  price: "desc",
  changePercent: "desc",
  marketCap: "desc",
  volume: "desc",
  rsi14: "desc",
  pctFrom52wHigh: "desc",
};

function SortableHeader({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: ScreenerSortKey;
  sort: ScreenerSort | null;
  onSort: (key: ScreenerSortKey) => void;
}) {
  const active = sort?.key === sortKey;
  return (
    <th
      aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}
      className="sticky top-0 z-10 bg-gray-950 px-4 py-3 font-semibold tracking-wide"
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 uppercase tracking-wide text-inherit hover:text-teal-300 transition-colors"
      >
        {label}
        {active && <span className="text-[10px] text-teal-400">{sort!.dir === "asc" ? "↑" : "↓"}</span>}
      </button>
    </th>
  );
}

function Row({ hit }: { hit: ScreenerHitData }) {
  const positive = hit.changePercent >= 0;
  const changeClass = positive ? "text-green-400" : "text-red-400";
  const nearHigh = hit.pctFrom52wHigh != null && hit.pctFrom52wHigh >= 0;
  const scoreParts: string[] = [];
  if (hit.stage2) scoreParts.push("Stage 2 (+3)");
  if (hit.gc20_50) scoreParts.push("GC-20/50 (+1)");
  if (hit.gc50_200) scoreParts.push("GC-50/200 fresh (+2)");
  else if (hit.goldenCrossActive) scoreParts.push("GC-50/200 active (+1)");
  if (hit.gcRetest) scoreParts.push("Retest (+2)");
  if (hit.breakout && hit.volumeConfirmed) scoreParts.push("Breakout + vol (+3)");
  else if (hit.breakout) scoreParts.push("Breakout (+1)");
  else if (hit.volumeConfirmed) scoreParts.push("Volume (+1)");
  const scoreTitle =
    scoreParts.length > 0 ? `Score ${hit.score}: ${scoreParts.join(", ")}` : `Score ${hit.score}`;

  return (
    <tr className="hover:bg-white/5 transition-colors">
      <td className="px-4 py-3">
        <span
          title={scoreTitle}
          className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-teal-500/15 text-teal-300 font-bold text-sm"
        >
          {hit.score}
        </span>
      </td>
      <td className="px-4 py-3">
        <span className={`font-mono font-bold text-sm ${(hit.rsRating ?? 0) >= 95 ? "text-emerald-400" : "text-gray-400"}`}>
          {hit.rsRating ?? "—"}
        </span>
      </td>
      <td className="px-4 py-3">
        <Link href={`/stocks/${hit.symbol}`} className="block group">
          <span className="font-mono font-semibold text-white group-hover:text-teal-400 transition-colors">
            {hit.symbol}
          </span>
          <span className="block text-xs text-gray-500 max-w-[220px] truncate">{hit.name}</span>
        </Link>
      </td>
      <td className="px-4 py-3 text-white font-medium">{formatCurrency(hit.price)}</td>
      <td className={`px-4 py-3 font-medium ${changeClass}`}>
        {positive ? "+" : ""}
        {hit.changePercent.toFixed(2)}%
      </td>
      <td className="px-4 py-3 text-gray-400">
        {hit.marketCap != null ? formatMarketCapValue(hit.marketCap) : "—"}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap gap-1">
          <SignalBadge on={hit.stage2} label="Stage 2" className="bg-teal-500/15 text-teal-300 border border-teal-500/30" />
          <SignalBadge on={hit.gc20_50} label="GC-20/50" className="bg-blue-500/15 text-blue-300 border border-blue-500/30" />
          <SignalBadge on={hit.gc50_200} label="GC-50/200" className="bg-indigo-500/15 text-indigo-300 border border-indigo-500/30" />
          <SignalBadge on={hit.gcRetest} label="Retest" className="bg-cyan-500/15 text-cyan-300 border border-cyan-500/30" />
          <SignalBadge on={hit.breakout} label="Breakout" className="bg-yellow-500/15 text-yellow-300 border border-yellow-500/30" />
          <SignalBadge on={hit.volumeConfirmed} label="Vol" className="bg-purple-500/15 text-purple-300 border border-purple-500/30" />
        </div>
      </td>
      <td className="px-4 py-3 text-gray-400 text-sm">
        <div>{hit.volume != null ? <span className="text-gray-300">{formatVolume(hit.volume)}</span> : "—"}</div>
        {hit.volumeRatio != null && <div className="text-xs text-gray-600">{hit.volumeRatio.toFixed(1)}×</div>}
      </td>
      <td className="px-4 py-3 text-gray-400 text-sm">{hit.rsi14 != null ? hit.rsi14.toFixed(0) : "—"}</td>
      <td className="px-4 py-3 text-gray-400 text-sm">
        {hit.pctFrom52wHigh != null ? (
          <span className={nearHigh ? "text-teal-400" : "text-gray-500"}>{hit.pctFrom52wHigh.toFixed(1)}%</span>
        ) : (
          "—"
        )}
      </td>
      <td className="px-4 py-3 text-gray-500 text-xs">
        <div>20: {hit.sma20 != null ? formatCurrency(hit.sma20) : "—"}</div>
        <div>50: {hit.sma50 != null ? formatCurrency(hit.sma50) : "—"}</div>
        <div>200: {hit.sma200 != null ? formatCurrency(hit.sma200) : "—"}</div>
      </td>
      <td className="px-4 py-3 text-right">
        <WatchlistButton symbol={hit.symbol} company={hit.name} isInWatchlist={false} type="icon" />
      </td>
    </tr>
  );
}

const STORAGE_KEY = "screener:filters";

function formatVolume(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(Math.round(n));
}

function loadSavedFilters(): ScreenerFilterState {
  if (typeof window === "undefined") return DEFAULT_FILTERS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? sanitizeFilterState(JSON.parse(raw)) : DEFAULT_FILTERS;
  } catch {
    return DEFAULT_FILTERS;
  }
}

export default function ScreenerTable({ scan }: { scan: ScreenerScanData | null }) {
  // Filters apply to the table instantly; every change is persisted (URL
  // param for shareable views + localStorage so the panel restores
  // pre-selected on the next visit).
  const router = useRouter();
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<ScreenerFilterState>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<ScreenerSort | null>(null);
  const [query, setQuery] = useState("");

  // Restore filters after mount (keeps SSR and first client render
  // identical, avoiding a hydration mismatch). Precedence: URL param > localStorage.
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString());
    const saved = filtersInUrl(params) ? filtersFromUrlParams(params) : loadSavedFilters();
    setFilters(saved);
    // Keep localStorage in sync when this visit was restored from a URL.
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Old scan docs (pre-`rows`) only have `hits`; newer ones carry the full payload.
  const source = scan && scan.rows && scan.rows.length > 0 ? scan.rows : (scan?.hits ?? []);

  const rows = useMemo(() => applyScreenerFilters(source, filters), [source, filters]);
  const searchedRows = useMemo(() => searchRowsBySymbol(rows, query), [rows, query]);
  const sortedRows = useMemo(() => sortRows(searchedRows, sort), [searchedRows, sort]);

  const handleSort = (key: ScreenerSortKey) => {
    setSort((s) => {
      if (s && s.key === key) return { key, dir: s.dir === "asc" ? "desc" : "asc" };
      return { key, dir: SORT_DEFAULT_DIR[key] };
    });
  };

  const persist = (next: ScreenerFilterState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable (e.g. private mode) — filters still apply this visit.
    }
    // Flat, readable params — no JSON, no percent-encoding in the URL.
    const qs = filtersToUrlParams(next).toString();
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  };

  const toggle = (key: keyof ScreenerFilterState) => {
    const next = { ...filters, [key]: !filters[key] };
    setFilters(next);
    persist(next);
  };

  const setNum = (key: keyof ScreenerFilterState, raw: string) => {
    const value = Number(raw);
    const next = { ...filters, [key]: raw === "" || Number.isNaN(value) ? (filters[key] as number) : value };
    setFilters(next);
    persist(next);
  };

  const reset = () => {
    setFilters(DEFAULT_FILTERS);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    router.replace("?", { scroll: false });
  };

  if (!scan) {
    return (
      <div className="rounded-xl border border-gray-800 bg-gray-950 p-12 text-center">
        <p className="text-gray-300 font-medium">No scan results yet</p>
        <p className="text-sm text-gray-500 mt-2">
          Run a scan now, or wait for the next scheduled scan (every 30 min during market hours).
        </p>
      </div>
    );
  }

  // Explicit locale + timezone so server and client render identical text
  // (unpinned toLocaleString differs between Node and the browser locale).
  const scannedAt = new Date(scan.generatedAt).toLocaleString("en-US", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gray-800 bg-gray-950/60 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Trend</span>
          <ToggleChip on={filters.maStack} onClick={() => toggle("maStack")} label="MA stack" />
          <ToggleChip on={filters.sma200Rising} onClick={() => toggle("sma200Rising")} label="200MA ↑" />
          <ToggleChip on={filters.rsFilter} onClick={() => toggle("rsFilter")} label="RS ≥" />
          <NumField value={String(filters.minRs)} onChange={(v) => setNum("minRs", v)} />
          <ToggleChip on={filters.near52wHigh} onClick={() => toggle("near52wHigh")} label="Near high" />
          <NumField value={String(filters.maxPctFrom52wHigh)} onChange={(v) => setNum("maxPctFrom52wHigh", v)} step={0.5} suffix="%" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Price/Vol</span>
          <ToggleChip on={filters.volumeFilter} onClick={() => toggle("volumeFilter")} label="Vol ≥" />
          <NumField value={String(filters.minVolumeRatio)} onChange={(v) => setNum("minVolumeRatio", v)} step={0.1} suffix="×" />
          <ToggleChip on={filters.accumulationFilter} onClick={() => toggle("accumulationFilter")} label="Accumulation" />
          <ToggleChip on={filters.dollarVolFilter} onClick={() => toggle("dollarVolFilter")} label="1M $vol >" />
          <NumField label="$" value={String(filters.minDollarVol1M)} onChange={(v) => setNum("minDollarVol1M", v)} suffix="M" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Fundamentals</span>
          <ToggleChip on={filters.epsFilter} onClick={() => toggle("epsFilter")} label="EPS >" />
          <NumField value={String(filters.minEpsGrowthPct)} onChange={(v) => setNum("minEpsGrowthPct", v)} suffix="%" />
          <ToggleChip on={filters.salesFilter} onClick={() => toggle("salesFilter")} label="Sales >" />
          <NumField value={String(filters.minSalesGrowthPct)} onChange={(v) => setNum("minSalesGrowthPct", v)} suffix="%" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Market</span>
          <ToggleChip on={filters.marketCapFilter} onClick={() => toggle("marketCapFilter")} label="Mkt cap ≥" />
          <NumField label="$" value={String(filters.minMarketCapB)} onChange={(v) => setNum("minMarketCapB", v)} suffix="B" />
          <ToggleChip on={filters.betaFilter} onClick={() => toggle("betaFilter")} label="Beta >" />
          <NumField value={String(filters.minBeta)} onChange={(v) => setNum("minBeta", v)} step={0.1} />
          <ToggleChip on={filters.marketRegime} onClick={() => toggle("marketRegime")} label="Market regime" />
          <RegimeChip
            label="S&P > 200MA"
            value={typeof scan.sp500AboveSma200 === "boolean" ? scan.sp500AboveSma200 : undefined}
          />
          <RegimeChip
            label="Nasdaq > 200MA"
            value={typeof scan.nasdaqAboveSma200 === "boolean" ? scan.nasdaqAboveSma200 : undefined}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg px-3 py-1.5 text-xs font-medium border border-gray-800 text-gray-400 hover:text-gray-200 hover:border-gray-700 transition-colors"
          >
            Reset
          </button>
          <span className="text-xs text-gray-600">
            Filters apply instantly · settings saved for your next visit &amp; shareable via URL
          </span>
          <label className="ml-auto flex items-center gap-1.5 text-xs text-gray-400">
            <span>Ticker</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. NVDA"
              aria-label="Search rows by stock ticker"
              className="w-40 rounded-md border border-gray-800 bg-gray-950 px-2 py-1 text-xs text-gray-200 placeholder-gray-600 focus:border-teal-500/50 focus:outline-none"
            />
          </label>
        </div>
        <p className="text-xs text-gray-500">
          Last scan {scannedAt} · {source.length} scanned · {searchedRows.length} matching
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-gray-800 bg-gray-950 p-12 text-center text-sm text-gray-500">
          No rows match the current filters in the latest scan.
        </div>
      ) : searchedRows.length === 0 ? (
        <div className="rounded-xl border border-gray-800 bg-gray-950 p-12 text-center text-sm text-gray-500">
          No rows match &quot;{query.trim()}&quot; in the latest scan.
        </div>
      ) : (
        <div className="overflow-x-auto overflow-y-auto max-h-[72vh] rounded-xl border border-gray-800 bg-black/40">
          <table className="w-full text-left text-sm border-collapse min-w-[900px]">
            <thead className="text-gray-400 font-medium border-b border-gray-800">
              <tr>
                <SortableHeader label="Score" sortKey="score" sort={sort} onSort={handleSort} />
                <SortableHeader label="RS" sortKey="rsRating" sort={sort} onSort={handleSort} />
                <SortableHeader label="Symbol" sortKey="symbol" sort={sort} onSort={handleSort} />
                <SortableHeader label="Price" sortKey="price" sort={sort} onSort={handleSort} />
                <SortableHeader label="Chg %" sortKey="changePercent" sort={sort} onSort={handleSort} />
                <SortableHeader label="Mkt Cap" sortKey="marketCap" sort={sort} onSort={handleSort} />
                <th className="sticky top-0 z-10 bg-gray-950 px-4 py-3 font-semibold tracking-wide">Signals</th>
                <SortableHeader label="Vol" sortKey="volume" sort={sort} onSort={handleSort} />
                <SortableHeader label="RSI" sortKey="rsi14" sort={sort} onSort={handleSort} />
                <SortableHeader label="52w %" sortKey="pctFrom52wHigh" sort={sort} onSort={handleSort} />
                <th className="sticky top-0 z-10 bg-gray-950 px-4 py-3 font-semibold tracking-wide">SMA 20/50/200</th>
                <th className="sticky top-0 z-10 bg-gray-950 px-4 py-3 text-right font-semibold tracking-wide">Watch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {sortedRows.map((hit) => (
                <Row key={hit.symbol} hit={hit} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
