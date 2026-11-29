// The SVG game board: sea frame, terrain hexes with number tokens, harbors, pieces.
// Zoom (wheel / buttons) and pan (drag). Highlights and click targets come in as props and
// are derived by GameTable from getLegalActions — this file has no rules logic.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  Board as EngineBoard,
  EdgeId,
  HexId,
  LayoutId,
  Pieces,
  VertexId,
} from '@hexgame/engine';
import { SIZE, getBoardGraph, boardExtent, edgeGeom, hexCenter, hexPoints, vertexPos } from './geom';
import { HexTile, SeaTile } from './HexTile';
import { Harbor } from './Harbor';
import { Blocker, PieceTintDefs, PiecesLayer } from './Piece';
import { EMPTY_HIGHLIGHTS, HighlightsLayer, type Highlights } from './Highlights';
import { art2dUrl, useAssets } from './assets';
import { useI18n } from '../i18n';
import { GameIcon } from '../ui/GameIcon';

export interface BoardProps {
  layout: LayoutId;
  board: EngineBoard;
  pieces: Pieces;
  highlights?: Highlights;
  onVertex?: (v: VertexId) => void;
  onEdge?: (e: EdgeId) => void;
  onHex?: (h: HexId) => void;
  /** Background click (no pending action or nothing there) — used to cancel a selection. */
  onMiss?: () => void;
  /** Hexes that just produced (pulse once after a roll). Display only; 2D board. */
  producing?: ReadonlySet<string>;
  /** Extra SVG drawn over the pieces in board coordinates (expansion pieces). 2D board only. */
  overlay?: ReactNode;
  /** SVG drawn above the click targets (own controls on the board, e.g. a warden's action ring). */
  overlayTop?: ReactNode;
}

interface Tf {
  s: number;
  tx: number;
  ty: number;
}

/** How far the sea rectangle extends past the board extent (user units). */
const SEA_PAD = SIZE * 30;

const MIN_SCALE = 0.6;
const MAX_SCALE = 3;

/** A press must move this far (in client px) before it counts as a pan (BUG-QA-02). */
const PAN_THRESHOLD = 5;

