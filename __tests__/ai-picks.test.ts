import { describe, expect, it } from 'vitest';

import { parseAiPicks, buildAiPicksPrompt } from '@/lib/screener/ai-picks';
import type { ScreenerHitData } from '@/database/models/screener.model';

const VALID = new Set(['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMD', 'AMZN', 'META', 'GOOGL', 'NFLX', 'JPM', 'CRM', 'SHOP']);

function hit(symbol: string, score = 5): ScreenerHitData {
    return {
        symbol,
        name: symbol,
        price: 100,
        change: 1,
        changePercent: 1,
        marketCap: 100e9,
        rsRating: 97,
        stage2: true,
        gc20_50: false,
        gc50_200: false,
        gcRetest: false,
        goldenCrossActive: true,
        daysSinceCross: 10,
        breakout: false,
        priorHigh: null,
        volumeConfirmed: false,
        volumeRatio: null,
        score,
        rsi14: 55,
        sma50: 95,
        sma200: 90,
    };
}

describe('parseAiPicks', () => {
    it('parses a clean JSON array', () => {
        const text = '[{"symbol":"AAPL","confidence":87,"reason":"Strong stage-2 breakout"}]';
        expect(parseAiPicks(text, VALID)).toEqual([
            { symbol: 'AAPL', confidence: 87, reason: 'Strong stage-2 breakout' },
        ]);
    });

    it('strips markdown code fences', () => {
        const text = '```json\n[{"symbol":"MSFT","confidence":80,"reason":"Golden cross"}]```';
        expect(parseAiPicks(text, VALID)).toHaveLength(1);
        expect(parseAiPicks(text, VALID)[0].symbol).toBe('MSFT');
    });

    it('drops unknown symbols and empty reasons', () => {
        const text = JSON.stringify([
            { symbol: 'FAKE', confidence: 90, reason: 'not in list' },
            { symbol: 'NVDA', confidence: 75, reason: '' },
            { symbol: 'TSLA', confidence: 70, reason: 'valid pick' },
        ]);
        expect(parseAiPicks(text, VALID)).toEqual([
            { symbol: 'TSLA', confidence: 70, reason: 'valid pick' },
        ]);
    });

    it('clamps confidence to 0-100', () => {
        const text = JSON.stringify([
            { symbol: 'AMD', confidence: 150, reason: 'too hot' },
            { symbol: 'JPM', confidence: -5, reason: 'too cold' },
        ]);
        expect(parseAiPicks(text, VALID)).toEqual([
            { symbol: 'AMD', confidence: 100, reason: 'too hot' },
            { symbol: 'JPM', confidence: 0, reason: 'too cold' },
        ]);
    });

    it('caps at 10 picks', () => {
        const symbols = [...VALID];
        const many = Array.from({ length: 15 }, (_, i) => ({
            symbol: symbols[i % symbols.length],
            confidence: 90,
            reason: `pick ${i}`,
        }));
        expect(parseAiPicks(JSON.stringify(many), VALID)).toHaveLength(10);
    });

    it('truncates over-long reasons', () => {
        const text = JSON.stringify([
            { symbol: 'SHOP', confidence: 90, reason: 'x'.repeat(500) },
        ]);
        expect(parseAiPicks(text, VALID)[0].reason.length).toBeLessThanOrEqual(240);
    });

    it('returns [] for non-JSON responses', () => {
        expect(parseAiPicks('Sure, here are my picks:', VALID)).toEqual([]);
        expect(parseAiPicks('{ "not": "an array" }', VALID)).toEqual([]);
        expect(parseAiPicks('', VALID)).toEqual([]);
    });

    it('upper-cases symbols before validating', () => {
        const text = '[{"symbol":"aapl","confidence":88,"reason":"case-insensitive"}]';
        expect(parseAiPicks(text, VALID)[0].symbol).toBe('AAPL');
    });
});

describe('buildAiPicksPrompt', () => {
    it('ranks input hits by score and includes the top 30 only', () => {
        const hits = Array.from({ length: 40 }, (_, i) => hit(`SYM${i}`, i));
        const prompt = buildAiPicksPrompt(hits);
        expect(prompt).toContain('SYM39'); // highest score
        expect(prompt).not.toContain('SYM0'); // lowest score dropped
        expect(prompt).toContain('{{newsDigest}}');
        expect(prompt).toContain('confidence');
    });

    it('includes RS rating and signal flags', () => {
        const prompt = buildAiPicksPrompt([hit('AAPL')]);
        expect(prompt).toContain('RS 97');
        expect(prompt).toContain('Stage2');
    });
});
