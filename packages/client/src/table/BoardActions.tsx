// Playing straight on the board (PO 2026-11-29): tap one of your pieces, or a spot where you can
// build, and what you can do there opens around it — the warden's action ring, made general:
// - your settlement: upgrade to a city; your city: a rampart (Strongholds);
// - an empty corner: a settlement, recruit a warden; an empty edge: a road, a cog;
// - your cog: move it; your warden: activate, promote, move, displace, chase.
// Movable pieces (cogs, wardens) can also be dragged to where they go (not on phones, where a
// drag pans the board). After a 7, the players you can rob show as badges on the board.
// Everything comes from getLegalActions; the staged chooser (startChoice) settles the rest.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SH, TL, baseConfig } from '@hexgame/engine';
import type { Action, Board as EngineBoard, EdgeId, Graph, Pieces, VertexId } from '@hexgame/engine';
import { SIZE, edgeGeom, vertexPos } from '../board/geom';
import { Sprite } from '../board/Piece';
import { useBoardApi } from '../board/Board';
import { isPhoneLayout, spotPos } from '../board/interact';
import { art2dUrl } from '../board/assets';
import { WARDEN_ART } from '../strongholds/StrongholdsPanel';
import { RESOURCE_ORDER, useI18n } from '../i18n';
import { useName } from '../shell/names';
import { GameIcon, type GameIconName } from '../ui/GameIcon';
import { PieceIcon } from '../ui/Icon';
import { ResourceIcon } from '../ui/ResourceIcon';
import { playerColor, playerInk } from '../ui/colors';

type OnStart = (cands: Action[], title: string) => void;

export interface SpotItem {
  kind: string;
  cands: Action[];
}

export interface SpotEntry {
  id: string;
  /** One of the viewer's own pieces stands here (else: an empty spot to build on). */
  piece: boolean;
  /** The piece is a warden (keeps the warden's test hooks: .sh-warden-hit, data-sh-warden). */
  warden: boolean;
  items: SpotItem[];
}

/** An open spot menu: the spot and its centre in board-area pixels. */
export interface SpotPick {
  id: string;
  x: number;
  y: number;
}

const WARDEN_KINDS = ['activate', 'promote', 'moveWarden', 'displace', 'chase'];
const KIND_ORDER = ['buildCity', 'sh:rampart', 'placeSettlement', 'sh:recruit', 'placeRoad', 'tl:buildShip', 'tl:moveShip', ...WARDEN_KINDS];
/** Kinds whose actions carry a `to`: the piece can be dragged there. */
const MOVE_KINDS = new Set(['moveWarden', 'displace', 'tl:moveShip']);

/** The viewer's board actions grouped by the spot they start from. */
export function spotActions(legal: Action[], pieces: Pieces, viewer: string | null): Map<string, SpotEntry> {
  const out = new Map<string, SpotEntry>();
  const add = (id: string | undefined, kind: string, a: Action) => {
    if (!id) return;
    let e = out.get(id);
    if (!e) {
      e = { id, piece: false, warden: false, items: [] };
      out.set(id, e);
    }
    let item = e.items.find((i) => i.kind === kind);
    if (!item) {
      item = { kind, cands: [] };
      e.items.push(item);
    }
    item.cands.push(a);
  };
  for (const a of legal) {
    const x = a as unknown as { v?: string; e?: string; from?: string };
    switch (a.t) {
      case 'buildCity':
      case 'sh:rampart':
      case 'placeSettlement':
      case 'sh:recruit':
        add(x.v, a.t, a);
        break;
      case 'placeRoad':
      case 'tl:buildShip':
        add(x.e, a.t, a);
        break;
      case 'tl:moveShip':
        add(x.from, a.t, a);
        break;
      default:
        if (a.t.startsWith('sh:') && WARDEN_KINDS.includes(a.t.slice(3))) add(x.from ?? x.v, a.t.slice(3), a);
    }
  }
  for (const e of out.values()) {
    e.items.sort((p, q) => KIND_ORDER.indexOf(p.kind) - KIND_ORDER.indexOf(q.kind));
    e.warden = !!viewer && pieces.occupants?.[e.id as VertexId]?.owner === viewer;
    e.piece =
      e.warden ||
      (!!viewer && (pieces.buildings[e.id as VertexId]?.owner === viewer || pieces.ships?.[e.id as EdgeId] === viewer));
  }
  return out;
}

