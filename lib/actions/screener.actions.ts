'use server';

import { revalidatePath } from 'next/cache';
import { connectToDatabase } from '@/database/mongoose';
import { ScreenerScan, type ScreenerScanData, type ScreenerHitData } from '@/database/models/screener.model';
import { requireUserId } from './session';
import { RateLimitError } from '@/lib/rate-limit';
import { assertRateLimitUnlessAdmin } from './roles';
import { persistScan } from '@/lib/screener/scan';
import { getAiPicks, type AiPick } from '@/lib/screener/ai-picks';

const MANUAL_SCAN_MAX = 1;
const MANUAL_SCAN_WINDOW_MS = 5 * 60 * 1000;
const AI_PICKS_MAX = 10;
const AI_PICKS_WINDOW_MS = 15 * 60 * 1000;

export interface RunScanResult {
  success: boolean;
  error?: string;
  scanId?: string;
  generatedAt?: Date;
  scanned?: number;
  hits?: ScreenerScanData['hits'];
}

export interface AiPicksResult {
  success: boolean;
  error?: string;
  picks?: AiPick[];
}

/** Run a full universe scan on demand (rate-limited per user). */
export async function runScreenerScan(): Promise<RunScanResult> {
  try {
    const userId = await requireUserId();
    await assertRateLimitUnlessAdmin(userId, {
      bucket: `screener:scan:${userId}`,
      max: MANUAL_SCAN_MAX,
      windowMs: MANUAL_SCAN_WINDOW_MS,
    });

    const result = await persistScan('manual');
    revalidatePath('/screener');
    return { success: true, ...result };
  } catch (error) {
    if (error instanceof RateLimitError) {
      return { success: false, error: error.message };
    }
    console.error('Screener scan failed:', error);
    return { success: false, error: 'Scan failed. Please try again shortly.' };
  }
}

/** Latest persisted scan for the screener page (session required). */
export async function getLatestScreenerScan(): Promise<ScreenerScanData | null> {
  try {
    await requireUserId();
    await connectToDatabase();
    const doc = await ScreenerScan.findOne().sort({ generatedAt: -1 }).lean();
    if (!doc) return null;
    return JSON.parse(JSON.stringify(doc));
  } catch (error) {
    console.error('Failed to load latest screener scan:', error);
    return null;
  }
}

/**
 * AI Top Picks for a scan (session required, rate-limited).
 * Loads the scan's hits, generates/caches the picks, returns them.
 */
export async function getScreenerAiPicks(scanId: string): Promise<AiPicksResult> {
  try {
    const userId = await requireUserId();
    await assertRateLimitUnlessAdmin(userId, {
      bucket: `ai:picks:${userId}`,
      max: AI_PICKS_MAX,
      windowMs: AI_PICKS_WINDOW_MS,
    });

    await connectToDatabase();
    const doc = await ScreenerScan.findById(scanId).lean();
    if (!doc) {
      return { success: false, error: 'Scan not found' };
    }

    const hits = (doc.hits ?? []) as ScreenerHitData[];
    if (hits.length === 0) {
      return { success: false, error: 'This scan found no opportunities to rate.' };
    }

    const picks = await getAiPicks(scanId, hits);
    if (!picks) {
      return { success: false, error: 'AI picks are unavailable right now. Please try again shortly.' };
    }
    return { success: true, picks };
  } catch (error) {
    if (error instanceof RateLimitError) {
      return { success: false, error: error.message };
    }
    console.error('Failed to load AI picks:', error);
    return { success: false, error: 'AI picks are unavailable right now. Please try again shortly.' };
  }
}
