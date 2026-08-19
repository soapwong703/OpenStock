import { describe, expect, it } from 'vitest';

import {
    sma,
    avg,
    detectStage2,
    detectGoldenCross,
    detectBreakout,
    detectGcRetest,
    rsi,
    rsScore,
    percentileRank,
    pctFrom52wHigh,
    beta5y,
    computeScore,
} from '@/lib/technical/indicators';

describe('sma', () => {
    it('returns null until period bars exist, then the rolling average', () => {
        const out = sma([1, 2, 3, 4, 5], 3);
        expect(out.slice(0, 2)).toEqual([null, null]);
        expect(out[2]).toBeCloseTo(2);
        expect(out[3]).toBeCloseTo(3);
        expect(out[4]).toBeCloseTo(4);
    });

    it('handles an empty series', () => {
        expect(sma([], 10)).toEqual([]);
    });
});

describe('avg', () => {
    it('returns null for empty input', () => {
        expect(avg([])).toBeNull();
    });

    it('averages values', () => {
        expect(avg([1, 2, 3, 4])).toBeCloseTo(2.5);
    });
});

describe('detectStage2', () => {
    const rising = (base: number, n: number) => base + n;

    it('flags a textbook Stage 2: price above rising 150/200 MAs with MA alignment', () => {
        expect(
            detectStage2({
                price: 120,
                sma50: 110,
                sma150: 105,
                sma150Prev: 103,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(true);
    });

    it('rejects when price is below the 50-day MA', () => {
        expect(
            detectStage2({
                price: 108,
                sma50: 110,
                sma150: 105,
                sma150Prev: 103,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(false);
    });

    it('rejects when price is below the 150-day MA (Stage 3/4 behavior)', () => {
        expect(
            detectStage2({
                price: 95,
                sma50: 100,
                sma150: 105,
                sma150Prev: 103,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(false);
    });

    it('rejects when the 150-day MA is falling', () => {
        expect(
            detectStage2({
                price: 120,
                sma50: 110,
                sma150: 105,
                sma150Prev: 107,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(false);
    });

    it('rejects when the 200-day MA is falling', () => {
        expect(
            detectStage2({
                price: 120,
                sma50: 110,
                sma150: 105,
                sma150Prev: 103,
                sma200: 100,
                sma200Prev: 101,
            }),
        ).toBe(false);
    });

    it('rejects when the 150-day MA is below the 200-day MA', () => {
        expect(
            detectStage2({
                price: 120,
                sma50: 110,
                sma150: 95,
                sma150Prev: 93,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(false);
    });

    it('rejects when price data is missing', () => {
        expect(
            detectStage2({
                price: 0,
                sma50: 110,
                sma150: 105,
                sma150Prev: 103,
                sma200: 100,
                sma200Prev: 99,
            }),
        ).toBe(false);
    });
});

describe('detectGoldenCross', () => {
    it('detects a fresh cross within the window', () => {
        // 50-SMA flat at 100 for 40 days, then steps to 110 → cross on day 40
        const sma50 = [...Array(40).fill(100), ...Array(10).fill(110)];
        const sma200 = Array(50).fill(100);

        const result = detectGoldenCross(sma50, sma200, 15);
        expect(result.fresh).toBe(true);
        expect(result.active).toBe(true);
        expect(result.daysSinceCross).toBe(9); // crossed 10 sessions ago (last index 49)
    });

    it('reports not fresh when the cross is older than the window', () => {
        const sma50 = [...Array(30).fill(90), ...Array(40).fill(110)];
        const sma200 = Array(70).fill(100);

        const result = detectGoldenCross(sma50, sma200, 15);
        expect(result.fresh).toBe(false);
        expect(result.active).toBe(true);
        expect(result.daysSinceCross).toBe(39);
    });

    it('reports active without a cross when 50 is already above 200', () => {
        const sma50 = Array(60).fill(110);
        const sma200 = Array(60).fill(100);

        const result = detectGoldenCross(sma50, sma200, 15);
        expect(result.fresh).toBe(false);
        expect(result.active).toBe(true);
        expect(result.daysSinceCross).toBeNull();
    });

    it('reports nothing when 50 is below 200', () => {
        const sma50 = Array(60).fill(90);
        const sma200 = Array(60).fill(100);

        const result = detectGoldenCross(sma50, sma200, 15);
        expect(result.fresh).toBe(false);
        expect(result.active).toBe(false);
        expect(result.daysSinceCross).toBeNull();
    });

    it('ignores null prelude values', () => {
        const sma50 = [null, null, ...Array(50).fill(105)];
        const sma200 = [null, null, ...Array(50).fill(100)];

        const result = detectGoldenCross(sma50, sma200, 15);
        expect(result.fresh).toBe(false);
        expect(result.active).toBe(true);
    });
});

describe('detectBreakout', () => {
    it('flags price above the prior 60-day high', () => {
        const priorHighs = [...Array(30).fill(100), ...Array(30).fill(115)];
        expect(detectBreakout(116.5, priorHighs)).toEqual({
            breakout: true,
            priorHigh: 115,
        });
    });

    it('rejects price below the prior high', () => {
        const priorHighs = [...Array(60).fill(115)];
        expect(detectBreakout(114, priorHighs).breakout).toBe(false);
    });

    it('rejects when there is not enough history', () => {
        expect(detectBreakout(120, [100, 101, 102])).toEqual({
            breakout: false,
            priorHigh: null,
        });
    });
});

describe('rsi', () => {
    it('returns 100 for a strictly rising series', () => {
        const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
        expect(rsi(closes, 14)).toBe(100);
    });

    it('returns 0 for a strictly falling series', () => {
        const closes = Array.from({ length: 30 }, (_, i) => 100 - i);
        expect(rsi(closes, 14)).toBe(0);
    });

    it('returns ~50 for an alternating series', () => {
        const closes = Array.from({ length: 60 }, (_, i) => 100 + (i % 2 === 0 ? 1 : -1));
        const value = rsi(closes, 14);
        expect(value).not.toBeNull();
        expect(value).toBeGreaterThan(40);
        expect(value).toBeLessThan(60);
    });

    it('returns null with insufficient data', () => {
        expect(rsi([1, 2, 3], 14)).toBeNull();
    });
});

describe('computeScore', () => {
    const noGc = { fresh: false, active: false, daysSinceCross: null };

    it('scores 11 when every signal stacks', () => {
        expect(
            computeScore({
                stage2: true,
                gc20_50: { fresh: true, active: true, daysSinceCross: 2 },
                gc50_200: { fresh: true, active: true, daysSinceCross: 3 },
                gcRetest: true,
                breakout: true,
                volumeConfirmed: true,
            }),
        ).toBe(11);
    });

    it('scores 3 for a lone Stage 2', () => {
        expect(
            computeScore({
                stage2: true,
                gc20_50: noGc,
                gc50_200: noGc,
                gcRetest: false,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(3);
    });

    it('scores 2 for a fresh 50/200 golden cross alone', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: { fresh: true, active: true, daysSinceCross: 1 },
                gcRetest: false,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(2);
    });

    it('scores 1 for an old (active but not fresh) 50/200 cross', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: { fresh: false, active: true, daysSinceCross: 40 },
                gcRetest: false,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(1);
    });

    it('scores 1 for a fresh 20/50 cross alone', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: { fresh: true, active: true, daysSinceCross: 1 },
                gc50_200: noGc,
                gcRetest: false,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(1);
    });

    it('does not credit a cross that has fallen back below (fresh but not active)', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: { fresh: true, active: false, daysSinceCross: 1 },
                gc50_200: { fresh: true, active: false, daysSinceCross: 1 },
                gcRetest: false,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(0);
    });

    it('scores 2 for a retest alone', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: noGc,
                gcRetest: true,
                breakout: false,
                volumeConfirmed: false,
            }),
        ).toBe(2);
    });

    it('scores 1 for an unconfirmed breakout alone', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: noGc,
                gcRetest: false,
                breakout: true,
                volumeConfirmed: false,
            }),
        ).toBe(1);
    });

    it('scores 3 for a volume-confirmed breakout alone', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: noGc,
                gcRetest: false,
                breakout: true,
                volumeConfirmed: true,
            }),
        ).toBe(3);
    });

    it('scores 1 for volume confirmation without a breakout', () => {
        expect(
            computeScore({
                stage2: false,
                gc20_50: noGc,
                gc50_200: noGc,
                gcRetest: false,
                breakout: false,
                volumeConfirmed: true,
            }),
        ).toBe(1);
    });
});

describe('rsScore', () => {
    it('computes the 40/20/40 weighted 3/6/12-month return', () => {
        // 300 days: rises 1%/day → 3m, 6m, 12m returns are all ≈ same pace
        const closes = Array.from({ length: 300 }, (_, i) => 100 + i);
        const score = rsScore(closes);
        expect(score).not.toBeNull();
        // 12-month window: (100+299)/(100+299-252) - 1 = 399/147 - 1 ≈ 1.714
        const expected = 0.4 * (399 / (399 - 63) - 1) + 0.2 * (399 / (399 - 126) - 1) + 0.4 * (399 / (399 - 252) - 1);
        expect(score).toBeCloseTo(expected, 6);
    });

    it('returns null with fewer than 12 months of bars', () => {
        expect(rsScore(Array.from({ length: 200 }, () => 100))).toBeNull();
    });
});

describe('percentileRank', () => {
    it('maps top 1% to ~99 and top 5% to ~95', () => {
        const values = Array.from({ length: 200 }, (_, i) => i);
        expect(percentileRank(values, 199)).toBe(99); // 199/200 below → 99.5 → 100 → clamp 99
        expect(percentileRank(values, 190)).toBe(95); // 190/200 below → 95
    });

    it('maps median to ~50', () => {
        const values = Array.from({ length: 200 }, (_, i) => i);
        expect(percentileRank(values, 100)).toBe(50);
    });

    it('clamps to the 1-99 range', () => {
        const values = [1, 2, 3];
        expect(percentileRank(values, 100)).toBe(99);
        expect(percentileRank(values, -100)).toBe(1);
    });

    it('returns 50 for an empty universe', () => {
        expect(percentileRank([], 5)).toBe(50);
    });
});

describe('pctFrom52wHigh', () => {
    it('is negative when price is below the trailing-252-day high', () => {
        const highs = [...Array(252).fill(100), 120];
        expect(pctFrom52wHigh(highs, 110)).toBeCloseTo((110 / 120 - 1) * 100);
    });

    it('is 0 when price equals the high', () => {
        const highs = Array(252).fill(100);
        expect(pctFrom52wHigh(highs, 100)).toBe(0);
    });

    it('is positive when price breaks above the high', () => {
        const highs = Array(252).fill(100);
        expect(pctFrom52wHigh(highs, 105)).toBeCloseTo(5);
    });

    it('only considers the trailing 252 highs', () => {
        // High of 200 sits 300 bars back → ignored; trailing window maxes at 100
        const highs = [...Array(300).fill(200), ...Array(252).fill(100)];
        expect(pctFrom52wHigh(highs, 110)).toBeCloseTo(10);
    });

    it('returns null for empty input, non-positive high, or non-positive price', () => {
        expect(pctFrom52wHigh([], 100)).toBeNull();
        expect(pctFrom52wHigh([0, -5], 100)).toBeNull();
        expect(pctFrom52wHigh([100, 120], 0)).toBeNull();
    });
});

describe('beta5y', () => {
    // Deterministic LCG noise so the test is reproducible (no RNG state).
    const makeRets = (seed: number, drift: number, n = 1300) => {
        const rets: number[] = [];
        let s = seed;
        for (let i = 0; i < n; i++) {
            s = (s * 1103515245 + 12345) % 2147483648;
            rets.push(drift + ((s / 2147483648) - 0.5) * 0.02);
        }
        return rets;
    };
    const toPrices = (rets: number[]) => {
        const prices = [100];
        for (const r of rets) prices.push(prices[prices.length - 1] * (1 + r));
        return prices;
    };

    const mktRets = makeRets(7, 0.0003);
    const market = toPrices(mktRets);

    it('computes beta = 2 for a symbol with twice the market return', () => {
        expect(beta5y(toPrices(mktRets.map((r) => 2 * r)), market)).toBeCloseTo(2, 2);
    });

    it('computes beta = 1 for a symbol matching the market', () => {
        expect(beta5y(market, market)).toBeCloseTo(1, 2);
    });

    it('computes beta = -1 for a perfectly inverse symbol', () => {
        expect(beta5y(toPrices(mktRets.map((r) => -r)), market)).toBeCloseTo(-1, 2);
    });

    it('returns null with insufficient history', () => {
        expect(beta5y(Array(100).fill(100), market)).toBeNull();
    });

    it('returns null for a flat market', () => {
        expect(beta5y(market, Array(1300).fill(100))).toBeNull();
    });
});

describe('detectGcRetest', () => {
    // Rising 50-day MA (100 → 100.6) and price above it, with one recent
    // session touching the MA (low within 0.5%) and holding above it.
    const sma50 = Array(60).fill(100);
    sma50[58] = 100.4;
    sma50[59] = 100.6;

    const lows = Array(60).fill(99);
    const closes = Array(60).fill(101);
    closes[55] = 100.2; // close above the MA after touching it
    lows[55] = 99.9; // low within 0.5% of the MA (100 * 1.005 = 100.5)

    it('flags a pullback that touched the rising MA and held', () => {
        expect(
            detectGcRetest({
                lows,
                closes,
                sma50,
                daysSinceCross: 20,
            }),
        ).toBe(true);
    });

    it('rejects when the cross is too old', () => {
        expect(
            detectGcRetest({
                lows,
                closes,
                sma50,
                daysSinceCross: 90,
            }),
        ).toBe(false);
    });

    it('rejects when there was never a cross', () => {
        expect(
            detectGcRetest({
                lows,
                closes,
                sma50,
                daysSinceCross: null,
            }),
        ).toBe(false);
    });

    it('rejects when price is below the MA', () => {
        expect(
            detectGcRetest({
                lows,
                closes: Array(60).fill(99),
                sma50,
                daysSinceCross: 10,
            }),
        ).toBe(false);
    });
});
