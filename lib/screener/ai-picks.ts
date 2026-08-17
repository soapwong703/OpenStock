/**
 * AI Top Picks — LLM-driven final filter on top of the screener.
 *
 * After a scan, the configured AI provider analyzes the strongest screened
 * hits plus the latest market news and returns the top 10 buy
 * opportunities, each with a confidence score (0-100) and a one-line
 * rationale. Results are cached per scan so the page never re-bills the
 * provider for the same scan.
 */
import { connectToDatabase } from "@/database/mongoose";
import { Cache } from "@/database/models/ai-cache.model";
import { callAIProviderWithFallback } from "@/lib/ai-provider";
import { getNews } from "@/lib/actions/finnhub.actions";
import type { ScreenerHitData } from "@/database/models/screener.model";

export interface AiPick {
  symbol: string;
  confidence: number; // 0-100
  reason: string;
}

const MAX_PICKS = 10;
const MAX_INPUT_HITS = 30;
const MAX_REASON_LENGTH = 240;
const PICKS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEWS_DIGEST_SIZE = 6;

function signalSummary(hit: ScreenerHitData): string {
  const flags: string[] = [];
  if (hit.stage2) flags.push("Stage2");
  if (hit.gc20_50) flags.push("GC20/50");
  if (hit.gc50_200) flags.push("GC50/200");
  if (hit.gcRetest) flags.push("Retest");
  if (hit.breakout) flags.push("Breakout");
  if (hit.volumeConfirmed) flags.push("Vol");
  if (flags.length === 0) flags.push("—");
  return flags.join(" ");
}

/** Build the model prompt: top hits by score + latest news digest. */
export function buildAiPicksPrompt(hits: ScreenerHitData[]): string {
  const ranked = [...hits].sort((a, b) => b.score - a.score || b.changePercent - a.changePercent);
  const top = ranked.slice(0, MAX_INPUT_HITS);

  const lines = top.map(
    (h, i) =>
      `${i + 1}. ${h.symbol} (${h.name}) | price $${h.price.toFixed(2)} | ` +
      `chg ${h.changePercent >= 0 ? "+" : ""}${h.changePercent.toFixed(2)}% | ` +
      `score ${h.score} | RS ${h.rsRating ?? "?"} | signals: ${signalSummary(h)}`,
  );

  return `You are a disciplined swing trader. Below are the top screened US stocks (all market cap > $10B, relative strength rating > 95) with their technical signals, followed by today's market news.

Screened candidates:
${lines.join("\n")}

Market news digest:
{{newsDigest}}

Task: select the top ${MAX_PICKS} buy opportunities from the candidates ONLY (never invent symbols). Combine the technical setup with the news context (e.g. sector momentum, earnings, macro). Rank by best risk/reward for a short-term (days-to-weeks) long entry.

Reply with STRICT JSON only — an array of exactly up to ${MAX_PICKS} objects, no markdown, no extra text:
[{"symbol":"AAPL","confidence":87,"reason":"Concise one-line rationale tying signals to news"}]

Rules:
- confidence is an integer 0-100 (how confident you are this is a good entry NOW).
- symbol MUST be one of the candidate symbols above.
- reason: one line, specific, mention the key signals and any relevant news.
- If fewer than ${MAX_PICKS} candidates deserve a buy rating, return fewer — quality over quantity.`;
}

/**
 * Extract and validate the model's JSON pick list. Strips markdown code
 * fences, drops unknown symbols, clamps confidence to 0-100, truncates
 * reasons, caps at MAX_PICKS.
 */
export function parseAiPicks(text: string, validSymbols: Set<string>): AiPick[] {
  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const picks: AiPick[] = [];
  for (const item of parsed) {
    if (picks.length >= MAX_PICKS) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as { symbol?: unknown; confidence?: unknown; reason?: unknown };
    if (typeof rec.symbol !== "string") continue;
    const symbol = rec.symbol.trim().toUpperCase();
    if (!validSymbols.has(symbol)) continue;
    const confidence = typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
      ? Math.max(0, Math.min(100, Math.round(rec.confidence)))
      : 0;
    const reason = typeof rec.reason === "string" ? rec.reason.trim().slice(0, MAX_REASON_LENGTH) : "";
    if (!reason) continue;
    picks.push({ symbol, confidence, reason });
  }
  return picks;
}

/**
 * One in-flight generation per scan — concurrent page loads for the same
 * scan share a single provider call; the result lands in the shared
 * per-scan cache so every user sees the same picks.
 */
const picksInFlight = new Map<string, Promise<AiPick[] | null>>();

/**
 * Generate (or return cached) AI picks for a scan's hits.
 * Cache is keyed per scan (`ai-picks:{scanId}`), shared by all users;
 * returns null when the provider is unavailable or parsing fails — the
 * caller shows a graceful "AI unavailable" state.
 */
export async function getAiPicks(
  scanId: string,
  hits: ScreenerHitData[],
): Promise<AiPick[] | null> {
  const cacheKey = `ai-picks:${scanId}`;
  await connectToDatabase();

  const cached = await Cache.findOne({ cacheKey }).lean();
  if (cached && cached.expireAt > new Date()) {
    return JSON.parse(cached.result) as AiPick[];
  }

  // Another request is already generating picks for this scan — await it
  const pending = picksInFlight.get(cacheKey);
  if (pending) {
    console.log(`⚡ AI Picks IN-FLIGHT (shared): ${cacheKey}`);
    return await pending;
  }

  const task = (async (): Promise<AiPick[] | null> => {
    const articles = await getNews().catch(() => [] as MarketNewsArticle[]);
    const newsDigest =
      (articles as MarketNewsArticle[])
        ?.slice(0, NEWS_DIGEST_SIZE)
        .map((a) => `- [${a.source}] ${a.headline}`)
        .join("\n") || "No major market news.";

    const prompt = buildAiPicksPrompt(hits).replace("{{newsDigest}}", newsDigest);

    const raw = await callAIProviderWithFallback(prompt);
    const picks = parseAiPicks(raw, new Set(hits.map((h) => h.symbol)));

    if (picks.length === 0) return null;

    await Cache.findOneAndUpdate(
      { cacheKey },
      {
        $set: {
          cacheKey,
          type: "ai-picks",
          result: JSON.stringify(picks),
          input: JSON.stringify({ scannedHits: hits.length }),
          expireAt: new Date(Date.now() + PICKS_CACHE_TTL_MS),
        },
      },
      { upsert: true },
    );
    return picks;
  })();

  picksInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    picksInFlight.delete(cacheKey);
  }
}
