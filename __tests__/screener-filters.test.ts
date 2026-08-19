import { describe, expect, it } from 'vitest';

import type { ScreenerHitData } from '@/database/models/screener.model';
import {
    applyScreenerFilters,
    DEFAULT_FILTERS,
    filtersFromUrlParams,
    filtersInUrl,
    filtersToUrlParams,
    sanitizeFilterState,
} from '@/lib/screener/filters';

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
        volumeRatio: 2,
        volume: null,
        score: 2,
        rsi14: null,
        sma20: 90,
        sma50: 80,
        sma150: 70,
        sma200: 50, // passes the default maStack chain (100 > 90 > 80 > 50)
        pctFrom52wHigh: -2,
        beta: 1.5, // passes the default beta > 1 check
        dollarVolume1M: 5_000_000_000, // passes the default $900M check
        sma200Rising: true,
        volumeAccumulation: true,
        marketAboveSma200: true,
        epsGrowthYoY: 40,
        salesGrowthYoY: 25,
        ...overrides,
    };
}

// Fully doc-conforming row: passes every default criterion.
const high = makeRow({ symbol: 'HIGH' });

// One violating row per doc criterion.
const notStack = makeRow({ symbol: 'NOSTACK', sma20: 60, sma50: 80 }); // sma20 < sma50
const notRising = makeRow({ symbol: 'NORISE', sma200Rising: false });
const lowRs = makeRow({ symbol: 'LOWRS', rsRating: 85 });
const farFromHigh = makeRow({ symbol: 'FAR', pctFrom52wHigh: -20 });
const lowVol = makeRow({ symbol: 'LVOL', volumeRatio: 1.2 });
const noAccum = makeRow({ symbol: 'NOACC', volumeAccumulation: false });
const lowEps = makeRow({ symbol: 'LOWEPS', epsGrowthYoY: 10 });
const lowSales = makeRow({ symbol: 'LOWSALES', salesGrowthYoY: 5 });
const smallCap = makeRow({ symbol: 'SMALLCAP', marketCap: 1.5e9 });
const lowBeta = makeRow({ symbol: 'LOWBETA', beta: 0.8 });
const lowDollarVol = makeRow({ symbol: 'LOWDVOL', dollarVolume1M: 500_000_000 });
const noRegime = makeRow({ symbol: 'NOREGIME', marketAboveSma200: false });