export function Board({ layout, board, pieces, highlights, onVertex, onEdge, onHex, onMiss, producing, overlay, overlayTop }: BoardProps) {
  const { t } = useI18n();
  const graph = useMemo(() => getBoardGraph(layout), [layout]);
  const ext = useMemo(() => boardExtent(graph), [graph]);
  // Screen-reader / tooltip names for spots: the neighbouring tiles ("Rừng 8, Cánh đồng 3"),
  // never internal ids like "v:-1,2,N" (ids stay in data-id for tests and debugging).
  const hexName = useMemo(() => {
    const byId = new Map(board.hexes.map((h) => [h.id, h] as const));
    return (id: string) => {
      const h = byId.get(id as never);
      if (!h) return t('terrain_sea');
      return `${t(`terrain_${h.terrain}`)}${h.token ? ` ${h.token}` : ''}`;
    };
  }, [board.hexes, t]);
  const spotLabel = (ids: readonly string[] | undefined, kind: string) => {
    const names = (ids ?? []).map(hexName);
    return names.length ? `${t(kind)}: ${names.join(', ')}` : t(kind);
  };
  // Scenario maps hold sea hexes too: a harbor's land side is the non-sea hex.
  const isLand = useMemo(() => {
    const terr = new Map(board.hexes.map((h) => [h.id as string, h.terrain] as const));
    return (h: string) => {
      const x = terr.get(h);
      return x !== undefined && x !== 'sea' && x !== 'mist';
    };
  }, [board.hexes]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [tf, setTf] = useState<Tf>({ s: 1, tx: 0, ty: 0 });
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; active: boolean } | null>(null);
  const hl = highlights ?? EMPTY_HIGHLIGHTS;

  // Keep the board's centre inside the viewBox, so a fast drag / zoom can never push the
  // whole island off-screen and leave only the sea.
  const clampTf = (t: Tf): Tf => {
    const cx = ext.x + ext.w / 2;
    const cy = ext.y + ext.h / 2;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // Screen centre = c * s + t; it must stay within [ext.x, ext.x + ext.w] (same for y).
    return {
      s: t.s,
      tx: clamp(t.tx, ext.x - cx * t.s, ext.x + ext.w - cx * t.s),
      ty: clamp(t.ty, ext.y - cy * t.s, ext.y + ext.h - cy * t.s),
    };
  };

  const clampRef = useRef(clampTf);
  clampRef.current = clampTf;
  const tfRef = useRef(tf);
  tfRef.current = tf;

  // Wheel zoom anchored at the cursor (native listener so preventDefault works).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ctm = el.getScreenCTM();
      if (!ctm) return;
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      setTf((prev) => {
        const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev.s * Math.exp(-e.deltaY * 0.0012)));
        const bx = (pt.x - prev.tx) / prev.s;
        const by = (pt.y - prev.ty) / prev.s;
        return clampRef.current({ s, tx: pt.x - bx * s, ty: pt.y - by * s });
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Pan by dragging anywhere on the board — but only once the pointer has clearly moved.
  // A press-and-release without movement must NOT capture the pointer, so the browser
  // delivers a real `click` to the highlighted hit target underneath (BUG-QA-02).
  // Two fingers pinch-zoom (touch screens), anchored at the point between them. While a pinch
  // runs the one-finger pan is dropped, and a lifted finger ends the pinch.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; s0: number; tx0: number; ty0: number; bx: number; by: number; pxPerUnit: number; mx: number; my: number } | null>(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const pts = touches.current;
    const dist = () => {
      const [p, q] = [...pts.values()];
      return { d: Math.hypot(p.x - q.x, p.y - q.y), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size !== 2) return;
      drag.current = null; // a second finger turns the pan into a pinch
      const ctm = el.getScreenCTM();
      const rect = el.getBoundingClientRect();
      if (!ctm) return;
      const { d, mx, my } = dist();
      const pt = new DOMPoint(mx, my).matrixTransform(ctm.inverse());
      const prev = tfRef.current;
      pinch.current = {
        d0: Math.max(d, 1),
        s0: prev.s,
        tx0: prev.tx,
        ty0: prev.ty,
        bx: (pt.x - prev.tx) / prev.s,
        by: (pt.y - prev.ty) / prev.s,
        pxPerUnit: Math.min(rect.width / ext.w, rect.height / ext.h),
        mx,
        my,
      };
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = pinch.current;
      if (!p || pts.size !== 2) return;
      const { d, mx, my } = dist();
      const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (p.s0 * d) / p.d0));
      // Anchor point in viewBox units, moved along with the fingers' midpoint.
      const ax = p.bx * p.s0 + p.tx0 + (mx - p.mx) / p.pxPerUnit;
      const ay = p.by * p.s0 + p.ty0 + (my - p.my) / p.pxPerUnit;
      setTf(clampRef.current({ s, tx: ax - p.bx * s, ty: ay - p.by * s }));
    };
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size < 2) pinch.current = null;
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [ext]);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if (touches.current.size > 1) return; // second finger: the pinch handler owns it
    // Clear a selection left from before (e.g. a double click) so the drag starts clean.
    window.getSelection()?.removeAllRanges();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { x: e.clientX, y: e.clientY, tx: tf.tx, ty: tf.ty, active: false };
    // The viewBox is fitted with "meet": the smaller ratio is the real px per user unit.
    const pxPerUnit = Math.min(rect.width / ext.w, rect.height / ext.h);
    const pointerId = e.pointerId;
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || pinch.current) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (!d.active) {
        if (Math.abs(dx) + Math.abs(dy) <= PAN_THRESHOLD) return; // still just a press
        d.active = true;
        svgRef.current?.setPointerCapture(pointerId);
      }
      // Compute the target now: the updater runs later, when a fast release may already
      // have cleared drag.current (reading it there crashed the board to a blank screen).
      const tx = d.tx + dx / pxPerUnit;
      const ty = d.ty + dy / pxPerUnit;
      setTf((prev) => clampTf({ ...prev, tx, ty }));
    };
    const up = () => {
      drag.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const zoomBy = (f: number) => {
    setTf((prev) => clampTf({ ...prev, s: Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev.s * f)) }));
  };

  // Painted, seamless sea (art2d, 1024 px, lighting flattened in tools/art/build.py) in large
  // tiles so the repeat is hard to spot; flat sea colour until it has loaded.
  const seaPath = art2dUrl('terrain', 'sea');
  const seaOk = useAssets([seaPath])[seaPath];
  const seaTile = SIZE * 8.4;

  // Sea frame (PO request): one ring of sea tiles all around the island, like the frame of a
  // physical board, so the map reads as one rounded board. Harbors are tiles of this ring
  // (Harbor draws its jetties + medallion on top). The sand bed spans island + ring, so every
  // tile, land or sea, shows the same seam.
  const seaRing = useMemo(() => {
    const land = new Set(board.hexes.map((h) => `${h.q},${h.r}`));
    const ring = new Map<string, { q: number; r: number }>();
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    for (const h of board.hexes)
      for (const [dq, dr] of dirs) {
        const q = h.q + dq;
        const r = h.r + dr;
        const k = `${q},${r}`;
        if (!land.has(k)) ring.set(k, { q, r });
      }
    return [...ring.values()];
  }, [board]);

  return (
    <div className="board-wrap">
      <svg
        ref={svgRef}
        className="board-svg"
        viewBox={`${ext.x} ${ext.y} ${ext.w} ${ext.h}`}
        role="application"
        aria-label={t('appTitle')}
        onPointerDown={onPointerDown}
      >
        <defs>
          <pattern id="seaPat" width={seaTile} height={seaTile} patternUnits="userSpaceOnUse">
            <image href={seaPath} width={seaTile} height={seaTile} preserveAspectRatio="none" />
          </pattern>
          <PieceTintDefs />
        </defs>
        <g transform={`translate(${tf.tx} ${tf.ty}) scale(${tf.s})`}>
          {/* The sea reaches far beyond the viewBox: the letterboxed area around the fitted
              board (and any pan / zoom-out) shows the same wave pattern, never a flat seam. */}
          <rect
            x={ext.x - SEA_PAD}
            y={ext.y - SEA_PAD}
            width={ext.w + 2 * SEA_PAD}
            height={ext.h + 2 * SEA_PAD}
            fill={seaOk ? 'url(#seaPat)' : 'var(--sea)'}
            onClick={() => onMiss?.()}
          />
          {/* Sand bed under every tile (island + sea ring): tiles are drawn a little smaller
              than their cell (HexTile TILE_GAP), so this shows as a seam between neighbours. */}
          <g className="board-bed" style={{ filter: 'drop-shadow(0 3px 4px rgba(27, 21, 18, 0.45))' }}>
            {[...board.hexes, ...seaRing].map((h) => (
              <polygon key={`bed-${h.q},${h.r}`} points={hexPoints(h.q, h.r)} fill="#CDB27C" stroke="#CDB27C" strokeWidth={1.5} pointerEvents="none" />
            ))}
          </g>
          {seaRing.map((h) => (
            <SeaTile key={`sea-${h.q},${h.r}`} q={h.q} r={h.r} />
          ))}
          {board.hexes.map((h) => (
            <HexTile key={h.id} hex={h} producing={producing?.has(h.id)} />
          ))}
          {board.harbors.map((hb, i) => (
            <Harbor key={i} harbor={hb} graph={graph} isLand={isLand} />
          ))}
          <PiecesLayer pieces={pieces} graph={graph} />
          {board.blocker && <Blocker hexId={board.blocker} />}
          {overlay}
          <HighlightsLayer hl={hl} graph={graph} />

          {/* Click targets: only highlighted spots are interactive (pointer-events in CSS). */}
          {[...hl.vertices].map((v) => (
            <circle
              key={`hitv${v}`}
              cx={vertexPos(v as VertexId).x}
              cy={vertexPos(v as VertexId).y}
              r={SIZE * 0.3}
              className="hit hit-vertex"
              role="button"
              aria-label={spotLabel(graph.vertexHexes[v as VertexId], 'board_vertex')}
              data-id={v}
              onClick={(e) => {
                e.stopPropagation();
                onVertex?.(v as VertexId);
              }}
            >
              <title>{spotLabel(graph.vertexHexes[v as VertexId], 'board_vertex')}</title>
            </circle>
          ))}
          {[...hl.edges].map((e) => (
            <EdgeHit
              key={`hite${e}`}
              edge={e as EdgeId}
              layout={layout}
              onEdge={onEdge}
              label={spotLabel(graph.edgeHexes[e as EdgeId], 'board_edge')}
            />
          ))}
          {[...hl.hexes].map((h) => (
            <polygon
              key={`hith${h}`}
              points={hexPointsOf(h)}
              className="hit hit-hex"
              role="button"
              aria-label={`${t('board_hex')} ${hexName(h)}`}
              data-id={h}
              onClick={(e) => {
                e.stopPropagation();
                onHex?.(h as HexId);
              }}
            >
              <title>{`${t('board_hex')} ${hexName(h)}`}</title>
            </polygon>
          ))}
          {overlayTop}
        </g>
      </svg>
      <div className="board-zoom">
        <button type="button" className="btn btn-icon" onClick={() => zoomBy(1.25)} aria-label={t('board_zoomIn')}>
          <GameIcon name="plus" size={18} />
        </button>
        <button type="button" className="btn btn-icon" onClick={() => zoomBy(0.8)} aria-label={t('board_zoomOut')}>
          <GameIcon name="minus" size={18} />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => setTf({ s: 1, tx: 0, ty: 0 })}
          aria-label={t('board_reset')}
        >
          <GameIcon name="fit" size={18} />
        </button>
      </div>
    </div>
  );
}