const spotOf = (a: Action): string | undefined => {
  const x = a as unknown as { v?: string; e?: string };
  return x.v ?? x.e;
};

/** The spot ids a build type can be placed on (for dragging it out of its build button). */
export function buildTargets(cands: Action[]): string[] {
  return [...new Set(cands.map(spotOf).filter((s): s is string => !!s))];
}
export function buildCandsAt(cands: Action[], id: string): Action[] {
  return cands.filter((a) => spotOf(a) === id);
}

const GLYPH: Record<string, GameIconName> = {
  promote: 'promote',
  activate: 'bolt',
  moveWarden: 'move',
  displace: 'push',
  chase: 'target',
  'tl:moveShip': 'move',
};

/** Label, icon, cost and explanation of one spot action. */
function useLook() {
  const { t } = useI18n();
  return (kind: string, color: string): { icon: ReactNode; label: string; title?: string; cost?: Record<string, number> } => {
    const c = baseConfig.costs as Record<string, Record<string, number>>;
    switch (kind) {
      case 'buildCity':
        return { icon: <PieceIcon kind="city" color={color} size={26} />, label: t('act_buildCity'), cost: c.city };
      case 'placeSettlement':
        return { icon: <PieceIcon kind="settlement" color={color} size={24} />, label: t('act_buildSettlement'), cost: c.settlement };
      case 'placeRoad':
        return { icon: <PieceIcon kind="road" color={color} size={18} />, label: t('act_buildRoad'), cost: c.road };
      case 'tl:buildShip':
        return { icon: <PieceIcon kind="ship" color={color} size={24} />, label: t('cost_ship'), cost: TL.costs.ship as Record<string, number> };
      case 'sh:rampart':
        return {
          icon: <PieceIcon kind="rampart" color={color} size={26} />,
          label: t('shact_rampart'),
          title: t('shcost_rampart'),
          cost: SH.costs.rampart as Record<string, number>,
        };
      case 'sh:recruit':
        return {
          icon: <img src={art2dUrl('ui', 'recruit-warden')} alt="" width={34} height={34} draggable={false} />,
          label: t('shact_recruit'),
          title: t('shcost_recruit'),
          cost: SH.costs.warden as Record<string, number>,
        };
      case 'tl:moveShip':
        return { icon: <GameIcon name="move" size={22} />, label: t('tl_moveShip') };
      default:
        return {
          icon: WARDEN_ART[kind] ? (
            <img src={art2dUrl('ui', WARDEN_ART[kind])} alt="" width={34} height={34} draggable={false} />
          ) : (
            GLYPH[kind] && <GameIcon name={GLYPH[kind]} size={22} />
          ),
          label: t(`shact_${kind}`),
          title: t(`shcost_${kind}`),
        };
    }
  };
}

/** A piece under the pointer while it is dragged (board units, centred on 0,0). */
export function dragGhost(kind: string, owner: string): ReactNode {
  const color = playerColor(owner);
  const disc = <circle r={SIZE * 0.2} fill={color} stroke="var(--gold)" strokeWidth={3} opacity={0.75} />;
  const sprite = (name: string, k: number, dy = 0.6) => (
    <>
      {disc}
      <Sprite name={name} x={(-SIZE * k) / 2} y={-SIZE * k * dy} width={SIZE * k} height={SIZE * k} owner={owner} />
    </>
  );
  switch (kind) {
    case 'placeSettlement':
      return sprite('settlement', 0.52);
    case 'buildCity':
      return sprite('city', 0.7, 0.62);
    case 'sh:recruit':
    case 'moveWarden':
    case 'displace': {
      // painted helm (rank 1 look; see Warden in strongholds/BoardExtras): own colours + owner-tinted plume/base
      const h = SIZE * 0.95;
      const w = (h * 216) / 332;
      return (
        <>
          {disc}
          <Sprite name="warden-1" x={-w / 2} y={-h * 0.88} width={w} height={h} />
          <Sprite name="warden-1-tint" x={-w / 2} y={-h * 0.88} width={w} height={h} owner={owner} />
        </>
      );
    }
    case 'sh:rampart':
      return sprite('rampart', 0.8, 0.5);
    case 'tl:buildShip':
    case 'tl:moveShip':
      return sprite('cog-top', 0.6, 0.5);
    case 'placeRoad': {
      const w = SIZE * 0.8;
      const h = SIZE * 0.17;
      return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={h * 0.3} fill={color} stroke="var(--ink)" strokeWidth={1.3} transform="rotate(-30)" />;
    }
    default:
      return disc;
  }
}

