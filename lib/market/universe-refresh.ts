/**
 * Async universe refresh queue.
 *
 * Two modes share the single-doc UniverseRefresh status record:
 *
 *  - AUTO (default): the server background loop (started once per process
 *    by instrumentation.ts) runs one 2500-symbol chunk every 15 minutes —
 *    the gradual refresh that keeps the whole listing current. It skips
 *    while a manual job is running and records lastUpdatedAt + progress.
 *  - MANUAL: the UI button is only an enforcement — it enqueues an
 *    immediate FULL pass. The job resets the sweep cursor to 0 and keeps
 *    processing chunks until every symbol in the listing has been
 *    re-quoted/re-gated (cursor wraps back to 0), not just one chunk.
 *
 * The job lifecycle (status, requestedAt/startedAt/finishedAt/lastUpdatedAt,
 * cumulative result) is persisted in the UniverseRefresh document, which
 * the client polls and surfaces to the user. A job interrupted by a
 * process restart is detected as stale on the next request and reset.
 */
import { connectToDatabase } from "@/database/mongoose";
import {
  UniverseRefresh,
  type UniverseRefreshData,
  type UniverseRefreshResult,
} from "@/database/models/universe-refresh.model";
import { UniverseCursor } from "@/database/models/screener-universe.model";
import { QUOTE_CHUNK_SIZE, refreshUniverseChunk } from "@/lib/market/universe";

const STALE_JOB_TIMEOUT_MS = 30 * 60 * 1000; // crashed jobs are reset after this
// Safety valve: never run more chunks than a full pass needs (+2 slack for
// a listing whose size shifts mid-pass), so the loop always terminates.
const MAX_CHUNK_SLACK = 2;
const AUTO_REFRESH_INTERVAL_MS = 15 * 60 * 1000; // one gradual chunk per tick
const AUTO_REFRESH_FIRST_DELAY_MS = 60 * 1000; // first tick shortly after boot

let running = false; // manual job in flight (in-process single-flight guard)
let queued = false; // a new request arrived while a manual job was running
let autoRunning = false; // an auto tick is in flight
let autoTimerStarted = false; // instrumentation already started the loop

/** Latest persisted job state, or null when no refresh has run yet. */
export async function getUniverseRefreshData(): Promise<UniverseRefreshData | null> {
  await connectToDatabase();
  const doc = await UniverseRefresh.findOne({ key: "status" }).lean();
  if (!doc) return null;
  return {
    status: doc.status,
    requestedBy: doc.requestedBy ?? null,
    requestedAt: doc.requestedAt,
    startedAt: doc.startedAt ?? null,
    finishedAt: doc.finishedAt ?? null,
    lastUpdatedAt: doc.lastUpdatedAt,
    result: doc.result ?? null,
    error: doc.error ?? null,
  };
}

/**
 * Enqueue a universe refresh (idempotent — one job at a time; a request
 * while one is running is queued behind it). Returns the persisted state
 * immediately; the full-pass job itself runs in the background.
 */
export async function requestUniverseRefresh(userId: string | null): Promise<UniverseRefreshData> {
  await connectToDatabase();

  // A "running" job from a crashed/restarted process is stale — fail it so
  // the queue can start fresh.
  const existing = await UniverseRefresh.findOne({ key: "status" }).lean();
  if (existing && existing.status === "running" && existing.startedAt) {
    const stale = Date.now() - new Date(existing.startedAt).getTime() > STALE_JOB_TIMEOUT_MS;
    if (stale) {
      await UniverseRefresh.updateOne(
        { key: "status" },
        {
          $set: {
            status: "failed",
            error: "Previous job was interrupted (process restarted).",
            finishedAt: new Date(),
            lastUpdatedAt: new Date(),
          },
        },
      );
    }
  }

  const now = new Date();
  await UniverseRefresh.updateOne(
    { key: "status" },
    {
      $set: {
        key: "status",
        status: "queued",
        requestedBy: userId,
        requestedAt: now,
        lastUpdatedAt: now,
      },
      $unset: { startedAt: 1, finishedAt: 1, result: 1, error: 1 },
    },
    { upsert: true },
  );

  if (running) {
    queued = true; // drain the queue after the current job finishes
  } else {
    void runJob(userId); // fire-and-forget — background execution
  }

  return (await getUniverseRefreshData()) as UniverseRefreshData;
}

