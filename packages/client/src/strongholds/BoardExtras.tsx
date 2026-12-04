// Strongholds pieces drawn on top of the 2D board (inside the board's own coordinate system):
// wardens, ramparts, capitals, the caravan and toppled cities. 3D models when the 3D pieces show
// (board/pieces3d: each piece registers its model with use3D and its 2D drawing turns invisible;
// rank badges and markers stay 2D on top), else painted Tripo sprites when loaded
// (art2d/piece/*.webp, player-tinted like the base pieces), simple vector shapes otherwise.
import type { Pieces, StrongholdsView, VertexId } from '@hexgame/engine';
import { SIZE, hexCenter, vertexPos } from '../board/geom';
import { Sprite, useSprite } from '../board/Piece';
import { Ground, use3D } from '../board/pieces3d/registry';
import { useUpright } from '../board/orient';
import { useI18n } from '../i18n';
import { useName } from '../shell/names';
import { playerColor } from '../ui/colors';
import { trackName } from './labels';

const INK = 'var(--ink)';
const PARCHMENT = 'var(--parchment)';
const SHADOW = { filter: 'drop-shadow(0 1.5px 1.2px rgba(27, 21, 18, 0.5))' };

/** Small parchment badge with the warden's rank number. */
function RankBadge({ x, y, level, size = 0.11 }: { x: number; y: number; level: number; size?: number }) {
  const r = SIZE * size;
  const upright = useUpright();
  return (
    <g className="sh-rank" transform={`translate(${x} ${y})`}>
      <g transform={upright(0, 0)}>
        <circle r={r} fill={PARCHMENT} stroke={INK} strokeWidth={1.4} />
        <text textAnchor="middle" dominantBaseline="central" fontSize={r * 1.45} fontWeight={700} fill={INK}>
          {level}
        </text>
      </g>
    </g>
  );
}

/** Painted helm per rank (plume and base in the owner's colour); fallback: a heater shield whose fill
 *  shows the owner, bars show the rank, a faded look means inactive. */
function Warden({ v, owner, level, active }: { v: string; owner: string; level: number; active: boolean }) {
  const { t } = useI18n();
  const name = useName();
  const p = vertexPos(v);
  const s = SIZE * 0.24;
  const color = playerColor(owner);
  const shield = `M ${-s} ${-s} H ${s} V ${s * 0.15} Q ${s} ${s * 0.95} 0 ${s * 1.3} Q ${-s} ${s * 0.95} ${-s} ${s * 0.15} Z`;
  const label = `${t('sh_warden')} ${t('sh_rank', { n: level })} · ${name(owner)} · ${t(active ? 'sh_active' : 'sh_inactive')}`;
  const rank = Math.min(Math.max(level, 1), 3);
  const body = useSprite(`warden-${rank}`);
  const tint = useSprite(`warden-${rank}-tint`);
  // 3D: one helm model, rank 2 / 3 add a gold band / crown (parts only_r2 / only_r3).
  const in3d = use3D({ model: 'warden', x: p.x, y: p.y, owner, tag: rank > 1 ? `r${rank}` : undefined });
  if (body && tint) {
    // One painted helm per rank (plain steel, gold trim, gold crown); all three share one canvas
    // with the wooden base at the bottom, so the base sits on the intersection for every rank.
    // The plume and the base are drawn again on top in the owner's colour (tint layer).
    // Active = solid gold ring, inactive = dashed parchment ring. The owner colour is never faded:
    // at board size a faded plume/base turned pastel and the owner could no longer be told apart.
    const h = SIZE * 0.95;
    const w = (h * 216) / 332;
    const top = -h * 0.88;
    return (
      <g className={`sh-warden${active ? ' active' : ' inactive'}`} data-owner={owner} data-level={level}>
        <Ground>
          <ellipse
            className="sh-warden-ring"
            data-owner={owner}
            cx={p.x}
            cy={p.y + h * 0.04}
            rx={w * 0.5}
            ry={w * 0.2}
            fill={active ? 'rgba(201, 162, 39, 0.35)' : 'rgba(243, 233, 210, 0.75)'}
            stroke={active ? 'var(--gold)' : INK}
            strokeWidth={active ? 3 : 1.4}
            strokeDasharray={active ? undefined : '3 2'}
          />
        </Ground>
        <g transform={`translate(${p.x} ${p.y})`}>
          <g transform="scale(-1 1)" className={in3d ? 'in-3d' : undefined}>
            <g style={SHADOW}>
              <Sprite name={`warden-${rank}`} x={-w / 2} y={top} width={w} height={h} />
            </g>
            <Sprite name={`warden-${rank}-tint`} x={-w / 2} y={top} width={w} height={h} owner={owner} />
          </g>
          <RankBadge x={w * 0.42} y={h * 0.02} level={level} size={0.085} />
        </g>
        <title>{label}</title>
      </g>
    );
  }
  return (
    <g className={`sh-warden${active ? ' active' : ' inactive'}`} transform={`translate(${p.x} ${p.y})`} data-owner={owner} data-level={level}>
      {active && <circle r={s * 1.55} cy={s * 0.1} fill="none" stroke="var(--gold)" strokeWidth={3} />}
      <g className={in3d ? 'in-3d' : undefined}>
        <path d={shield} fill={active ? color : PARCHMENT} stroke={INK} strokeWidth={2} />
        {!active && <path d={shield} fill={color} opacity={0.35} stroke="none" />}
        {Array.from({ length: level }, (_, i) => (
          <line
            key={i}
            x1={-s * 0.55}
            x2={s * 0.55}
            y1={-s * 0.55 + i * s * 0.42}
            y2={-s * 0.55 + i * s * 0.42}
            stroke={INK}
            strokeWidth={3}
            strokeLinecap="round"
          />
        ))}
      </g>
      <title>{label}</title>
    </g>
  );
}