/**
 * SVG drawn above the board's click targets: a ring on each of the viewer's pieces that can act
 * and (with hints on) a mark on each empty spot they can build on. A click opens the spot's menu.
 */
export function SpotLayer({
  entries,
  graph,
  open,
  setOpen,
  hints,
  owner,
  onStart,
}: {
  entries: Map<string, SpotEntry>;
  graph: Graph;
  open: SpotPick | null;
  setOpen: (p: SpotPick | null) => void;
  hints: boolean;
  owner: string;
  onStart: OnStart;
}) {
  const { t } = useI18n();
  const look = useLook();
  const api = useBoardApi();
  const pick = (id: string, el: Element) => {
    if (open?.id === id) return setOpen(null);
    const p = spotPick(id, el);
    if (p) setOpen(p);
  };
  // Movable pieces: press and drag to where they go (a plain press stays a click).
  const dragFrom = (entry: SpotEntry, e: React.PointerEvent) => {
    if (!api || isPhoneLayout()) return;
    const items = entry.items.filter((i) => MOVE_KINDS.has(i.kind));
    const moves = items.flatMap((i) => i.cands);
    const to = (a: Action) => (a as unknown as { to?: string }).to;
    const targets = [...new Set(moves.map(to).filter((s): s is string => !!s))];
    if (targets.length === 0) return;
    e.stopPropagation(); // the press belongs to the piece, not to a board pan
    api.startDrag(e.nativeEvent, {
      targets,
      ghost: dragGhost(items[0].kind, owner),
      onStart: () => setOpen(null),
      onDrop: (id) => {
        const cands = moves.filter((a) => to(a) === id);
        const kind = items.find((i) => i.cands.includes(cands[0]))?.kind ?? items[0].kind;
        onStart(cands, look(kind, playerColor(owner)).label);
      },
    });
  };
  const list = [...entries.values()].filter((e) => e.piece || hints);
  return (
    <g className={`ba-layer${hints ? ' hints' : ''}`}>
      {list.map((entry) => {
        const p = spotPos(graph, entry.id);
        const isOpen = open?.id === entry.id;
        const common = {
          role: 'button',
          tabIndex: 0,
          'data-spot': entry.id,
          'aria-label': `${t('board_spotMenu')}: ${entry.items.map((i) => look(i.kind, '').label).join(', ')}`,
          'aria-expanded': isOpen,
          onClick: (e: React.MouseEvent<SVGElement>) => {
            e.stopPropagation();
            pick(entry.id, e.currentTarget);
          },
          onKeyDown: (e: React.KeyboardEvent<SVGElement>) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              pick(entry.id, e.currentTarget);
            }
          },
          onContextMenu: (e: React.MouseEvent<SVGElement>) => {
            e.preventDefault();
            e.stopPropagation();
            pick(entry.id, e.currentTarget);
          },
        };
        if (entry.piece) {
          const r = entry.id.startsWith('e:') ? SIZE * 0.36 : SIZE * 0.42;
          return (
            <circle
              key={entry.id}
              {...common}
              className={`ba-hit ba-piece${entry.warden ? ' sh-warden-hit' : ''}${isOpen ? ' open' : ''}`}
              data-v={entry.warden ? entry.id : undefined}
              cx={p.x}
              cy={p.y}
              r={r}
              onPointerDown={(e) => dragFrom(entry, e)}
            />
          );
        }
        if (entry.id.startsWith('v:')) {
          return (
            <g key={entry.id} className={isOpen ? 'ba-empty open' : 'ba-empty'}>
              <circle cx={p.x} cy={p.y} r={SIZE * 0.13} className="ba-dot" />
              <circle {...common} className="ba-hit ba-spot" cx={p.x} cy={p.y} r={SIZE * 0.3} />
            </g>
          );
        }
        const g = edgeGeom(graph, entry.id as EdgeId);
        const lerp = (k: number) => ({ x: g.a.x + (g.b.x - g.a.x) * k, y: g.a.y + (g.b.y - g.a.y) * k });
        const a = lerp(0.3);
        const b = lerp(0.7);
        return (
          <g key={entry.id} className={isOpen ? 'ba-empty open' : 'ba-empty'}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ba-dash-halo" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ba-dash" />
            <polygon {...common} className="ba-hit ba-spot" points={edgeQuad(g.a, g.b, 10)} />
          </g>
        );
      })}
    </g>
  );
}

