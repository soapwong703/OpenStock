'use server';

import { connectToDatabase } from '@/database/mongoose';
import { Alert, type AlertData } from '@/database/models/alert.model';
import { revalidatePath } from 'next/cache';
import { requireUserId } from './session';

const MAX_SYMBOL_LENGTH = 20;

function isValidSymbol(symbol: unknown): symbol is string {
  return (
    typeof symbol === 'string' &&
    symbol.trim().length > 0 &&
    symbol.trim().length <= MAX_SYMBOL_LENGTH &&
    /^[A-Za-z0-9.\-^=]+$/.test(symbol.trim())
  );
}

function isValidTargetPrice(price: unknown): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price > 0;
}

// Create a new alert
export async function createAlert(params: {
  symbol: string;
  targetPrice: number;
  condition: 'ABOVE' | 'BELOW';
  name?: string;
}): Promise<AlertData> {
  try {
    const userId = await requireUserId();

    if (!isValidSymbol(params.symbol)) {
      throw new Error('Invalid symbol');
    }
    if (!isValidTargetPrice(params.targetPrice)) {
      throw new Error('Target price must be a positive number');
    }
    if (params.condition !== 'ABOVE' && params.condition !== 'BELOW') {
      throw new Error('Invalid condition');
    }

    await connectToDatabase();

    const name =
      typeof params.name === 'string' && params.name.trim()
        ? params.name.trim().slice(0, 100)
        : undefined;

    const newAlert = await Alert.create({
      userId,
      symbol: params.symbol.trim().toUpperCase(),
      targetPrice: params.targetPrice,
      condition: params.condition,
      name,
      active: true,
      // expiresAt handled by default value in schema
    });
    revalidatePath('/watchlist');
    return JSON.parse(JSON.stringify(newAlert));
  } catch (error) {
    console.error('Error creating alert:', error);
    throw new Error('Failed to create alert');
  }
}

// Get all alerts for a user
export async function getUserAlerts(userId: string): Promise<AlertData[]> {
  try {
    await connectToDatabase();
    const alerts = await Alert.find({ userId }).sort({ createdAt: -1 });
    return JSON.parse(JSON.stringify(alerts));
  } catch (error) {
    console.error('Error fetching alerts:', error);
    return [];
  }
}

// Delete an alert — scoped to the authenticated user
export async function deleteAlert(alertId: string) {
  try {
    const userId = await requireUserId();

    await connectToDatabase();
    const result = await Alert.findOneAndDelete({ _id: alertId, userId });
    if (!result) {
      throw new Error('Alert not found');
    }
    revalidatePath('/watchlist');
    return { success: true };
  } catch (error) {
    console.error('Error deleting alert:', error);
    throw new Error('Failed to delete alert');
  }
}

// Toggle alert active status — scoped to the authenticated user
export async function toggleAlert(alertId: string, active: boolean) {
  try {
    const userId = await requireUserId();

    await connectToDatabase();
    const result = await Alert.findOneAndUpdate(
      { _id: alertId, userId },
      { active: Boolean(active) },
    );
    if (!result) {
      throw new Error('Alert not found');
    }
    revalidatePath('/watchlist');
    return { success: true };
  } catch (error) {
    console.error('Error toggling alert:', error);
    throw new Error('Failed to update alert');
  }
}