/** Persist the job's latest state/result and touch the update time. */
async function updateJob(update: {
  status?: "queued" | "running" | "completed" | "failed";
  result?: UniverseRefreshResult;
  error?: string | null;
  finishedAt?: Date | null;
}): Promise<void> {
  const $set: Record<string, unknown> = { lastUpdatedAt: new Date() };
  if (update.status) $set.status = update.status;
  if (update.result) $set.result = update.result;
  if (update.error !== undefined) $set.error = update.error;
  if (update.finishedAt !== undefined) $set.finishedAt = update.finishedAt;
  await UniverseRefresh.updateOne({ key: "status" }, { $set });
}

/**
 * Start the background gradual-refresh loop — one universe chunk every
 * 15 minutes. Called once per server start by instrumentation.ts.
 */
export function startAutoRefresh(): void {
  if (autoTimerStarted) return;
  autoTimerStarted = true;
  setTimeout(() => {
    void autoRefreshTick();
  }, AUTO_REFRESH_FIRST_DELAY_MS);
  setInterval(() => {
    void autoRefreshTick();
  }, AUTO_REFRESH_INTERVAL_MS);
  console.log(`🌍 Auto universe refresh started — one chunk every ${AUTO_REFRESH_INTERVAL_MS / 60000} min`);
}

/**
 * One gradual refresh step: a single chunk of the rolling sweep. Skips when
 * a manual (full-pass) job or a previous tick is still running. Records the
 * refresh's update time + progress so the UI surfaces the last refresh.
 */
export async function autoRefreshTick(): Promise<void> {
  if (running || autoRunning) return;
  autoRunning = true;
  try {
    await connectToDatabase();
    const result = await refreshUniverseChunk();
    if (result.error) {
      console.error("Auto universe refresh failed:", result.error);
      return;
    }
    const now = new Date();
    await UniverseRefresh.updateOne(
      { key: "status" },
      {
        $set: {
          key: "status",
          status: "completed",
          requestedBy: null,
          requestedAt: now,
          result: {
            processed: result.processed,
            gated: result.gated,
            barsWarmed: result.barsWarmed,
            cursorIndex: result.cursorIndex,
            total: result.total,
            chunksCompleted: 1,
            totalChunks: Math.max(1, Math.ceil(result.total / QUOTE_CHUNK_SIZE)),
          },
          lastUpdatedAt: now,
          error: null,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    console.error("Auto universe refresh tick failed:", error);
  } finally {
    autoRunning = false;
  }
}

/** Execute a full universe pass in the background and persist the outcome. */
async function runJob(userId: string | null): Promise<void> {
  running = true;
  try {
    try {
      await connectToDatabase();
      await UniverseRefresh.updateOne(
        { key: "status" },
        { $set: { status: "running", startedAt: new Date(), lastUpdatedAt: new Date() } },
      );

      // A manual refresh must cover EVERY symbol in the listing, so restart
      // the sweep at the front and run chunks until the cursor wraps back to
      // 0 — a full 0 → total pass, not just the remainder since the last run.
      await UniverseCursor.updateOne(
        { key: "us-symbols" },
        { $set: { index: 0, updatedAt: new Date() } },
      );

      let chunksCompleted = 0;
      let totalChunks = 0;
      let cursorIndex = 0;
      let total = 0;
      const cumulative = { processed: 0, gated: 0, barsWarmed: 0 };

      for (;;) {
        const result = await refreshUniverseChunk();
        if (result.error) {
          await updateJob({ status: "failed", error: result.error, finishedAt: new Date() });
          break;
        }

        chunksCompleted++;
        cumulative.processed += result.processed;
        cumulative.gated += result.gated;
        cumulative.barsWarmed += result.barsWarmed;
        cursorIndex = result.cursorIndex;
        total = result.total;
        totalChunks = Math.max(totalChunks, Math.ceil(result.total / QUOTE_CHUNK_SIZE));

        // Full pass done when the cursor wraps to 0 (whole listing swept);
        // the chunk cap is a safety valve so the loop always terminates.
        const done = cursorIndex === 0 || chunksCompleted >= totalChunks + MAX_CHUNK_SLACK;
        await updateJob({
          status: done ? "completed" : "running",
          result: {
            ...cumulative,
            cursorIndex,
            total,
            chunksCompleted,
            totalChunks,
          },
          finishedAt: done ? new Date() : null,
        });
        if (done) break;
      }
    } catch (error) {
      try {
        await updateJob({
          status: "failed",
          error: error instanceof Error ? error.message : "Unknown error",
          finishedAt: new Date(),
        });
      } catch {
        // DB unreachable — the stale-job timeout on the next request recovers.
      }
    }
  } finally {
    running = false;
    if (queued) {
      queued = false;
      void runJob(userId); // process the request that arrived mid-job
    }
  }
}