function hexPointsOf(id: string): string {
  const [q, r] = id.slice(2).split(',').map(Number);
  return hexPoints(q, r);
}

function EdgeHit({
  edge,
  layout,
  onEdge,
  label,
}: {
  edge: EdgeId;
  layout: LayoutId;
  onEdge?: (e: EdgeId) => void;
  label: string;
}) {
  const g = edgeGeom(getBoardGraph(layout), edge);
  // A quad (not a <line>): a horizontal line's bounding box has height 0, which real
  // clicks (Playwright locator.click) could never target. Half-width matches the old
  // stroke-width of 12 user units.
  const half = 6;
  const dx = g.b.x - g.a.x;
  const dy = g.b.y - g.a.y;
  const len = Math.hypot(dx, dy) || 1;
  const px = (-dy / len) * half;
  const py = (dx / len) * half;
  const pts = [
    [g.a.x + px, g.a.y + py],
    [g.b.x + px, g.b.y + py],
    [g.b.x - px, g.b.y - py],
    [g.a.x - px, g.a.y - py],
  ]
    .map(([x, y]) => `${x},${y}`)
    .join(' ');
  return (
    <polygon
      points={pts}
      className="hit hit-edge"
      role="button"
      aria-label={label}
      data-id={edge}
      onClick={(e) => {
        e.stopPropagation();
        onEdge?.(edge);
      }}
    >
      <title>{label}</title>
    </polygon>
  );
}
