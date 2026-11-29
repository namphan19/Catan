// The card shown when a hex is inspected on the board (hover its number token, long press, or
// right click): the tile, how likely its number is, and which buildings stand on every tile with
// that number. Board facts only (who has a building where); what a roll pays is the engine's call.
import { baseConfig, type Graph, type PlayerView, type VertexId } from '@hexgame/engine';
import { pipsOf } from '../board/interact';
import { useI18n } from '../i18n';
import { useName } from '../shell/names';
import { PieceIcon } from '../ui/Icon';
import { ResourceIcon } from '../ui/ResourceIcon';
import { playerColor } from '../ui/colors';

export function HexInspect({ hex, view, graph }: { hex: string; view: PlayerView; graph: Graph }) {
  const { t } = useI18n();
  const name = useName();
  const h = view.board.hexes.find((x) => x.id === hex);
  if (!h) return null;
  const res = (terrain: string) => (baseConfig.terrainResource as Record<string, string | undefined>)[terrain];
  const pips = pipsOf(h.token);
  const tiles = h.token ? view.board.hexes.filter((x) => x.token === h.token) : [h];
  // Put the inspected tile first.
  tiles.sort((a, b) => (a.id === hex ? -1 : b.id === hex ? 1 : 0));
  return (
    <div className="hx-card">
      <div className="hx-head">
        {res(h.terrain) && <ResourceIcon res={res(h.terrain)!} size={22} />}
        <b>
          {t(`terrain_${h.terrain}`)}
          {h.token ? ` · ${h.token}` : ''}
        </b>
        {pips > 0 && (
          <span className="hx-pips" title={t('board_inspectPips', { n: pips })}>
            {'●'.repeat(pips)}
          </span>
        )}
      </div>
      {h.token ? (
        <>
          <p className="hx-sub">{t('board_inspectRoll', { n: h.token, p: Math.round((pips / 36) * 100) })}</p>
          <ul className="hx-list">
            {tiles.map((x) => {
              const owners = new Map<string, { s: number; c: number }>();
              for (const v of graph.hexVertices[x.id] ?? []) {
                const b = view.pieces.buildings[v as VertexId];
                if (!b) continue;
                const o = owners.get(b.owner) ?? { s: 0, c: 0 };
                if (b.kind === 'city') o.c += 1;
                else if (b.kind === 'settlement') o.s += 1;
                owners.set(b.owner, o);
              }
              const r = res(x.terrain);
              return (
                <li key={x.id} className={x.id === hex ? 'main' : undefined}>
                  <span className="hx-tile">
                    {r && <ResourceIcon res={r} size={16} />}
                    {t(`terrain_${x.terrain}`)}
                    {view.board.blocker === x.id && <em className="hx-blocked">{t('board_blocked')}</em>}
                  </span>
                  <span className="hx-owners">
                    {owners.size === 0 ? (
                      <span className="hx-none">{t('board_inspectNone')}</span>
                    ) : (
                      [...owners.entries()].map(([p, o]) => (
                        <span key={p} className="hx-owner" title={name(p)}>
                          <i className="hx-swatch" style={{ background: playerColor(p) }} />
                          {name(p)}
                          {o.s > 0 && (
                            <span className="hx-count">
                              <PieceIcon kind="settlement" color={playerColor(p)} size={13} />
                              {o.s > 1 ? `×${o.s}` : ''}
                            </span>
                          )}
                          {o.c > 0 && (
                            <span className="hx-count">
                              <PieceIcon kind="city" color={playerColor(p)} size={14} />
                              {o.c > 1 ? `×${o.c}` : ''}
                            </span>
                          )}
                        </span>
                      ))
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="hx-sub">{t('board_inspectNoToken')}</p>
      )}
    </div>
  );
}
