'use server';

import { requireUserId } from './session';
import { isAdminUser } from './roles';
import {
  getUniverseRefreshData,
  requestUniverseRefresh,
} from '@/lib/market/universe-refresh';
import type { UniverseRefreshData } from '@/database/models/universe-refresh.model';

export interface UniverseRefreshActionResult {
  success: boolean;
  error?: string;
  job?: UniverseRefreshData;
}

/**
 * Enqueue a universe refresh (admin only). The sweep runs in the
 * background — this returns immediately with the persisted job state;
 * poll getUniverseRefreshStatus() until the job completes, then notify
 * the user.
 */
export async function requestUniverseRefreshAction(): Promise<UniverseRefreshActionResult> {
  try {
    const userId = await requireUserId();
    if (!(await isAdminUser(userId))) {
      return { success: false, error: 'Admin access required.' };
    }
    const job = await requestUniverseRefresh(userId);
    return { success: true, job };
  } catch (error) {
    console.error('Universe refresh enqueue failed:', error);
    return { success: false, error: 'Universe refresh failed. Please try again shortly.' };
  }
}

/** Latest universe refresh job state, for the client's polling. */
export async function getUniverseRefreshStatus(): Promise<UniverseRefreshActionResult> {
  try {
    const userId = await requireUserId();
    if (!(await isAdminUser(userId))) {
      return { success: false, error: 'Admin access required.' };
    }
    const job = await getUniverseRefreshData();
    return { success: true, job: job ?? undefined };
  } catch (error) {
    console.error('Universe refresh status failed:', error);
    return { success: false, error: 'Failed to load universe refresh status.' };
  }
}
