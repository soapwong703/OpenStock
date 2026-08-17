import { describe, expect, it } from 'vitest';

import { chunk, filterUsStockList } from '@/lib/market/universe';

describe('chunk', () => {
    it('splits into fixed-size chunks', () => {
        expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([
            [1, 2, 3],
            [4, 5, 6],
            [7],
        ]);
    });

    it('returns one chunk when the array fits', () => {
        expect(chunk(['a', 'b'], 5)).toEqual([['a', 'b']]);
    });

    it('returns an empty array for empty input', () => {
        expect(chunk([], 3)).toEqual([]);
    });
});

describe('filterUsStockList', () => {
    it('keeps Common Stock and ADR, drops ETFs and other instruments', () => {
        const raw = [
            { symbol: 'AAPL', description: 'Apple Inc', type: 'Common Stock' },
            { symbol: 'BABA', description: 'Alibaba Group', type: 'ADR' },
            { symbol: 'SPY', description: 'SPDR S&P 500 ETF', type: 'ETF' },
            { symbol: 'PFF', description: 'iShares Preferred', type: 'Preferred Stock' },
            { symbol: 'BRK.B', description: 'Berkshire Hathaway', type: 'Common Stock' },
            { symbol: 'ABC', type: 'Common Stock' }, // missing description
            { symbol: '', description: 'No symbol', type: 'Common Stock' },
        ];

        const filtered = filterUsStockList(raw);
        expect(filtered).toEqual([
            { symbol: 'AAPL', name: 'Apple Inc' },
            { symbol: 'BABA', name: 'Alibaba Group' },
            { symbol: 'BRK-B', name: 'Berkshire Hathaway' },
        ]);
    });

    it('dedupes symbols', () => {
        const filtered = filterUsStockList([
            { symbol: 'aapl', description: 'Apple Inc', type: 'Common Stock' },
            { symbol: 'AAPL', description: 'Apple Inc', type: 'Common Stock' },
        ]);
        expect(filtered).toHaveLength(1);
    });

    it('rejects malformed symbols', () => {
        const filtered = filterUsStockList([
            { symbol: 'BAD SYMBOL!', description: 'x', type: 'Common Stock' },
        ]);
        expect(filtered).toHaveLength(0);
    });
});
