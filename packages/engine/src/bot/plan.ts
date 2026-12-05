// Planning helpers for the heuristic bot (2026-12 rework, see docs/research/BOT_AI_SURVEY.md).
//
// The idea comes from the JSettlers robot ("building speed estimates"): instead of saving for the build
// that misses the fewest cards, estimate HOW LONG each build takes with my production, my hand and my
// trade ratios, and pick the one with the best value per unit of time. Everything here is pure and
// works on plain numbers so it is cheap enough to call for every candidate trade or discard.
import type { Bag } from '../types';

/** Never estimate beyond this many rounds: "not in this game". */
export const ETA_CAP = 16;
const STEP = 0.25;

/**
 * Expected rounds (one round = every player rolls once) until `hand` plus production `rate` (cards per
 * round, per resource) covers `cost`, counting surplus cards traded away at `ratio[r]`:1 (bank or
 * harbor). 0 means affordable now (possibly with trades). Capped at ETA_CAP.
 */
export function etaRounds(cost: Bag, hand: Bag, rate: Bag, ratio: Record<string, number>, resources: string[]): number {
  for (let t = 0; t <= ETA_CAP; t += STEP) {
    let deficit = 0;
    let credit = 0;
    for (const r of resources) {
      const h = (hand[r] ?? 0) + (rate[r] ?? 0) * t;
      const n = cost[r] ?? 0;
      if (h < n) deficit += n - h;
      else credit += Math.floor((h - n) / (ratio[r] ?? 4) + 1e-9);
    }
    if (deficit <= 1e-9 || credit >= deficit - 1e-9) return t;
  }
  return ETA_CAP;
}

/** Bot personalities: small weight shifts that make bots play recognisably different games. */
export interface Style {
  id: 'builder' | 'tycoon' | 'warlord' | 'merchant' | 'roadbaron' | 'balanced';
  /** Multipliers on the value of each kind of goal. */
  city: number;
  settlement: number;
  road: number;
  card: number;
  /** How keen the bot is on player trades (offers per turn, accept margin shift). */
  trade: number;
  /** How hard the robber goes after the leader (vs. simply the richest hex). */
  aggro: number;
}

export const STYLES: Style[] = [
  { id: 'balanced', city: 1, settlement: 1, road: 1, card: 1, trade: 1, aggro: 1 },
  { id: 'builder', city: 0.95, settlement: 1.15, road: 1.1, card: 0.85, trade: 1, aggro: 0.9 },
  { id: 'tycoon', city: 1.2, settlement: 0.95, road: 0.85, card: 1.05, trade: 0.9, aggro: 1 },
  { id: 'warlord', city: 1, settlement: 0.95, road: 0.9, card: 1.35, trade: 0.8, aggro: 1.35 },
  { id: 'merchant', city: 1, settlement: 1, road: 0.95, card: 0.95, trade: 1.6, aggro: 0.8 },
  { id: 'roadbaron', city: 0.95, settlement: 1.05, road: 1.4, card: 0.9, trade: 1, aggro: 1 },
];

export const styleById = (id: string | undefined): Style => STYLES.find((s) => s.id === id) ?? STYLES[0];