/** Crenellated wall in front of a city. */
function Rampart({ v, capital }: { v: string; capital: boolean }) {
  const { t } = useI18n();
  const p = vertexPos(v);
  const w = SIZE * 0.92;
  const h = SIZE * 0.16;
  const y = SIZE * 0.3;
  const merlon = w / 7;
  // 3D: the wall stands just in front of the city model at the same corner; in front of the
  // capital's gate when the city carries one (its front pillar reaches 0.36 out, capital.forma).
  const in3d = use3D({ model: 'rampart', x: p.x, y: p.y, at: [0, capital ? -0.41 : -0.23, 0] });
  if (useSprite('rampart')) {
    return (
      <g className={in3d ? 'sh-rampart in-3d' : 'sh-rampart'} transform={`translate(${p.x} ${p.y})`} style={SHADOW}>
        <Sprite name="rampart" x={-w * 0.6} y={y - h * 2.3} width={w * 1.2} height={h * 3.7} align="xMidYMax" />
        <title>{t('sh_rampart')}</title>
      </g>
    );
  }
  return (
    <g className={in3d ? 'sh-rampart in-3d' : 'sh-rampart'} transform={`translate(${p.x} ${p.y})`}>
      <rect x={-w / 2} y={y} width={w} height={h} fill="#8A8D91" stroke={INK} strokeWidth={2} />
      {[0, 2, 4, 6].map((i) => (
        <rect key={i} x={-w / 2 + i * merlon} y={y - h * 0.6} width={merlon} height={h * 0.6} fill="#8A8D91" stroke={INK} strokeWidth={2} />
      ))}
      <title>{t('sh_rampart')}</title>
    </g>
  );
}