describe('applyScreenerFilters', () => {
    it('defaults keep only fully doc-conforming rows — one violating row per criterion excluded', () => {
        const rows = [
            high,
            notStack,
            notRising,
            lowRs,
            farFromHigh,
            lowVol,
            noAccum,
            lowEps,
            lowSales,
            smallCap,
            lowBeta,
            lowDollarVol,
            noRegime,
        ];
        expect(applyScreenerFilters(rows, DEFAULT_FILTERS).map((r) => r.symbol)).toEqual(['HIGH']);
    });

    it('each toggle off lets its violating row through', () => {
        const rows = [high, notStack, notRising, lowRs, farFromHigh, lowVol, noAccum, lowEps, lowSales, smallCap, lowBeta, lowDollarVol, noRegime];
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, maStack: false }).map((r) => r.symbol)).toContain('NOSTACK');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, sma200Rising: false }).map((r) => r.symbol)).toContain('NORISE');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, rsFilter: false }).map((r) => r.symbol)).toContain('LOWRS');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, near52wHigh: false }).map((r) => r.symbol)).toContain('FAR');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, volumeFilter: false }).map((r) => r.symbol)).toContain('LVOL');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, accumulationFilter: false }).map((r) => r.symbol)).toContain('NOACC');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, epsFilter: false }).map((r) => r.symbol)).toContain('LOWEPS');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, salesFilter: false }).map((r) => r.symbol)).toContain('LOWSALES');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, marketCapFilter: false }).map((r) => r.symbol)).toContain('SMALLCAP');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, betaFilter: false }).map((r) => r.symbol)).toContain('LOWBETA');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, dollarVolFilter: false }).map((r) => r.symbol)).toContain('LOWDVOL');
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, marketRegime: false }).map((r) => r.symbol)).toContain('NOREGIME');
    });

    it('null metrics fail their enabled check', () => {
        const nullRs = makeRow({ symbol: 'NULLRS', rsRating: null });
        const nullSma20 = makeRow({ symbol: 'NULLSMA', sma20: null });
        const nullPct = makeRow({ symbol: 'NULLPCT', pctFrom52wHigh: null });
        const nullRatio = makeRow({ symbol: 'NULLRATIO', volumeRatio: null });
        const nullEps = makeRow({ symbol: 'NULLEPS', epsGrowthYoY: null });
        const nullSales = makeRow({ symbol: 'NULLSALES', salesGrowthYoY: null });
        const nullCap = makeRow({ symbol: 'NULLCAP', marketCap: null });
        const nullBeta = makeRow({ symbol: 'NULLBETA', beta: null });
        const nullDvol = makeRow({ symbol: 'NULLDVOL', dollarVolume1M: null });
        const rows = [high, nullRs, nullSma20, nullPct, nullRatio, nullEps, nullSales, nullCap, nullBeta, nullDvol];
        expect(applyScreenerFilters(rows, DEFAULT_FILTERS).map((r) => r.symbol)).toEqual(['HIGH']);
    });

    it('maStack requires the exact chain price > sma20 > sma50 > sma200, all non-null', () => {
        const flat = makeRow({ symbol: 'FLAT', sma20: 100 }); // price 100 not > sma20 100
        const equalMid = makeRow({ symbol: 'EQMID', sma20: 90, sma50: 90 }); // sma20 not > sma50
        const rows = [high, flat, equalMid];
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, maStack: true }).map((r) => r.symbol)).toEqual(['HIGH']);
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, maStack: false }).map((r) => r.symbol)).toEqual(['HIGH', 'FLAT', 'EQMID']);
    });

    it('boundaries: RS, 52w-high, volume ratio and market cap are inclusive', () => {
        const rsExact = makeRow({ symbol: 'RSEXACT', rsRating: 90 });
        const pctExact = makeRow({ symbol: 'PCTEXACT', pctFrom52wHigh: -15 });
        const pctJustOut = makeRow({ symbol: 'PCTOUT', pctFrom52wHigh: -15.1 });
        const ratioExact = makeRow({ symbol: 'RATIOEXACT', volumeRatio: 1.5 });
        const capExact = makeRow({ symbol: 'CAPEXACT', marketCap: 2e9 });
        const rows = [high, rsExact, pctExact, pctJustOut, ratioExact, capExact];
        const filtered = applyScreenerFilters(rows, {
            ...DEFAULT_FILTERS,
            minRs: 90,
            maxPctFrom52wHigh: 15,
            minVolumeRatio: 1.5,
            minMarketCapB: 2,
        });
        expect(filtered.map((r) => r.symbol)).toEqual(['HIGH', 'RSEXACT', 'PCTEXACT', 'RATIOEXACT', 'CAPEXACT']);
    });

    it('boundaries: EPS, sales, beta and $vol are strict (> threshold)', () => {
        const epsExact = makeRow({ symbol: 'EPSEXACT', epsGrowthYoY: 20 });
        const epsOver = makeRow({ symbol: 'EPSOVER', epsGrowthYoY: 20.1 });
        const salesExact = makeRow({ symbol: 'SALESEXACT', salesGrowthYoY: 15 });
        const salesOver = makeRow({ symbol: 'SALESOVER', salesGrowthYoY: 15.1 });
        const betaExact = makeRow({ symbol: 'BETAEXACT', beta: 1 });
        const betaOver = makeRow({ symbol: 'BETAOVER', beta: 1.01 });
        const dvolExact = makeRow({ symbol: 'DVOL_EXACT', dollarVolume1M: 900_000_000 });
        const dvolOver = makeRow({ symbol: 'DVOL_OVER', dollarVolume1M: 900_100_000 });
        const rows = [high, epsExact, epsOver, salesExact, salesOver, betaExact, betaOver, dvolExact, dvolOver];
        const filtered = applyScreenerFilters(rows, {
            ...DEFAULT_FILTERS,
            minEpsGrowthPct: 20,
            minSalesGrowthPct: 15,
            minBeta: 1,
            minDollarVol1M: 900,
        });
        expect(filtered.map((r) => r.symbol)).toEqual(['HIGH', 'EPSOVER', 'SALESOVER', 'BETAOVER', 'DVOL_OVER']);
    });

    it('marketRegime flag gates on marketAboveSma200', () => {
        const rows = [high, noRegime];
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, marketRegime: true }).map((r) => r.symbol)).toEqual(['HIGH']);
        expect(applyScreenerFilters(rows, { ...DEFAULT_FILTERS, marketRegime: false }).map((r) => r.symbol)).toEqual(['HIGH', 'NOREGIME']);
    });

    it('handles an empty row list', () => {
        expect(applyScreenerFilters([], DEFAULT_FILTERS)).toEqual([]);
    });
});