function edgeQuad(a: { x: number; y: number }, b: { x: number; y: number }, half: number): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const px = (-dy / len) * half;
  const py = (dx / len) * half;
  return [
    [a.x + px, a.y + py],
    [b.x + px, b.y + py],
    [b.x - px, b.y - py],
    [a.x - px, a.y - py],
  ]
    .map(([x, y]) => `${x},${y}`)
    .join(' ');
}

/** Where a spot's menu opens: the centre of its element, in board-area pixels. */
export function spotPick(id: string, el: Element | null): SpotPick | null {
  const area = el?.closest('.board-area');
  if (!el || !area) return null;
  const a = area.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  return { id, x: (b.left + b.right) / 2 - a.left, y: (b.top + b.bottom) / 2 - a.top };
}

/** Cost as small goods icons in resource order. */
function CostIcons({ cost }: { cost: Record<string, number> }) {
  const order = [...RESOURCE_ORDER, ...Object.keys(cost).filter((r) => !(RESOURCE_ORDER as readonly string[]).includes(r))];
  const units = order.flatMap((r) => Array.from({ length: cost[r] ?? 0 }, () => r));
  return (
    <span className="ba-cost">
      {units.map((r, i) => (
        <ResourceIcon key={i} res={r} size={15} />
      ))}
    </span>
  );
}

/**
 * The open spot's actions, fanned around the spot like the warden's ring (PO: keep that look on
 * every screen). Shifted, when needed, so every button and label stays inside the board area.
 */
