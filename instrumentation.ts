/**
 * Server bootstrap: starts the background gradual-refresh loop for the
 * market universe (one chunk per 15 min). The manual refresh button is
 * only an enforcement that triggers the same sweep immediately.
 */
export async function register() {
  // Node server runtime only; never during `next build`.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  // Dynamic import: universe-refresh pulls in mongoose → Node-only `dns`,
  // which must not enter the edge/browser bundle graph at build time.
  const { startAutoRefresh } = await import("@/lib/market/universe-refresh");
  startAutoRefresh();
}
