"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  getUniverseRefreshStatus,
  requestUniverseRefreshAction,
} from "@/lib/actions/universe.actions";
import type { UniverseRefreshData } from "@/database/models/universe-refresh.model";
import { toast } from "sonner";

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

export default function RefreshUniverseButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("Queued…");
  const [lastRefresh, setLastRefresh] = useState<UniverseRefreshData | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const enqueuedAtRef = useRef<number | null>(null); // requestedAt of the job we enqueued

  const stopPolling = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // Show the last completed refresh time on mount, if any.
  useEffect(() => {
    getUniverseRefreshStatus()
      .then((res) => {
        if (res.success && res.job) setLastRefresh(res.job);
      })
      .catch(() => {
        // status is best-effort; ignore
      });
    return stopPolling;
  }, []);

  const pollUntilDone = () => {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    timerRef.current = setInterval(async () => {
      try {
        const res = await getUniverseRefreshStatus();
        if (!res.success || !res.job) return;
        const job = res.job;
        setLastRefresh(job);
        if (job.status === "queued") {
          setBusyLabel("Queued…");
          return;
        }
        if (job.status === "running") {
          const r = job.result;
          setBusyLabel(
            r && r.totalChunks > 0
              ? `Refreshing… (${r.chunksCompleted}/${r.totalChunks} chunks)`
              : "Refreshing…",
          );
          return;
        }
        stopPolling();
        setBusy(false);
        // Only report jobs this click enqueued — a background auto tick or
        // another request may have replaced the status record meanwhile.
        const isOurs =
          enqueuedAtRef.current != null &&
          new Date(job.requestedAt).getTime() === enqueuedAtRef.current;
        if (job.status === "completed" && job.result && isOurs) {
          const r = job.result;
          toast.success(
            `Universe refresh complete — full pass: ${r.processed.toLocaleString()} processed, ${r.gated} gated at $2B+, ` +
              `${r.barsWarmed} bars warmed (${r.chunksCompleted} chunks)`,
          );
          router.refresh(); // revalidate the page (universe data changed)
        } else if (job.status === "failed" && isOurs) {
          toast.error(job.error ?? "Universe refresh failed");
        } else {
          router.refresh();
        }
      } catch (error) {
        console.error("Universe refresh poll failed:", error);
      }
      if (Date.now() > deadline) {
        stopPolling();
        setBusy(false);
        toast.error("Universe refresh is taking longer than expected — check back shortly.");
      }
    }, POLL_INTERVAL_MS);
  };

  const handleRefresh = async () => {
    if (busy) return;
    setBusy(true);
    setBusyLabel("Queued…");
    try {
      const res = await requestUniverseRefreshAction();
      if (!res.success) {
        toast.error(res.error ?? "Universe refresh failed");
        setBusy(false);
        return;
      }
      if (res.job) {
        setLastRefresh(res.job);
        enqueuedAtRef.current = new Date(res.job.requestedAt).getTime();
      }
      pollUntilDone();
    } catch (error) {
      console.error("Universe refresh enqueue failed:", error);
      toast.error("Universe refresh failed. Please try again shortly.");
      setBusy(false);
    }
  };

  const lastRefreshLabel =
    lastRefresh?.status === "completed"
      ? `last refresh ${new Date(lastRefresh.lastUpdatedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}`
      : null;

  return (
    <span className="flex items-center gap-2">
      <button
        onClick={handleRefresh}
        disabled={busy}
        className="flex shrink-0 items-center gap-2 rounded-lg border border-gray-700 bg-gray-900/60 px-4 py-2 text-sm font-medium text-gray-300 transition-all hover:border-gray-500 hover:text-white disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        {busy ? busyLabel : "Refresh Universe"}
      </button>
      {lastRefreshLabel ? (
        <span className="text-xs text-gray-600">{lastRefreshLabel}</span>
      ) : null}
    </span>
  );
}
