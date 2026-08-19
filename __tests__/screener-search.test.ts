import { describe, expect, it } from 'vitest';

import type { ScreenerHitData } from '@/database/models/screener.model';
import { searchRowsBySymbol } from '@/lib/screener/search';

function makeRow(symbol: string): ScreenerHitData {
    return {
        symbol,
        name: `${symbol} Corp`,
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
        volumeRatio: 2,
        volume: null,
        score: 2,
        rsi14: null,
        sma20: 90,
        sma50: 80,
        sma150: 70,
        sma200: 50,
        pctFrom52wHigh: -2,
        beta: 1.5,
        dollarVolume1M: 5_000_000_000,
        sma200Rising: true,
        volumeAccumulation: true,
        marketAboveSma200: true,
        epsGrowthYoY: 40,
        salesGrowthYoY: 25,
    };
}

const rows = [makeRow('NVDA'), makeRow('AMD'), makeRow('AAPL'), makeRow('MSFT'), makeRow('AMDOC')];

describe('searchRowsBySymbol', () => {
    it('returns the input unchanged for an empty query', () => {
        expect(searchRowsBySymbol(rows, '')).toBe(rows);
        expect(searchRowsBySymbol(rows, '   ')).toBe(rows);
    });

    it('matches case-insensitively', () => {
        expect(searchRowsBySymbol(rows, 'nvda').map((r) => r.symbol)).toEqual(['NVDA']);
        expect(searchRowsBySymbol(rows, 'NvDa').map((r) => r.symbol)).toEqual(['NVDA']);
    });

    it('matches ticker substrings', () => {
        expect(searchRowsBySymbol(rows, 'DA').map((r) => r.symbol)).toEqual(['NVDA']);
        expect(searchRowsBySymbol(rows, 'MD').map((r) => r.symbol)).toEqual(['AMD', 'AMDOC']);
        expect(searchRowsBySymbol(rows, 'A').map((r) => r.symbol)).toEqual(['NVDA', 'AMD', 'AAPL', 'AMDOC']);
    });

    it('trims surrounding whitespace from the query', () => {
        expect(searchRowsBySymbol(rows, '  msft  ').map((r) => r.symbol)).toEqual(['MSFT']);
    });

    it('returns [] when nothing matches', () => {
        expect(searchRowsBySymbol(rows, 'ZZZZ')).toEqual([]);
    });

    it('does not mutate the input array', () => {
        const snapshot = [...rows];
        searchRowsBySymbol(rows, 'DA');
        expect(rows).toEqual(snapshot);
    });
});
