"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, AlertCircle } from "lucide-react";
import { getScreenerAiPicks } from "@/lib/actions/screener.actions";
import type { AiPick } from "@/lib/screener/ai-picks";
import WatchlistButton from "@/components/WatchlistButton";

function confidenceClass(confidence: number): string {
  if (confidence >= 80) return "text-emerald-400";
  if (confidence >= 60) return "text-amber-400";
  return "text-gray-400";
}

export default function AiTopPicksCard({ scanId }: { scanId: string | null }) {
  const [loading, setLoading] = useState(Boolean(scanId));
  const [picks, setPicks] = useState<AiPick[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!scanId) {
      setLoading(false);
      setError("Run a scan to generate AI picks.");
      return;
    }
    setLoading(true);
    setError(null);
    getScreenerAiPicks(scanId)
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.picks) {
          setPicks(res.picks);
        } else {
          setError(res.error ?? "AI picks are unavailable right now.");
        }
      })
      .catch(() => {
        if (!cancelled) setError("AI picks are unavailable right now.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scanId]);

  return (
    <section className="relative overflow-hidden rounded-2xl border border-teal-900/40 bg-gradient-to-br from-gray-900 via-gray-950 to-black p-6 md:p-8 shadow-lg shadow-teal-900/5">
      <div className="pointer-events-none absolute -inset-px opacity-40">
        <div className="absolute -right-20 -top-20 h-60 w-60 rounded-full bg-teal-500/10 blur-3xl" />
      </div>

      <div className="relative">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500/20 to-teal-500/5 ring-1 ring-teal-500/20">
            <Sparkles className="h-5 w-5 text-teal-400" />
          </div>
          <div>
            <h2 className="text-base font-bold uppercase tracking-[0.18em] text-gray-300">
              AI Top Picks
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              LLM-rated buy opportunities from the latest scan, weighed against today&apos;s market news
            </p>
          </div>
        </div>

        {loading && (
          <div className="space-y-3">
            <div className="h-5 w-full animate-pulse rounded-md bg-gradient-to-r from-gray-800 via-gray-700/60 to-gray-800" />
            <div className="h-5 w-5/6 animate-pulse rounded-md bg-gradient-to-r from-gray-800 via-gray-700/60 to-gray-800" />
            <div className="h-5 w-4/6 animate-pulse rounded-md bg-gradient-to-r from-gray-800 via-gray-700/60 to-gray-800" />
          </div>
        )}

        {!loading && error && (
          <div className="flex items-start gap-3 rounded-xl border border-gray-800 bg-black/20 p-4">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
            <div>
              <p className="text-sm text-gray-400">AI picks unavailable</p>
              <p className="mt-1 text-xs text-gray-600">{error}</p>
            </div>
          </div>
        )}

        {!loading && !error && picks.length === 0 && (
          <p className="text-sm text-gray-500">No AI picks for this scan.</p>
        )}

        {!loading && !error && picks.length > 0 && (
          <>
            <ol className="space-y-3">
              {picks.map((pick, i) => (
                <li
                  key={pick.symbol}
                  className="flex items-center gap-4 rounded-xl border border-gray-800/60 bg-black/20 p-3 transition-colors hover:border-teal-700/50"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500/10 text-sm font-bold text-teal-300">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/stocks/${pick.symbol}`}
                        className="font-mono font-semibold text-white hover:text-teal-400 transition-colors"
                      >
                        {pick.symbol}
                      </Link>
                      <span className={`text-sm font-bold ${confidenceClass(pick.confidence)}`}>
                        {pick.confidence}% confidence
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm text-gray-400 line-clamp-2">{pick.reason}</p>
                  </div>
                  <WatchlistButton
                    symbol={pick.symbol}
                    company={pick.symbol}
                    isInWatchlist={false}
                    type="icon"
                  />
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-gray-600">
              AI-generated — verify important information before acting. Not financial advice.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
