/**
 * AI Top Picks — LLM-driven final filter on top of the screener.
 *
 * After a scan, the configured AI provider analyzes the strongest screened
 * hits with the doc's weighted rubric (ScreenerDesignDoc.md Phase 2/3):
 * news & catalyst 35%, technical entry 30%, RS leadership 20%, risk &
 * liquidity 15% — plus red flags that force AVOID (confidence < 75, which
 * is excluded from the returned list). Each pick carries a structured
 * breakdown, entry setup, stop-loss and a four-part reasoning summary.
 * Results are cached per scan so the page never re-bills the provider for
 * the same scan.
 */
import { connectToDatabase } from "@/database/mongoose";
import { Cache } from "@/database/models/ai-cache.model";
import { callAIProviderWithFallback } from "@/lib/ai-provider";
import { getNews } from "@/lib/actions/finnhub.actions";
import type { ScreenerHitData } from "@/database/models/screener.model";

export interface ScoreBreakdown {
  catalystScore: number;
  technicalScore: number;
  rsLeadershipScore: number;
  riskLiquidityScore: number;
}

export interface RiskControl {
  stopLossPrice: number | null;
  stopLossPct: string; // e.g. "-5.6%"
  isOverextended: boolean;
}

export interface AiPick {
  symbol: string;
  confidenceScore: number; // 0-100
  actionRecommendation: "BUY_ON_BREAKOUT" | "WATCH_FOR_RETEST" | "AVOID";
  scoreBreakdown: ScoreBreakdown;
  keyCatalyst: string;
  entrySetup: string;
  riskControl: RiskControl;
  reasoningSummary: string;
}

const MAX_PICKS = 10;
const MAX_INPUT_HITS = 30;
const MAX_TEXT_LENGTH = 240;
const PICKS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const ACTION_LITERALS = ["BUY_ON_BREAKOUT", "WATCH_FOR_RETEST", "AVOID"] as const;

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

function money(v: number | null | undefined): string {
  return v == null ? "—" : `$${v.toFixed(2)}`;
}

function pct(v: number | null | undefined): string {
  return v == null ? "—" : `${v.toFixed(1)}%`;
}

function ratio(v: number | null | undefined): string {
  return v == null ? "—" : `${v.toFixed(1)}×`;
}

/** Build the model prompt: top hits by score, ranked per the doc rubric. */
export function buildAiPicksPrompt(hits: ScreenerHitData[]): string {
  const ranked = [...hits].sort((a, b) => b.score - a.score || b.changePercent - a.changePercent);
  const top = ranked.slice(0, MAX_INPUT_HITS);

  const lines = top.map(
    (h, i) =>
      `${i + 1}. ${h.symbol} (${h.name}) | price $${h.price.toFixed(2)} | ` +
      `chg ${h.changePercent >= 0 ? "+" : ""}${h.changePercent.toFixed(2)}% | ` +
      `score ${h.score} | RS ${h.rsRating ?? "?"} | ` +
      `sma20 ${money(h.sma20)} | sma50 ${money(h.sma50)} | sma200 ${money(h.sma200)} | ` +
      `52wHigh ${pct(h.pctFrom52wHigh)} | volRatio ${ratio(h.volumeRatio)} | beta ${h.beta == null ? "—" : h.beta.toFixed(2)} | ` +
      `signals: ${signalSummary(h)}`,
  );

  return `You are a disciplined swing trader. Below are the top screened US stocks — every candidate already passed the Phase-1 screen (market cap ≥ $2B, price > 20MA > 50MA > 200MA with a rising 200-day MA, RS ≥ 90, within 15% of the 52-week high, volume ≥ 1.5× average, up-volume accumulation, EPS YoY > 20%, sales YoY > 15%, beta > 1, $900M+ monthly dollar volume, S&P 500 / Nasdaq above their 200-day MAs).

Screened candidates:
${lines.join("\n")}

Market news digest:
{{newsDigest}}

Task: select the top ${MAX_PICKS} buy opportunities from the candidates ONLY (never invent symbols). Rate each with the weighted rubric below — a qualitative read of news/catalysts and risk/reward on top of the technical setup. Best risk/reward for a short-term (days-to-weeks) long entry wins.

Scoring rubric (total 100):
- Catalyst & sentiment (35): earnings beat / guidance raise +25 to +35; hot sector or institutional upgrade +15 to +25; no notable news +5 to +10; insider selling or regulatory negatives -15 to -30.
- Technical entry quality (30): fresh VCP breakout / GC-20/50 / healthy 20MA retest +20 to +30; MA stack without a breakout yet +10 to +20; overextended more than 20% above the 20MA -15.
- RS & sector leadership (20): RS >= 98 first-tier leader +18 to +20; RS 90-97 +10 to +15.
- Risk & liquidity (15): within 10% of the 52-week high AND average daily turnover > $20M +10 to +15; volatility too high to set a < 8% stop -10.

Red flags — false breakout (volume surge with a long upper wick / close below), fundamental blowup (large loss or cut guidance), regulatory or legal risk: force confidence_score below 75 and action_recommendation "AVOID".

Reply with STRICT JSON only — an array of up to ${MAX_PICKS} objects, no markdown, no extra text, following this schema per pick:
{"symbol":"TICKER","confidence_score":92,"action_recommendation":"BUY_ON_BREAKOUT | WATCH_FOR_RETEST | AVOID","score_breakdown":{"catalyst_score":32,"technical_score":28,"rs_leadership_score":18,"risk_liquidity_score":14},"key_catalyst":"Latest earnings/news catalyst","entry_setup":"Entry pattern, e.g. VCP breakout or 20MA retest","risk_control":{"stop_loss_price":132.50,"stop_loss_pct":"-5.6%","is_overextended":false},"reasoning_summary":"One-sentence summary of the core logic"}

Rules:
- symbol MUST be one of the candidate symbols above; confidence_score is an integer 0-100.
- score_breakdown values should sum to roughly the confidence level; keep each within its weight band above.
- risk_control.stop_loss_price is a number or null; stop_loss_pct like "-5.6%"; is_overextended true when price is more than 20% above the 20MA.
- key_catalyst, entry_setup, reasoning_summary: concise, specific to the pick.
- If fewer than ${MAX_PICKS} candidates deserve a buy rating, return fewer — quality over quantity.`;
}