describe('sanitizeFilterState', () => {
    it('returns defaults for null or non-object input', () => {
        expect(sanitizeFilterState(null)).toEqual(DEFAULT_FILTERS);
        expect(sanitizeFilterState('nope')).toEqual(DEFAULT_FILTERS);
        expect(sanitizeFilterState(undefined)).toEqual(DEFAULT_FILTERS);
    });

    it('merges valid new keys over defaults, ignores old/unknown and malformed values', () => {
        const out = sanitizeFilterState({
            minRs: 80,
            maStack: false,
            marketRegime: false,
            minEpsGrowthPct: '50', // string — invalid
            maxPctFrom52wHigh: NaN, // not finite — invalid
            stage2: true, // removed key — ignored
            minScore: 3, // removed key — ignored
            minPrice: 10, // removed key — ignored
            bogus: 1, // unknown — ignored
        });
        expect(out.minRs).toBe(80);
        expect(out.maStack).toBe(false);
        expect(out.marketRegime).toBe(false);
        expect(out.minEpsGrowthPct).toBe(DEFAULT_FILTERS.minEpsGrowthPct);
        expect(out.maxPctFrom52wHigh).toBe(DEFAULT_FILTERS.maxPctFrom52wHigh);
        expect('stage2' in out).toBe(false); // removed key — ignored
        expect('minScore' in out).toBe(false); // removed key — ignored
        expect('minPrice' in out).toBe(false); // removed key — ignored
    });
});

describe('URL filter codec', () => {
    it('serializes non-defaults to flat readable params — no JSON, no encoding', () => {
        const params = filtersToUrlParams({ ...DEFAULT_FILTERS, maStack: false, minRs: 80 });
        expect(params.toString()).toBe('maStack=0&minRs=80');
    });

    it('serializes defaults to an empty param set', () => {
        expect(filtersToUrlParams(DEFAULT_FILTERS).toString()).toBe('');
    });

    it('round-trips a full non-default state', () => {
        const f = {
            ...DEFAULT_FILTERS,
            maStack: false,
            sma200Rising: false,
            rsFilter: false,
            minRs: 80,
            near52wHigh: false,
            maxPctFrom52wHigh: 3,
            volumeFilter: false,
            minVolumeRatio: 2,
            accumulationFilter: false,
            epsFilter: false,
            minEpsGrowthPct: 40,
            salesFilter: false,
            minSalesGrowthPct: 30,
            marketCapFilter: false,
            minMarketCapB: 100,
            betaFilter: false,
            minBeta: 2,
            dollarVolFilter: false,
            minDollarVol1M: 5000,
            marketRegime: false,
        };
        expect(filtersFromUrlParams(filtersToUrlParams(f))).toEqual(f);
    });

    it('filtersInUrl detects filter params among unrelated ones', () => {
        expect(filtersInUrl(new URLSearchParams('maStack=1&x=2'))).toBe(true);
        expect(filtersInUrl(new URLSearchParams('x=2'))).toBe(false);
        expect(filtersInUrl(new URLSearchParams(''))).toBe(false);
    });

    it('ignores malformed or empty numeric values in the URL', () => {
        const f = filtersFromUrlParams(new URLSearchParams('minRs=abc&maStack=1&minBeta='));
        expect(f.minRs).toBe(DEFAULT_FILTERS.minRs);
        expect(f.maStack).toBe(true); // absent → default true
        expect(f.minBeta).toBe(DEFAULT_FILTERS.minBeta);
    });

    it('a false boolean is encoded as a param and parsed back as false', () => {
        const f = { ...DEFAULT_FILTERS, maStack: false };
        expect(filtersToUrlParams(f).get('maStack')).toBe('0');
        expect(filtersFromUrlParams(filtersToUrlParams(f))).toEqual(f);
    });
});
