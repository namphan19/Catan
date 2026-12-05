// Bot diagnostics: per-policy averages over arena games (what the bots build, trade, lose to 7s).
// Usage: tsx fuzz/botStats.ts [games=40] [lineup=hard,legacy,legacy,legacy]
import { getGraph } from '../src/board/graph';
import { applyAction, createGame, decide, expertDecide, getLegalActions, getPlayerView, victoryPoints, type Action, type GameState } from '../src';
import { decide as legacyDecide } from './baseline/heuristic-v1';
import type { Policy } from './botArena';

const games = Number(process.argv[2] ?? 40);
const lineup = (process.argv[3] ?? 'hard,legacy,legacy,legacy').split(',') as Policy[];
const keys = ['games', 'wins', 'vp', 'settlement', 'city', 'road', 'buyCard', 'playCard', 'bankTrade', 'offerTrade', 'tradeDone', 'discarded', 'firstCity', 'robbedBy', 'longest', 'army', 'endOver', 'setupPips'];
const st: Record<string, Record<string, number>> = {};
const add = (p: string, k: string, n = 1) => ((st[p] ??= {})[k] = (st[p][k] ?? 0) + n);

for (let i = 0; i < games; i++) {
  const k = i % lineup.length;
  const seats = [...lineup.slice(k), ...lineup.slice(0, k)];
  let s: GameState = createGame({ seed: `stats-${i}`, playerCount: seats.length, rulesets: ['base'] });
  const pol = Object.fromEntries(s.players.map((p, j) => [p.id, seats[j]]));
  const firstCity: Record<string, number> = {};
  while (!s.winner && s.log.length < 20000) {
    const ids = s.players.map((p) => p.id);
    const order = [...ids.filter((x) => x !== s.turn.current), s.turn.current];
    let act: Action | null = null;
    for (const timedOut of [false, true]) {
      for (const id of order) {
        const legal = getLegalActions(s, id);
        if (!legal.length) continue;
        const view = getPlayerView(s, id);
        const p = pol[id];
        const bo = { level: p === 'legacy' ? ('hard' as const) : (p as 'hard'), tradeTimedOut: timedOut };
        act = p === 'legacy' ? legacyDecide(view, legal, bo) : p === 'expert' ? expertDecide(view, legal, { ...bo, search: { maxIterations: 60 } }) : decide(view, legal, bo);
        if (act) break;
      }
      if (act) break;
    }
    if (!act) throw new Error('stall');
    const who = pol[act.player];
    if (s.phase.k === 'setup' && act.t === 'placeSettlement') {
      const g = getGraph(s.init.layout);
      for (const h of g.vertexHexes[(act as { v: string }).v]) {
        const hex = s.board.hexes.find((x) => x.id === h);
        if (hex?.token) add(who, 'setupPips', 6 - Math.abs(7 - hex.token));
      }
    }
    if (s.phase.k !== 'setup') {
      if (act.t === 'placeSettlement' || act.t === 'placeRoad') add(who, act.t === 'placeRoad' ? 'road' : 'settlement');
      if (act.t === 'buildCity') { add(who, 'city'); firstCity[act.player] ??= s.turn.n; }
      if (['buyCard', 'playCard', 'bankTrade', 'offerTrade'].includes(act.t)) add(who, act.t);
      if (act.t === 'confirmTrade') add(who, 'tradeDone');
      if (act.t === 'discard') add(who, 'discarded', Object.values((act as { bag: Record<string, number> }).bag).reduce((a, b) => a + b, 0));
      if (act.t === 'endTurn') {
        const h = Object.values(s.players.find((p) => p.id === act!.player)!.hand).reduce((a, b) => a + b, 0);
        if (h > 7) add(who, 'endOver');
      }
      if (act.t === 'steal') add(pol[(act as { target: string }).target], 'robbedBy');
    }
    s = applyAction(s, act).state;
  }
  for (const p of s.players) {
    const w = pol[p.id];
    add(w, 'games');
    if (s.winner === p.id) add(w, 'wins');
    add(w, 'vp', victoryPoints(s, p.id));
    add(w, 'firstCity', firstCity[p.id] ?? s.turn.n);
    if (s.awards.longestRoute === p.id) add(w, 'longest');
    if (s.awards.largestForce === p.id) add(w, 'army');
  }
}
console.log(['policy', ...keys.slice(1)].map((x) => x.padStart(9)).join(''));
for (const [p, v] of Object.entries(st)) {
  console.log([p.padStart(9), ...keys.slice(1).map((k) => ((v[k] ?? 0) / v.games).toFixed(2).padStart(9))].join(''));
}
