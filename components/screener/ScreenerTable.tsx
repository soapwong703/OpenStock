"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ScreenerScanData, ScreenerHitData } from "@/database/models/screener.model";
import { formatCurrency, formatMarketCapValue } from "@/lib/utils";
import WatchlistButton from "@/components/WatchlistButton";

type FilterKey = "all" | "stage2" | "golden" | "breakout";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "stage2", label: "Stage 2" },
  { key: "golden", label: "Golden Cross" },
  { key: "breakout", label: "Breakout" },
];

function SignalBadge({ on, label, className }: { on: boolean; label: string; className: string }) {
  if (!on) return null;
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${className}`}>
      {label}
    </span>
  );
}

function Row({ hit }: { hit: ScreenerHitData }) {
  const positive = hit.changePercent >= 0;
  const changeClass = positive ? "text-green-400" : "text-red-400";

  return (
    <tr className="hover:bg-white/5 transition-colors">
      <td className="px-4 py-3">
        <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-teal-500/15 text-teal-300 font-bold text-sm">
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
        {hit.volumeRatio != null ? `${hit.volumeRatio.toFixed(1)}×` : "—"}
      </td>
      <td className="px-4 py-3 text-gray-400 text-sm">{hit.rsi14 != null ? hit.rsi14.toFixed(0) : "—"}</td>
      <td className="px-4 py-3 text-gray-500 text-xs">
        <div>50: {hit.sma50 != null ? formatCurrency(hit.sma50) : "—"}</div>
        <div>200: {hit.sma200 != null ? formatCurrency(hit.sma200) : "—"}</div>
      </td>
      <td className="px-4 py-3 text-right">
        <WatchlistButton symbol={hit.symbol} company={hit.name} isInWatchlist={false} type="icon" />
      </td>
    </tr>
  );
}

export default function ScreenerTable({ scan }: { scan: ScreenerScanData | null }) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const hits = useMemo(() => {
    if (!scan) return [];
    const list = [...scan.hits];
    if (filter === "stage2") return list.filter((h) => h.stage2);
    if (filter === "golden") return list.filter((h) => h.gc20_50 || h.gc50_200 || h.gcRetest);
    if (filter === "breakout") return list.filter((h) => h.breakout);
    return list;
  }, [scan, filter]);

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {FILTERS.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors border ${
                filter === key
                  ? "bg-teal-500/15 border-teal-500/40 text-teal-300"
                  : "border-gray-800 text-gray-400 hover:text-gray-200 hover:border-gray-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500">
          Last scan {scannedAt} · {scan.scanned} symbols · {scan.hits.length} opportunities
        </p>
      </div>

      {hits.length === 0 ? (
        <div className="rounded-xl border border-gray-800 bg-gray-950 p-12 text-center text-sm text-gray-500">
          No {filter !== "all" ? filter.replace("-", " ") : ""} opportunities in the latest scan.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-800 bg-black/40">
          <table className="w-full text-left text-sm border-collapse min-w-[900px]">
            <thead className="bg-white/5 text-gray-400 font-medium border-b border-gray-800">
              <tr>
                <th className="px-4 py-3 font-semibold tracking-wide">Score</th>
                <th className="px-4 py-3 font-semibold tracking-wide">RS</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Symbol</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Price</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Chg %</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Mkt Cap</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Signals</th>
                <th className="px-4 py-3 font-semibold tracking-wide">Vol ×</th>
                <th className="px-4 py-3 font-semibold tracking-wide">RSI</th>
                <th className="px-4 py-3 font-semibold tracking-wide">SMA 50/200</th>
                <th className="px-4 py-3 text-right font-semibold tracking-wide">Watch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {hits.map((hit) => (
                <Row key={hit.symbol} hit={hit} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
