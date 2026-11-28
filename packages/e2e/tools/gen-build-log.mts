// Generates fixtures/build-reasons.json for build-buttons.spec.ts: a deterministic 2-player base
// game (p1 first) played with chosen dice, never a 7, and nothing built after setup. p1 turns
// surplus cards into clay/timber at the bank, and the log stops at p1's main phase once p1 can
// build a road but not a city (p1 has two settlements, but too few cards for a city).
// All moves come from getLegalActions (the engine is the authority).
// Run: node ../../node_modules/tsx/dist/cli.mjs tools/gen-build-log.mts > fixtures/build-reasons.json
import { applyAction, createGame, getLegalActions, type Action, type GameState } from '../../engine/src/index.ts';

const DICE: [number, number][] = [
  [3, 3], [4, 4], [2, 3], [5, 4], [6, 4], [1, 3], [2, 1], [5, 6], [6, 6], [1, 1], [2, 2], [5, 5],
];

const hand = (state: GameState, id: string) => state.players.find((p) => p.id === id)!.hand as Record<string, number>;

function pick(state: GameState, step: number): Action | null {
  const order = [state.turn.current, ...state.players.map((p) => p.id)];
  for (const actor of order) {
    const legal = getLegalActions(state, actor);
    if (legal.length === 0) continue;
    const by = (t: string) => legal.find((a) => a.t === t);
    if (state.phase.k === 'setup') return by('placeSettlement') ?? by('placeRoad') ?? legal[0];
    const roll = by('roll');
    if (roll) return { ...roll, dice: DICE[step % DICE.length] } as Action;
    if (state.phase.k === 'main' && actor === 'p1') {
      // One clay and one timber for a road, from any 2:1 / 3:1 / 4:1 bank trade.
      const h = hand(state, 'p1');
      for (const want of ['clay', 'timber']) {
        if ((h[want] ?? 0) >= 1) continue;
        const trade = legal.find((a) => {
          if (a.t !== 'bankTrade') return false;
          const give = Object.keys(a.give as Record<string, number>);
          return (a.get as Record<string, number>)[want] === 1 && !give.includes('clay') && !give.includes('timber');
        });
        if (trade) return trade;
      }
    }
    return by('endTurn') ?? by('discard') ?? by('moveBlocker') ?? by('steal') ?? legal[0];
  }
  return null;
}

let state = createGame({ seed: 'tab-1', playerCount: 2, firstPlayer: 'p1' });
const actions: Action[] = [];
for (let step = 0; step < 5000; step += 1) {
  if (state.phase.k === 'main' && state.turn.current === 'p1') {
    const legal = getLegalActions(state, 'p1');
    if (legal.some((a) => a.t === 'placeRoad') && !legal.some((a) => a.t === 'buildCity')) {
      const h = hand(state, 'p1');
      if ((h.clay ?? 0) >= 1 && (h.timber ?? 0) >= 1) break;
    }
  }
  const a = pick(state, step);
  if (!a) break;
  state = applyAction(state, a).state;
  actions.push(a);
}
process.stderr.write(`actions=${actions.length} phase=${state.phase.k} current=${state.turn.current} hand=${JSON.stringify(hand(state, 'p1'))}\n`);
process.stdout.write(JSON.stringify({ init: state.init, actions }, null, 1));