/**
 * Extract and validate the model's JSON pick list. Strips markdown code
 * fences, drops unknown symbols, clamps confidence to 0-100, validates the
 * action enum, zero-fills missing breakdown scores, truncates text, caps
 * at MAX_PICKS. Entries missing symbol / confidence_score / reasoning are
 * dropped. AVOID picks are preserved here — getAiPicks filters them out.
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
    const rec = item as {
      symbol?: unknown;
      confidence_score?: unknown;
      action_recommendation?: unknown;
      score_breakdown?: unknown;
      key_catalyst?: unknown;
      entry_setup?: unknown;
      risk_control?: unknown;
      reasoning_summary?: unknown;
    };

    if (typeof rec.symbol !== "string") continue;
    const symbol = rec.symbol.trim().toUpperCase();
    if (!validSymbols.has(symbol)) continue;

    if (typeof rec.confidence_score !== "number" || !Number.isFinite(rec.confidence_score)) continue;
    const confidenceScore = Math.max(0, Math.min(100, Math.round(rec.confidence_score)));

    const reasoningSummary =
      typeof rec.reasoning_summary === "string" ? rec.reasoning_summary.trim().slice(0, MAX_TEXT_LENGTH) : "";
    if (!reasoningSummary) continue;

    const actionRaw =
      typeof rec.action_recommendation === "string" ? rec.action_recommendation.trim().toUpperCase() : "";
    const actionRecommendation = (ACTION_LITERALS as readonly string[]).includes(actionRaw)
      ? (actionRaw as AiPick["actionRecommendation"])
      : "WATCH_FOR_RETEST";

    const breakdownRaw =
      rec.score_breakdown && typeof rec.score_breakdown === "object"
        ? (rec.score_breakdown as Record<string, unknown>)
        : {};
    const scorePart = (v: unknown): number =>
      typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0;
    const scoreBreakdown: ScoreBreakdown = {
      catalystScore: scorePart(breakdownRaw.catalyst_score),
      technicalScore: scorePart(breakdownRaw.technical_score),
      rsLeadershipScore: scorePart(breakdownRaw.rs_leadership_score),
      riskLiquidityScore: scorePart(breakdownRaw.risk_liquidity_score),
    };

    const riskRaw =
      rec.risk_control && typeof rec.risk_control === "object"
        ? (rec.risk_control as Record<string, unknown>)
        : {};
    const stopLossPrice =
      typeof riskRaw.stop_loss_price === "number" && Number.isFinite(riskRaw.stop_loss_price)
        ? riskRaw.stop_loss_price
        : null;
    const stopLossPct = typeof riskRaw.stop_loss_pct === "string" ? riskRaw.stop_loss_pct.trim().slice(0, 20) : "";
    const isOverextended = riskRaw.is_overextended === true;

    picks.push({
      symbol,
      confidenceScore,
      actionRecommendation,
      scoreBreakdown,
      keyCatalyst: typeof rec.key_catalyst === "string" ? rec.key_catalyst.trim().slice(0, MAX_TEXT_LENGTH) : "",
      entrySetup: typeof rec.entry_setup === "string" ? rec.entry_setup.trim().slice(0, MAX_TEXT_LENGTH) : "",
      riskControl: { stopLossPrice, stopLossPct, isOverextended },
      reasoningSummary,
    });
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
 * Cache is keyed per scan (`ai-picks:v2:{scanId}`), shared by all users;
 * returns null when the provider is unavailable, parsing fails, or every
 * pick was an AVOID — the caller shows a graceful "AI unavailable" state.
 */
export async function getAiPicks(
  scanId: string,
  hits: ScreenerHitData[],
): Promise<AiPick[] | null> {
  const cacheKey = `ai-picks:v2:${scanId}`;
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
    // Latest-news digest for the strongest candidates (doc Step: 24-48h
    // news/sentiment read); falls back gracefully when the feed fails.
    const articles = await getNews(hits.slice(0, 10).map((h) => h.symbol)).catch(
      () => [] as MarketNewsArticle[],
    );
    const newsDigest =
      articles.length > 0
        ? articles
            .slice(0, 6)
            .map((a) => `- [${a.source}] ${a.headline}`)
            .join("\n")
        : "No major market news.";
    const prompt = buildAiPicksPrompt(hits).replace("{{newsDigest}}", newsDigest);

    const raw = await callAIProviderWithFallback(prompt);
    const parsed = parseAiPicks(raw, new Set(hits.map((h) => h.symbol)));

    // Doc: <75% confidence (AVOID) picks are excluded from the list.
    const picks = parsed.filter((p) => p.actionRecommendation !== "AVOID");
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
