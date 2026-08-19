import { describe, expect, it } from 'vitest';

import type { ScreenerHitData } from '@/database/models/screener.model';
import { sortRows } from '@/lib/screener/sort';

function makeRow(overrides: Partial<ScreenerHitData>): ScreenerHitData {
    return {
        symbol: 'X',
        name: 'X Corp',
        price: 100,
        change: 0,
        changePercent: 0,
        marketCap: 100_000_000_000,
        rsRating: 95,
        stage2: false,
        gc20_50: false,
        gc50_200: false,
        gcRetest: false,
        goldenCrossActive: false,
        daysSinceCross: null,
        breakout: false,
        priorHigh: null,
        volumeConfirmed: false,
        volumeRatio: null,
        volume: null,
        score: 2,
        rsi14: null,
        sma20: null,
        sma50: null,
        sma150: null,
        sma200: null,
        pctFrom52wHigh: null,
        beta: null,
        dollarVolume1M: null,
        sma200Rising: true,
        volumeAccumulation: true,
        marketAboveSma200: true,
        epsGrowthYoY: 40,
        salesGrowthYoY: 25,
        ...overrides,
    };
}

const high = makeRow({ symbol: 'AAA', score: 5, rsRating: 98, price: 120 });
const mid = makeRow({ symbol: 'BBB', score: 3, rsRating: 90, price: 80 });
const low = makeRow({ symbol: 'CCC', score: 1, rsRating: 70, price: 40 });
const nullRs = makeRow({ symbol: 'DDD', score: 4, rsRating: null, price: 60 });

describe('sortRows', () => {
    it('returns the input untouched when sort is null (original scan order)', () => {
        const rows = [mid, high, low];
        expect(sortRows(rows, null)).toBe(rows);
    });

    it('sorts numbers descending by default direction', () => {
        const rows = [mid, high, low];
        expect(sortRows(rows, { key: 'score', dir: 'desc' }).map((r) => r.symbol)).toEqual(['AAA', 'BBB', 'CCC']);
    });

    it('sorts numbers ascending', () => {
        const rows = [mid, high, low];
        expect(sortRows(rows, { key: 'score', dir: 'asc' }).map((r) => r.symbol)).toEqual(['CCC', 'BBB', 'AAA']);
    });

    it('sorts symbols alphabetically ascending', () => {
        const rows = [makeRow({ symbol: 'NVDA' }), makeRow({ symbol: 'AAPL' }), makeRow({ symbol: 'MSFT' })];
        expect(sortRows(rows, { key: 'symbol', dir: 'asc' }).map((r) => r.symbol)).toEqual(['AAPL', 'MSFT', 'NVDA']);
    });

    it('sorts null metrics last in both directions', () => {
        const rows = [high, nullRs, mid, low];
        expect(sortRows(rows, { key: 'rsRating', dir: 'desc' }).map((r) => r.symbol)).toEqual(['AAA', 'BBB', 'CCC', 'DDD']);
        expect(sortRows(rows, { key: 'rsRating', dir: 'asc' }).map((r) => r.symbol)).toEqual(['CCC', 'BBB', 'AAA', 'DDD']);
    });

    it('keeps original order among equal keys (stable)', () => {
        const a = makeRow({ symbol: 'AAA', score: 3 });
        const b = makeRow({ symbol: 'BBB', score: 3 });
        const c = makeRow({ symbol: 'CCC', score: 3 });
        expect(sortRows([a, b, c], { key: 'score', dir: 'asc' })).toEqual([a, b, c]);
    });

    it('does not mutate the input array', () => {
        const rows = [mid, high, low];
        const snapshot = [...rows];
        sortRows(rows, { key: 'price', dir: 'desc' });
        expect(rows).toEqual(snapshot);
    });
});
