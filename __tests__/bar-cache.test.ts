import { describe, expect, it } from 'vitest';

import { barsNeedRefresh, lastBarDateIso, mergeBars } from '@/lib/market/universe';
import type { YahooBar } from '@/lib/actions/yahoo-finance.actions';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date();
const daysAgo = (n: number) => new Date(today.getTime() - n * DAY);

function bar(date: Date, close: number): YahooBar {
    return { date, open: null, high: null, low: null, close, volume: null };
}

describe('barsNeedRefresh', () => {
    it('refreshes when there is no known last-bar date', () => {
        expect(barsNeedRefresh(null)).toBe(true);
        expect(barsNeedRefresh(undefined as unknown as string)).toBe(true);
    });

    it('keeps a bar from the previous trading day current through the weekend', () => {
        // A Friday bar is still current on Monday (cutoff = today - 3 days).
        expect(barsNeedRefresh(iso(daysAgo(3)))).toBe(false);
        expect(barsNeedRefresh(iso(daysAgo(2)))).toBe(false);
        expect(barsNeedRefresh(iso(today))).toBe(false);
    });

    it('refreshes once the tail falls behind the cutoff', () => {
        expect(barsNeedRefresh(iso(daysAgo(4)))).toBe(true);
        expect(barsNeedRefresh('2020-01-01')).toBe(true);
    });
});

describe('lastBarDateIso', () => {
    it('returns the last bar date as an ISO calendar day', () => {
        const bars = [bar(daysAgo(3), 1), bar(daysAgo(1), 2)];
        expect(lastBarDateIso(bars)).toBe(iso(daysAgo(1)));
    });

    it('handles string dates from the cache JSON round-trip', () => {
        const bars = [{ date: daysAgo(1).toISOString(), close: 1 } as unknown as YahooBar];
        expect(lastBarDateIso(bars)).toBe(iso(daysAgo(1)));
    });

    it('returns null for empty or null input', () => {
        expect(lastBarDateIso([])).toBeNull();
        expect(lastBarDateIso(null)).toBeNull();
        expect(lastBarDateIso(undefined)).toBeNull();
    });
});

describe('mergeBars', () => {
    it('appends a tail after the cached history', () => {
        const cached = [bar(daysAgo(5), 10), bar(daysAgo(4), 11)];
        const tail = [bar(daysAgo(4), 11.5), bar(daysAgo(3), 12)]; // overlap + new
        const merged = mergeBars(cached, tail);
        expect(merged.map((b) => iso(b.date))).toEqual([
            iso(daysAgo(5)),
            iso(daysAgo(4)),
            iso(daysAgo(3)),
        ]);
        // The overlapping date takes the tail's (revised) value.
        expect(merged.find((b) => iso(b.date) === iso(daysAgo(4)))?.close).toBe(11.5);
    });

    it('is ascending and dedupes by calendar day', () => {
        const cached = [bar(daysAgo(2), 20), bar(daysAgo(5), 21)];
        const tail = [bar(daysAgo(3), 22), bar(daysAgo(2), 23)];
        const merged = mergeBars(cached, tail);
        expect(merged.map((b) => iso(b.date))).toEqual([iso(daysAgo(5)), iso(daysAgo(3)), iso(daysAgo(2))]);
    });
});
