import { describe, expect, it } from 'vitest';

import { parseAiPicks, buildAiPicksPrompt, type AiPick } from '@/lib/screener/ai-picks';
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
        volumeRatio: 1.8,
        volume: null,
        score,
        rsi14: 55,
        sma20: 90,
        sma50: 95,
        sma150: 85,
        sma200: 90,
        pctFrom52wHigh: -3,
        beta: 1.2,
        dollarVolume1M: 5e9,
        sma200Rising: true,
        volumeAccumulation: true,
        marketAboveSma200: true,
        epsGrowthYoY: 40,
        salesGrowthYoY: 25,
    };
}

const FULL_PICK = {
    symbol: 'AAPL',
    confidence_score: 92,
    action_recommendation: 'BUY_ON_BREAKOUT',
    score_breakdown: { catalyst_score: 32, technical_score: 28, rs_leadership_score: 18, risk_liquidity_score: 14 },
    key_catalyst: 'Earnings beat, AI momentum',
    entry_setup: 'VCP breakout above key resistance',
    risk_control: { stop_loss_price: 132.5, stop_loss_pct: '-5.6%', is_overextended: false },
    reasoning_summary: 'Fresh breakout with strong catalyst',
};

describe('parseAiPicks', () => {
    it('parses a valid structured pick with breakdown and risk fields', () => {
        const text = JSON.stringify([FULL_PICK]);
        const picks = parseAiPicks(text, VALID);
        expect(picks).toHaveLength(1);
        expect(picks[0]).toEqual<AiPick>({
            symbol: 'AAPL',
            confidenceScore: 92,
            actionRecommendation: 'BUY_ON_BREAKOUT',
            scoreBreakdown: { catalystScore: 32, technicalScore: 28, rsLeadershipScore: 18, riskLiquidityScore: 14 },
            keyCatalyst: 'Earnings beat, AI momentum',
            entrySetup: 'VCP breakout above key resistance',
            riskControl: { stopLossPrice: 132.5, stopLossPct: '-5.6%', isOverextended: false },
            reasoningSummary: 'Fresh breakout with strong catalyst',
        });
    });

    it('clamps confidence_score to 0-100 and rounds', () => {
        const text = JSON.stringify([
            { symbol: 'AMD', confidence_score: 150, reasoning_summary: 'too hot' },
            { symbol: 'JPM', confidence_score: -5, reasoning_summary: 'too cold' },
            { symbol: 'NVDA', confidence_score: 92.4, reasoning_summary: 'rounds' },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks.find((p) => p.symbol === 'AMD')?.confidenceScore).toBe(100);
        expect(picks.find((p) => p.symbol === 'JPM')?.confidenceScore).toBe(0);
        expect(picks.find((p) => p.symbol === 'NVDA')?.confidenceScore).toBe(92);
    });

    it('validates the action enum; invalid falls back to WATCH_FOR_RETEST', () => {
        const text = JSON.stringify([
            { symbol: 'AAPL', confidence_score: 90, action_recommendation: 'BUY_ON_BREAKOUT', reasoning_summary: 'a' },
            { symbol: 'MSFT', confidence_score: 85, action_recommendation: 'SELL_EVERYTHING', reasoning_summary: 'b' },
            { symbol: 'NVDA', confidence_score: 80, action_recommendation: 'avoid', reasoning_summary: 'c' },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks.find((p) => p.symbol === 'AAPL')?.actionRecommendation).toBe('BUY_ON_BREAKOUT');
        expect(picks.find((p) => p.symbol === 'MSFT')?.actionRecommendation).toBe('WATCH_FOR_RETEST');
        expect(picks.find((p) => p.symbol === 'NVDA')?.actionRecommendation).toBe('AVOID'); // lowercased, normalized
    });

    it('missing score_breakdown / risk_control become zeros / defaults', () => {
        const text = JSON.stringify([
            {
                symbol: 'TSLA',
                confidence_score: 78,
                action_recommendation: 'WATCH_FOR_RETEST',
                reasoning_summary: 'no breakdown given',
            },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks[0].scoreBreakdown).toEqual({ catalystScore: 0, technicalScore: 0, rsLeadershipScore: 0, riskLiquidityScore: 0 });
        expect(picks[0].riskControl).toEqual({ stopLossPrice: null, stopLossPct: '', isOverextended: false });
    });

    it('negative breakdown scores are clamped to 0', () => {
        const text = JSON.stringify([
            {
                symbol: 'GOOGL',
                confidence_score: 70,
                score_breakdown: { catalyst_score: -20, technical_score: 30 },
                reasoning_summary: 'clamp',
            },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks[0].scoreBreakdown.catalystScore).toBe(0);
        expect(picks[0].scoreBreakdown.technicalScore).toBe(30);
    });

    it('AVOID picks are preserved by parse (the drop happens in getAiPicks)', () => {
        const text = JSON.stringify([
            { symbol: 'META', confidence_score: 60, action_recommendation: 'AVOID', reasoning_summary: 'red flag' },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks).toHaveLength(1);
        expect(picks[0].actionRecommendation).toBe('AVOID');
    });

    it('drops entries missing symbol, confidence_score, or reasoning_summary', () => {
        const text = JSON.stringify([
            { confidence_score: 90, reasoning_summary: 'no symbol' },
            { symbol: 'FAKE', confidence_score: 90, reasoning_summary: 'not in list' },
            { symbol: 'NVDA', reasoning_summary: 'no confidence' },
            { symbol: 'TSLA', confidence_score: 70, reasoning_summary: '   ' },
            { symbol: 'SHOP', confidence_score: 70, reasoning_summary: 'valid pick' },
        ]);
        expect(parseAiPicks(text, VALID)).toEqual([expect.objectContaining({ symbol: 'SHOP' })]);
    });

    it('strips markdown code fences', () => {
        const text = `\`\`\`json\n${JSON.stringify([FULL_PICK])}\`\`\``;
        expect(parseAiPicks(text, VALID)).toHaveLength(1);
        expect(parseAiPicks(text, VALID)[0].symbol).toBe('AAPL');
    });

    it('caps at 10 picks', () => {
        const symbols = [...VALID];
        const many = Array.from({ length: 15 }, (_, i) => ({
            symbol: symbols[i % symbols.length],
            confidence_score: 90,
            reasoning_summary: `pick ${i}`,
        }));
        expect(parseAiPicks(JSON.stringify(many), VALID)).toHaveLength(10);
    });

    it('truncates over-long text fields', () => {
        const text = JSON.stringify([
            { symbol: 'SHOP', confidence_score: 90, reasoning_summary: 'x'.repeat(500), key_catalyst: 'y'.repeat(500) },
        ]);
        const picks = parseAiPicks(text, VALID);
        expect(picks[0].reasoningSummary.length).toBeLessThanOrEqual(240);
        expect(picks[0].keyCatalyst.length).toBeLessThanOrEqual(240);
    });

    it('upper-cases symbols before validating', () => {
        const text = JSON.stringify([
            { symbol: 'aapl', confidence_score: 88, reasoning_summary: 'case-insensitive' },
        ]);
        expect(parseAiPicks(text, VALID)[0].symbol).toBe('AAPL');
    });

    it('returns [] for non-JSON responses', () => {
        expect(parseAiPicks('Sure, here are my picks:', VALID)).toEqual([]);
        expect(parseAiPicks('{ "not": "an array" }', VALID)).toEqual([]);
        expect(parseAiPicks('', VALID)).toEqual([]);
    });
});

describe('buildAiPicksPrompt', () => {
    it('ranks input hits by score and includes the top 30 only', () => {
        const hits = Array.from({ length: 40 }, (_, i) => hit(`SYM${i}`, i));
        const prompt = buildAiPicksPrompt(hits);
        expect(prompt).toContain('SYM39'); // highest score
        expect(prompt).not.toContain('SYM0'); // lowest score dropped
    });

    it('includes the doc rubric weights and scoring bands', () => {
        const prompt = buildAiPicksPrompt([hit('AAPL')]);
        expect(prompt).toContain('Catalyst & sentiment (35)');
        expect(prompt).toContain('Technical entry quality (30)');
        expect(prompt).toContain('RS & sector leadership (20)');
        expect(prompt).toContain('Risk & liquidity (15)');
        expect(prompt).toContain('+25 to +35'); // earnings beat band
        expect(prompt).toContain('+20 to +30'); // VCP / GC band
        expect(prompt).toContain('+18 to +20'); // RS >= 98 band
        expect(prompt).toContain('+10 to +15'); // risk band
    });

    it('restores the news digest placeholder and JSON schema key names', () => {
        const prompt = buildAiPicksPrompt([hit('AAPL')]);
        expect(prompt).toContain('{{newsDigest}}');
        expect(prompt).toContain('Market news digest');
        // JSON schema keys the parser expects
        for (const key of [
            'confidence_score',
            'action_recommendation',
            'score_breakdown',
            'catalyst_score',
            'technical_score',
            'rs_leadership_score',
            'risk_liquidity_score',
            'key_catalyst',
            'entry_setup',
            'risk_control',
            'stop_loss_price',
            'stop_loss_pct',
            'is_overextended',
            'reasoning_summary',
        ]) {
            expect(prompt).toContain(key);
        }
    });

    it('candidate lines carry the new technical fields', () => {
        const prompt = buildAiPicksPrompt([hit('AAPL')]);
        expect(prompt).toContain('sma20 $90.00');
        expect(prompt).toContain('sma50 $95.00');
        expect(prompt).toContain('sma200 $90.00');
        expect(prompt).toContain('52wHigh -3.0%');
        expect(prompt).toContain('volRatio 1.8×');
        expect(prompt).toContain('beta 1.20');
    });

    it('renders "—" for null candidate fields', () => {
        const sparse = hit('AAPL');
        sparse.sma20 = null;
        sparse.beta = null;
        const prompt = buildAiPicksPrompt([sparse]);
        expect(prompt).toContain('sma20 —');
        expect(prompt).toContain('beta —');
    });
});