export function SpotMenu({
  entry,
  open,
  owner,
  onClose,
  onStart,
}: {
  entry: SpotEntry;
  open: SpotPick;
  owner: string;
  onClose: () => void;
  onStart: OnStart;
}) {
  const { t } = useI18n();
  const look = useLook();
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    // The ring is placed in screen pixels: a press elsewhere or a zoom closes it.
    const away = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.('.ba-menu, .ba-hit')) onClose();
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', away);
    window.addEventListener('wheel', onClose, { passive: true });
    return () => {
      window.removeEventListener('keydown', esc);
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('wheel', onClose);
    };
  }, [onClose]);
  // Keep every button and label inside the board area (a spot near the edge used to cut the ring).
  useLayoutEffect(() => {
    // Measured again once the 160 ms pop-in (scale 0.9 -> 1) is over: mid-animation the ring is smaller.
    fit();
    const again = window.setTimeout(fit, 200);
    return () => window.clearTimeout(again);
    // Measure once per opened spot (the shift itself moves the children).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open.id, open.x, open.y]);
  function fit() {
    const el = ref.current;
    const area = el?.closest('.board-area');
    if (!el || !area) return;
    const a = area.getBoundingClientRect();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    el.querySelectorAll('.ba-menu-btn, .ba-menu-label').forEach((c) => {
      const r = c.getBoundingClientRect();
      x0 = Math.min(x0, r.left);
      y0 = Math.min(y0, r.top);
      x1 = Math.max(x1, r.right);
      y1 = Math.max(y1, r.bottom);
    });
    if (x0 === Infinity) return;
    const m = 8;
    const dx = x0 < a.left + m ? a.left + m - x0 : x1 > a.right - m ? a.right - m - x1 : 0;
    const dy = y0 < a.top + m ? a.top + m - y0 : y1 > a.bottom - m ? a.bottom - m - y1 : 0;
    if (dx || dy) setShift((s) => ({ x: s.x + dx, y: s.y + dy }));
  }
  const items = entry.items;
  if (items.length === 0) return null;
  const color = playerColor(owner);
  const R = 70;
  return (
    <div ref={ref} className="ba-menu" style={{ left: open.x + shift.x, top: open.y + shift.y }} role="menu" aria-label={t('board_spotMenu')}>
      {items.map((item, i) => {
        const lk = look(item.kind, color);
        // Spread over the upper half first (labels read best there).
        const ang = (-90 + (i - (items.length - 1) / 2) * 58) * (Math.PI / 180);
        const x = Math.round(R * Math.cos(ang));
        const y = Math.round(R * Math.sin(ang));
        const right = x >= -4;
        return (
          <button
            key={item.kind}
            type="button"
            role="menuitem"
            className={`ba-menu-btn${right ? '' : ' left'}`}
            style={{ transform: `translate(${x}px, ${y}px)` }}
            data-sh-warden={entry.warden ? item.kind : undefined}
            data-spot-action={item.kind}
            title={lk.title}
            onClick={() => {
              onClose();
              onStart(item.cands, lk.label);
            }}
          >
            <span className="ba-menu-glyph" aria-hidden="true">
              {lk.icon}
            </span>
            <span className="ba-menu-label">
              {lk.label}
              {lk.cost && <CostIcons cost={lk.cost} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---- Robbing: the victims as badges on the board -----------------------------------------------

/** Where each robbable player shows: next to one of their buildings on the blocker's hex. */
export function stealAnchors(
  steals: Action[],
  board: EngineBoard,
  pieces: Pieces,
  graph: Graph,
): Map<string, { x: number; y: number }> | null {
  const hex = board.blocker;
  if (!hex || steals.length === 0) return null;
  const corners = graph.hexVertices[hex] ?? [];
  const out = new Map<string, { x: number; y: number }>();
  for (const a of steals) {
    const target = String((a as { target?: string }).target);
    const v = corners.find((c) => pieces.buildings[c]?.owner === target);
    if (!v) return null; // not a robber steal we can place (e.g. after the corsair): use the dialog
    out.set(target, vertexPos(v));
  }
  return out;
}

export function StealBadges({
  steals,
  anchors,
  onAction,
}: {
  steals: Action[];
  anchors: Map<string, { x: number; y: number }>;
  onAction: (a: Action) => void;
}) {
  const { t } = useI18n();
  const name = useName();
  const r = SIZE * 0.25;
  return (
    <g className="ba-steals">
      {steals.map((a) => {
        const target = String((a as { target?: string }).target);
        const p = anchors.get(target);
        if (!p) return null;
        const label = t('tl_stealRes', { name: name(target) });
        const nm = name(target);
        const pillW = Math.max(SIZE * 0.7, nm.length * SIZE * 0.13 + SIZE * 0.2);
        return (
          <g
            key={target}
            className="ba-steal"
            role="button"
            tabIndex={0}
            aria-label={label}
            data-target={target}
            transform={`translate(${p.x} ${p.y - SIZE * 0.62})`}
            onClick={(e) => {
              e.stopPropagation();
              onAction(a);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onAction(a);
              }
            }}
          >
            <title>{label}</title>
            <circle r={r * 1.45} className="ba-steal-pulse" />
            <circle r={r} fill={playerColor(target)} className="ba-steal-disc" />
            <text textAnchor="middle" dominantBaseline="central" fontSize={r * 1.05} fontWeight={800} fill={playerInk(target)}>
              {nm.slice(0, 1).toUpperCase()}
            </text>
            <g transform={`translate(0 ${r + SIZE * 0.16})`}>
              <rect x={-pillW / 2} y={-SIZE * 0.12} width={pillW} height={SIZE * 0.24} rx={SIZE * 0.12} className="ba-steal-pill" />
              <text textAnchor="middle" dominantBaseline="central" fontSize={SIZE * 0.17} className="ba-steal-name">
                {nm}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}

/** Where a spot sits on screen right now (for opening its menu after a near tap). */
export function spotElement(id: string): Element | null {
  return document.querySelector(`.ba-layer [data-spot="${CSS.escape(id)}"]`);
}
