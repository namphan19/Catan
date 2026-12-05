// Bot rework (2026-12, docs/research/BOT_AI_SURVEY.md): build-time estimates, personalities
// and which levels search in planBot.
import { describe, expect, it } from 'vitest';
import { STYLES, SEARCH_TIME_SHARE, createGame, defaultStyle, planBot, styleById } from '../src';
import { ETA_CAP, etaRounds } from '../src/bot/plan';

const R = ['timber', 'clay', 'fiber', 'grain', 'stone'];
const bank4 = Object.fromEntries(R.map((r) => [r, 4]));
const city = { grain: 2, stone: 3 };

describe('etaRounds (building speed estimate)', () => {
  it('is 0 when the hand pays now, directly or through trades', () => {
    expect(etaRounds(city, { grain: 2, stone: 3 }, {}, bank4, R)).toBe(0);
    // 4 timber trade for the missing stone at 4:1.
    expect(etaRounds(city, { grain: 2, stone: 2, timber: 4 }, {}, bank4, R)).toBe(0);
    // ...but not at 4:1 with only 3 spare timber; a 3:1 harbor makes it work.
    expect(etaRounds(city, { grain: 2, stone: 2, timber: 3 }, {}, bank4, R)).toBe(ETA_CAP);
    expect(etaRounds(city, { grain: 2, stone: 2, timber: 3 }, {}, { ...bank4, timber: 3 }, R)).toBe(0);
  });

  it('waits for production and is faster with more of it', () => {
    const slow = etaRounds(city, {}, { grain: 0.5, stone: 0.5 }, bank4, R);
    const fast = etaRounds(city, {}, { grain: 1, stone: 1 }, bank4, R);
    expect(slow).toBeGreaterThan(fast);
    expect(fast).toBeCloseTo(3, 0);
  });
});

describe('bot personalities', () => {
  it('are fixed per game and seat, and spread over the styles', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const s = createGame({ seed: `style-${i}`, playerCount: 4 });
      for (const p of s.players) {
        const st = defaultStyle(s, p.id);
        expect(defaultStyle(s, p.id)).toBe(st);
        seen.add(st.id);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
    expect(styleById('merchant').trade).toBeGreaterThan(1);
    expect(styleById('nope')).toBe(STYLES[0]);
  });
});

describe('planBot levels', () => {
  it("'hard' searches with a share of the thinking time, 'normal' answers at once", () => {
    expect(SEARCH_TIME_SHARE.hard).toBeLessThan(SEARCH_TIME_SHARE.expert!);
    const s = createGame({ seed: 'plan-levels', playerCount: 4 });
    const id = s.turn.current;
    // Setup: several settlement spots to choose from, so the decision is searched.
    const hard = planBot(s, id, { level: 'hard', search: { timeMs: 400, clock: () => 0, maxIterations: 1 } });
    expect(hard.kind).toBe('search');
    if (hard.kind === 'search') {
      while (!hard.run.step(10));
      expect(hard.finish()?.t).toBe('placeSettlement');
    }
    expect(planBot(s, id, { level: 'normal' }).kind).toBe('now');
  });
});