function star(r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const ang = (-90 + i * 36) * (Math.PI / 180);
    pts.push(`${(rad * Math.cos(ang)).toFixed(1)},${(rad * Math.sin(ang)).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** Gold star above the city that carries a track's capital. */
function Capital({ v, track, owner }: { v: string; track: string; owner: string }) {
  const { t } = useI18n();
  const p = vertexPos(v);
  const painted = useSprite('capital');
  // 3D: the PO's metropolis, a gate in the track's colour standing across the city's low wing (the
  // wing runs through the opening, a pillar with a pyramid roof in front of it and one behind),
  // modelled in the city's own frame (capital.forma), so it stands at the city's spot. Capitals are
  // never pillaged: the city is always there.
  const in3d = use3D({ model: 'capital', x: p.x, y: p.y, owner, tag: track, shadow: false });
  return (
    <g className={in3d ? 'sh-capital in-3d' : 'sh-capital'} transform={`translate(${p.x} ${p.y - SIZE * 0.62})`} data-track={track}>
      {painted ? (
        <g style={SHADOW}>
          <Sprite name="capital" x={-SIZE * 0.3} y={-SIZE * 0.42} width={SIZE * 0.6} height={SIZE * 0.6} />
        </g>
      ) : (
      <polygon points={star(SIZE * 0.22)} fill="var(--gold)" stroke={INK} strokeWidth={2} />
      )}
      <title>{`${t('sh_capital')}: ${trackName(t, track)}`}</title>
    </g>
  );
}

function Toppled({ v }: { v: string }) {
  const { t } = useI18n();
  const p = vertexPos(v);
  // 3D: the rubble's ground point is where the painted blocks stand (the "!" marker stays 2D).
  const in3d = use3D({ model: 'toppled', x: p.x + SIZE * 0.29, y: p.y - SIZE * 0.14 });
  const upright = useUpright();
  return (
    <g className="sh-toppled" transform={`translate(${p.x + SIZE * 0.34} ${p.y - SIZE * 0.3})`}>
      {useSprite('toppled') && (
        <g style={SHADOW} className={in3d ? 'in-3d' : undefined}>
          <Sprite name="toppled" x={-SIZE * 0.3} y={-SIZE * 0.22} width={SIZE * 0.5} height={SIZE * 0.5} />
        </g>
      )}
      <g transform={upright(0, 0)}>
        <circle r={SIZE * 0.14} fill="var(--danger)" stroke={INK} strokeWidth={2} />
        <text textAnchor="middle" y={SIZE * 0.07} fontSize={SIZE * 0.2} fontWeight={700} fill={PARCHMENT}>
          !
        </text>
      </g>
      <title>{t('sh_toppled')}</title>
    </g>
  );
}

/** A covered cart in the owner's colour, in the lower-left of its hex. */
function Caravan({ hex, owner }: { hex: string; owner: string }) {
  const { t } = useI18n();
  const name = useName();
  const c = hexCenter(hex);
  const w = SIZE * 0.4;
  const h = SIZE * 0.2;
  const in3d = use3D({ model: 'caravan', x: c.x - SIZE * 0.42, y: c.y + SIZE * 0.47, owner });
  if (useSprite('caravan')) {
    const ps = SIZE * 0.62;
    return (
      <g className={in3d ? 'sh-caravan in-3d' : 'sh-caravan'} transform={`translate(${c.x - SIZE * 0.42} ${c.y + SIZE * 0.36})`} data-owner={owner} style={SHADOW}>
        <Sprite name="caravan" x={-ps / 2} y={-ps / 2} width={ps} height={ps} owner={owner} />
        <title>{`${t('sh_caravan')} · ${name(owner)}`}</title>
      </g>
    );
  }
  return (
    <g className={in3d ? 'sh-caravan in-3d' : 'sh-caravan'} transform={`translate(${c.x - SIZE * 0.42} ${c.y + SIZE * 0.42})`} data-owner={owner}>
      <path d={`M ${-w / 2} 0 Q 0 ${-h * 2.2} ${w / 2} 0 Z`} fill={PARCHMENT} stroke={INK} strokeWidth={2} />
      <rect x={-w / 2} y={0} width={w} height={h} fill={playerColor(owner)} stroke={INK} strokeWidth={2} />
      <circle cx={-w * 0.28} cy={h} r={h * 0.42} fill={PARCHMENT} stroke={INK} strokeWidth={2} />
      <circle cx={w * 0.28} cy={h} r={h * 0.42} fill={PARCHMENT} stroke={INK} strokeWidth={2} />
      <title>{`${t('sh_caravan')} · ${name(owner)}`}</title>
    </g>
  );
}

export function BoardExtras({ pieces, sh }: { pieces: Pieces; sh: StrongholdsView }) {
  return (
    <g className="sh-extras">
      {sh.ramparts.map((v) => (
        <Rampart key={`r${v}`} v={v} capital={Object.values(sh.capitals).some((c) => c?.v === v)} />
      ))}
      {Object.entries(sh.capitals).map(([track, cap]) =>
        cap ? (
          <Capital key={track} v={cap.v} track={track} owner={cap.owner} />
        ) : null,
      )}
      {sh.toppled.map((v) => (
        <Toppled key={`t${v}`} v={v} />
      ))}
      {sh.caravan && <Caravan hex={sh.caravan.hex} owner={sh.caravan.owner} />}
      {Object.entries(pieces.occupants ?? {}).map(([v, o]) => (
        <Warden key={`w${v}`} v={v} owner={o.owner} level={o.level} active={o.active} />
      ))}
    </g>
  );
}
