// Generates the replay fixture for the Strongholds bazaar e2e test: a deterministic 4-player expansion
// game played by a weighted legal-move bot until the current player may play a bazaar card in the
// main phase (they hold a resource and another player holds a commodity). Bazaar cards are never
// played on the way, so the first one drawn is kept.
// Usage (from packages/e2e): npx tsx tools/gen-bazaar-log.mts > fixtures/strongholds-bazaar.json
import {
  applyAction, createGame, getLegalActions, randInt, seedRng,
  type Action, type GameState, type ShState,
} from '../../engine/src/index.ts';

const WEIGHTS: Record<string, number> = {
  buildCity: 40, placeSettlement: 40, placeRoad: 6, bankTrade: 3, offerTrade: 0, respondTrade: 0,
  endTurn: 4, 'sh:improve': 80, 'sh:recruit': 20, 'sh:activate': 10, 'sh:promote': 5, 'sh:rampart': 10,
  'sh:play': 1, 'sh:moveWarden': 0.2, 'sh:displace': 1, 'sh:chase': 1, 'sh:discardCard': 0.1,
};

const playable = (s: GameState): boolean =>
  s.phase.k === 'main' && (s.ext.strongholds as ShState).pending.length === 0 &&
  getLegalActions(s, s.turn.current).some((a) => a.t === 'sh:play' && (a as { card?: string }).card === 'bazaar');

let s = createGame({ seed: 'e2e-bazaar', playerCount: 4, rulesets: ['base', 'strongholds'] });
const policy = seedRng('e2e-bazaar-policy');
for (let i = 0; i < 40000 && !s.winner && !playable(s); i++) {
  const opts: Action[] = s.players
    .flatMap((p) => getLegalActions(s, p.id))
    .filter((a) => !(a.t === 'sh:play' && (a as { card?: string }).card === 'bazaar'))
    .filter((a) => !(a.t === 'sh:discardCard' && (a as { card?: string }).card === 'bazaar'));
  let total = 0;
  const w = opts.map((a) => (total += WEIGHTS[a.t] ?? 1));
  const pick = (randInt(policy, 1_000_000) / 1_000_000) * total;
  s = applyAction(s, opts[w.findIndex((v) => v > pick)] ?? opts[opts.length - 1]).state;
}
if (!playable(s)) throw new Error('no suitable position found');
process.stderr.write(`turn ${s.turn.n}, player ${s.turn.current}, actions ${s.log.length}\n`);
process.stdout.write(JSON.stringify({ init: s.init, actions: s.log.map((l) => l.action) }));
