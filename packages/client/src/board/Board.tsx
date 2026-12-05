// The SVG game board: sea frame, terrain hexes with number tokens, harbors, pieces.
// Zoom (wheel / buttons / pinch) and pan (drag). Highlights and click targets come in as props and
// are derived by GameTable from getLegalActions — this file has no rules logic.
//
// Direct play on the board (docs: PO 2026-11-29 board UX):
// - a tap / click near a legal spot picks the NEAREST one (`snapIds` + `onSnap`), so thin edges and
//   close corners stay easy to hit with a finger;
// - a mouse hovering a legal spot shows the piece it would place (`ghost`);
// - pieces can be dragged (`BoardCtx.startDrag`, also used by the build buttons through `apiRef`);
// - hovering a number token (mouse), a long press (touch) or a right click on a hex inspects it
//   (`renderInspect`), and every hex with the same number lights up;
// - `focusOwner` fades everyone else's pieces; `autoFocus` zooms to clustered picks on touch screens.
import {
  createContext,
  lazy,
  useLayoutEffect,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import type {
  Board as EngineBoard,
  EdgeId,
  HexId,
  LayoutId,
  Pieces,
  VertexId,
} from '@hexgame/engine';
import { SIZE, getBoardGraph, boardExtent, edgeGeom, harborTileCentre, hexCenter, hexPoints, vertexPos } from './geom';
import { HexTile, SeaTile } from './HexTile';
import { Harbor } from './Harbor';
import { Blocker, PieceTintDefs, PiecesLayer } from './Piece';
import { EMPTY_HIGHLIGHTS, HighlightsLayer, type Highlights } from './Highlights';
import { art2dUrl, useAssets } from './assets';
import { hexAt, isCoarsePointer, nearestSpot, snapRadiusPx, spotsBox, swallowNextClick } from './interact';
import { useI18n } from '../i18n';
import { GameIcon } from '../ui/GameIcon';
import { readPieces3D, SEA_LEVEL, useDetail3D, writePieces3D } from './pieces3d/mode';
import type { Pieces3DStatus, View3D } from './pieces3d/Pieces3D';
import type { TerrainStatus } from './pieces3d/Terrain3D';
import { cssTransform, fitZoom, PERSPECTIVE, screenToBoard, screenToView, type BoardView, type Box, type Tf } from './projection';
import { OrientContext, type Orient } from './orient';
import { Pieces3DContext, Pieces3DStore } from './pieces3d/registry';
import './interact.css';

// three.js + the models load only when the 3D pieces are on (own chunk).
const Pieces3D = lazy(() => import('./pieces3d/Pieces3D'));
const Terrain3D = lazy(() => import('./pieces3d/Terrain3D'));

/** A piece being dragged to one of `targets` (board spot ids). */
export interface DragOpts {
  targets: readonly string[];
  onDrop: (id: string) => void;
  onCancel?: () => void;
  /** Called once the press has really turned into a drag. */
  onStart?: () => void;
  /** Drawn under the pointer while dragging (board units, centred on 0,0). */
  ghost?: ReactNode;
}

export interface BoardApi {
  /** Call on pointerdown: it becomes a drag only once the pointer moves; a plain press stays a click. */
  startDrag: (e: PointerEvent, opts: DragOpts) => void;
}

/** Window event fired when a press on a piece or a build button turns into a drag. */
export const BOARD_DRAG_START = 'board-drag-start';

/** For SVG drawn inside the board (overlay / overlayTop) that wants to drag pieces. */
export const BoardCtx = createContext<BoardApi | null>(null);
export const useBoardApi = () => useContext(BoardCtx);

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
  /** SVG drawn above the click targets (own controls on the board, e.g. a piece's action ring). */
  overlayTop?: ReactNode;
  /** Spots a tap near (not exactly on) the board picks: the nearest one within a finger's reach. */
  snapIds?: readonly string[];
  onSnap?: (id: string) => void;
  /** Mouse hover preview of the highlighted spot under the pointer (the piece it would place). */
  ghost?: (id: string) => ReactNode;
  /** Short text inside highlighted corners (e.g. the pips of a settlement spot); `hot` = the best ones. */
  spotLabels?: ReadonlyMap<string, string>;
  hotSpots?: ReadonlySet<string>;
  /** Fade every piece that does not belong to this player (hovering a seat). */
  focusOwner?: string | null;
  /** Content of the card shown when a hex is inspected. */
  renderInspect?: (hex: string) => ReactNode;
  /** Touch screens: zoom in on the highlighted spots when they sit close together. */
  autoFocus?: boolean;
  /** Harbors (index into board.harbors) the viewer can trade through right now. */
  harborActive?: ReadonlySet<number>;
  onHarbor?: (i: number) => void;
  /** Extra buttons in the zoom group (e.g. the hints toggle). */
  controls?: ReactNode;
  /** Imperative access for controls outside the board (drag from a build button). */
  apiRef?: MutableRefObject<BoardApi | null>;
  /** 3D board: the turn it starts from and goes back to on "fit" (degrees, e.g. the viewer's own side of the table). */
  homeSpin?: number;
}

/** How far the sea rectangle extends past the board extent (user units). */
const SEA_PAD = SIZE * 30;

const MIN_SCALE = 0.6;
const MAX_SCALE = 3;

/** A press must move this far (in client px) before it counts as a pan (BUG-QA-02). */
const PAN_THRESHOLD = 5;
/** A press that long without moving inspects the hex (touch). */
const LONG_PRESS_MS = 450;
/** Hovering a number token that long inspects the hex (mouse). */
const HOVER_INSPECT_MS = 250;
/** Auto-focus never zooms further than this. */
const FOCUS_MAX_SCALE = 2.2;

/** 3D board: the tilt away from the viewer (degrees, 0 = from straight above) and its range. */
const TILT_DEFAULT = 40;
const TILT_MIN = 10;
const TILT_MAX = 62;
/** Turn per button press (the hex grid's own symmetry, so the grid always lines up with the
 *  screen again), and per px of a mouse drag (degrees). */
const SPIN_STEP = 60;
const ORBIT_PER_PX = 0.35;
/** The 3D board is drawn up to this much larger: tilted, it would look shorter than the flat board.
 *  Less where the tilted board would not fit (phones): see fitZoom3D. */
const ZOOM_3D = 1.25;
const clampTilt = (t: number) => Math.min(TILT_MAX, Math.max(TILT_MIN, t));

interface Inspect {
  hex: string;
  /** Anchor in board-wrap pixels. */
  x: number;
  y: number;
  via: 'hover' | 'press';
}

interface DragView {
  x: number;
  y: number;
  over: string | null;
  targets: readonly string[];
  ghost?: ReactNode;
}

export function Board({
  layout,
  board,
  pieces,
  highlights,
  onVertex,
  onEdge,
  onHex,
  onMiss,
  producing,
  overlay,
  overlayTop,
  snapIds,
  onSnap,
  ghost,
  spotLabels,
  hotSpots,
  focusOwner,
  renderInspect,
  autoFocus,
  harborActive,
  onHarbor,
  controls,
  apiRef,
  homeSpin = 0,
}: BoardProps) {
  const { t } = useI18n();
  const graph = useMemo(() => getBoardGraph(layout), [layout]);
  const graphRef = useRef(graph);
  graphRef.current = graph;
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const [tf, setTf] = useState<Tf>({ s: 1, tx: 0, ty: 0 });
  // The 3D board (PO 2026-12-03): the 2D board art tilted and turned in perspective (CSS 3D
  // transform on both SVG layers, see projection.ts), every piece on it a 3D model in a WebGL
  // canvas between the tiles and the highlights. Each 2D piece registers its 3D stand-in (use3D,
  // pieces3d/registry) and stays in the DOM (tooltips, owners, tests), invisible once the 3D ones
  // are drawn. The "3D" button switches to the flat 2D board; no WebGL -> 2D as before.
  const [p3dOn, setP3dOn] = useState(readPieces3D);
  const [p3dStatus, setP3dStatus] = useState<Pieces3DStatus | 'loading'>('loading');
  const show3d = p3dOn && p3dStatus === 'ready';
  const view3d = p3dOn && p3dStatus !== 'failed';
  // The terrain board (docs/research/3D_MAP_SURVEY.md, phase 2): the island itself in 3D under the
  // base SVG, which then drops its own sea and tile art. "lite" detail (menu), a failed WebGL layer
  // or a device too slow for it keeps the tilted 2D art.
  const detail = useDetail3D();
  const [terrainStatus, setTerrainStatus] = useState<TerrainStatus | 'loading'>('loading');
  const terrainOn = view3d && detail === 'full' && terrainStatus !== 'failed';
  const terrainShown = terrainOn && terrainStatus === 'ready';
  const [motionOk] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  // A device that cannot keep the water moving smoothly gets calm water (for the rest of the visit).
  const [calm, setCalm] = useState(false);
  const onTerrainStatus = useCallback((st: TerrainStatus) => (st === 'slow' ? setCalm(true) : setTerrainStatus(st)), []);
  // Off (2D or lite) starts the terrain afresh next time; a device found too slow stays on lite
  // until the detail is chosen again.
  useEffect(() => {
    if (!view3d || detail !== 'full') setTerrainStatus((st) => (st === 'failed' ? st : 'loading'));
  }, [view3d, detail]);
  const [orbit, setOrbit] = useState({ spin: homeSpin, tilt: TILT_DEFAULT });
  const spin = view3d ? orbit.spin : 0;
  const tilt = view3d ? orbit.tilt : 0;
  const orbitRef = useRef(orbit);
  orbitRef.current = orbit;
  // Layout boxes of the wrap and the SVG layers in it (the HUD insets the SVG box), untransformed.
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const svg = svgRef.current;
    if (!wrap || !svg) return;
    const measure = () => {
      const cs = getComputedStyle(svg);
      const b: Box = {
        w: wrap.clientWidth,
        h: wrap.clientHeight,
        bx: parseFloat(cs.left) || 0,
        by: parseFloat(cs.top) || 0,
        bw: svg.clientWidth,
        bh: svg.clientHeight,
      };
      setBox((prev) => (prev && (Object.keys(b) as (keyof Box)[]).every((k) => prev[k] === b[k]) ? prev : b));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    ro.observe(svg);
    return () => ro.disconnect();
  }, []);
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
  // How much larger the tilted board is drawn: ZOOM_3D, or less where the map and its harbor
  // medallions would not fit the screen at the default tilt (phones: the harbors on the left and
  // right were cut off). The rest of the sea frame is water and may run off the screen.
  const zoom3 = useMemo(() => {
    if (!view3d || !box) return 1;
    const harbors = board.harbors.map((hb) => harborTileCentre(graph, hb.edge, isLand));
    return fitZoom3D(box, ext, board.hexes, harbors);
  }, [view3d, box, ext, board, graph, isLand]);
  const view: View3D | null = useMemo(() => (box && box.bw ? { ...box, ext, tf, spin, tilt, zoom: zoom3 } : null), [box, ext, tf, spin, tilt, zoom3]);
  const orient = useMemo<Orient>(() => ({ spin, tilt }), [spin, tilt]);
  const viewRef = useRef(view);
  viewRef.current = view;
  /** The board view right now. */
  const currentView = useCallback((): BoardView | null => (viewRef.current ? { ...viewRef.current } : null), []);
  /** Client px -> px in the board box. */
  const inBox = useCallback((cx: number, cy: number): [number, number] => {
    const r = wrapRef.current?.getBoundingClientRect();
    return r ? [cx - r.left, cy - r.top] : [cx, cy];
  }, []);
  // Smooth turn for the rotate buttons and the reset.
  const orbitAnim = useRef<number | null>(null);
  /** Where a running turn animation ends (a second press goes on from there). */
  const orbitGoal = useRef<{ spin: number; tilt: number } | null>(null);
  const stopOrbitAnim = () => {
    if (orbitAnim.current !== null) cancelAnimationFrame(orbitAnim.current);
    orbitAnim.current = null;
    orbitGoal.current = null;
  };
  const orbitTo = (to: { spin: number; tilt: number }) => {
    stopOrbitAnim();
    orbitGoal.current = to;
    const from = orbitRef.current;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setOrbit(to);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 320);
      const e = 1 - (1 - k) ** 3;
      setOrbit({ spin: from.spin + (to.spin - from.spin) * e, tilt: from.tilt + (to.tilt - from.tilt) * e });
      orbitAnim.current = k < 1 ? requestAnimationFrame(step) : null;
      if (k >= 1) orbitGoal.current = null;
    };
    orbitAnim.current = requestAnimationFrame(step);
  };
  useEffect(() => stopOrbitAnim, []);
  // A new home side (e.g. the viewer's seat became known): turn there.
  const homeRef = useRef(homeSpin);
  useEffect(() => {
    if (homeRef.current === homeSpin) return;
    homeRef.current = homeSpin;
    orbitTo({ spin: homeSpin, tilt: orbitRef.current.tilt });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeSpin]);
  const spinBy = (d: number) => {
    const from = orbitGoal.current ?? orbitRef.current;
    orbitTo({ spin: Math.round((from.spin + d) / SPIN_STEP) * SPIN_STEP, tilt: from.tilt });
  };
  const [p3dStore] = useState(() => new Pieces3DStore());
  const [groundG, setGroundG] = useState<SVGGElement | null>(null);
  const p3dCtx = useMemo(
    () => ({ store: p3dOn && p3dStatus !== 'failed' ? p3dStore : null, shown: show3d, ghost: false, ground: groundG }),
    [p3dOn, p3dStatus, p3dStore, show3d, groundG],
  );
  // Hover previews (`ghost`) are drawn OVER the highlights, as in 2D: their own small 3D layer above
  // the top SVG, created on the first hover (touch screens never hover, so never pay for it).
  const [ghostStore] = useState(() => new Pieces3DStore());
  const [ghostLayer, setGhostLayer] = useState<Pieces3DStatus | 'loading' | null>(null);
  const ghostLayerOn = show3d && ghostLayer !== null && ghostLayer !== 'failed';
  const p3dGhostCtx = useMemo(
    () => ({ store: ghostLayerOn ? ghostStore : null, shown: ghostLayerOn && ghostLayer === 'ready', ghost: true, ground: groundG }),
    [ghostLayerOn, ghostLayer, ghostStore, groundG],
  );
  const togglePieces3D = () => {
    writePieces3D(!p3dOn);
    setP3dStatus('loading');
    setGhostLayer(null);
    setP3dOn(!p3dOn);
  };
  /** A press on the board: pans, or (3D, mouse) turns and tilts the board once it moves. */
  const drag = useRef<{
    x: number;
    y: number;
    tx: number;
    ty: number;
    /** View point under the press (pans keep it under the pointer). */
    vx: number;
    vy: number;
    orbit: { spin: number; tilt: number } | null;
    active: boolean;
  } | null>(null);
  const hl = highlights ?? EMPTY_HIGHLIGHTS;
  const hlIds = useMemo(() => [...hl.vertices, ...hl.edges, ...hl.hexes], [hl]);
  /** The kind of pointer of the latest press (taps get a wider snap radius than a mouse). */
  const lastPointer = useRef('mouse');

  /** Client px → board units, plus the current px per board unit (through the 3D tilt / turn). */
  const toBoard = useCallback(
    (cx: number, cy: number) => {
      const v = currentView();
      return v ? screenToBoard(v, ...inBox(cx, cy)) : null;
    },
    [currentView, inBox],
  );
  /** Client px → viewBox units (independent of pan / zoom: the anchor of a zoom or pan). */
  const toView = useCallback(
    (cx: number, cy: number, v: BoardView | null = currentView()) => (v ? screenToView(v, ...inBox(cx, cy)) : null),
    [currentView, inBox],
  );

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

  // Smooth zoom for auto-focus (the user's own pan / pinch / wheel stay instant and stop it).
  const anim = useRef<number | null>(null);
  const stopAnim = () => {
    if (anim.current !== null) cancelAnimationFrame(anim.current);
    anim.current = null;
  };
  const animateTo = (to: Tf) => {
    stopAnim();
    const from = tfRef.current;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setTf(to);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 260);
      const e = 1 - (1 - k) ** 3;
      setTf({ s: from.s + (to.s - from.s) * e, tx: from.tx + (to.tx - from.tx) * e, ty: from.ty + (to.ty - from.ty) * e });
      anim.current = k < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  };
  useEffect(() => stopAnim, []);

  // Wheel zoom anchored at the cursor (native listener so preventDefault works).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopAnim();
      const v = toView(e.clientX, e.clientY);
      if (!v) return;
      const pt = { x: v[0], y: v[1] };
      setTf((prev) => {
        const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev.s * Math.exp(-e.deltaY * 0.0012)));
        const bx = (pt.x - prev.tx) / prev.s;
        const by = (pt.y - prev.ty) / prev.s;
        return clampRef.current({ s, tx: pt.x - bx * s, ty: pt.y - by * s });
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [toView]);

  // ---- Inspecting a hex: hover a number token (mouse), long press (touch) or right click ----------
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  const hoverTimer = useRef<number | undefined>(undefined);
  const pressTimer = useRef<number | undefined>(undefined);
  const pressFired = useRef(false);
  const inspectAt = (cx: number, cy: number, via: Inspect['via']): boolean => {
    if (!renderInspect) return false;
    const p = toBoard(cx, cy);
    const wrap = wrapRef.current?.getBoundingClientRect();
    if (!p || !wrap) return false;
    const hex = hexAt(board, p.x, p.y);
    const h = hex ? board.hexes.find((x) => x.id === hex) : undefined;
    if (!h || h.terrain === 'sea' || h.terrain === 'mist') return false;
    setInspect({ hex: h.id, x: cx - wrap.left, y: cy - wrap.top, via });
    return true;
  };
  // A pressed (or right-clicked) card closes on the next press anywhere and on Esc.
  useEffect(() => {
    if (inspect?.via !== 'press') return;
    const close = () => setInspect(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const add = setTimeout(() => window.addEventListener('pointerdown', close), 0);
    window.addEventListener('keydown', esc);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      clearTimeout(add);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('wheel', close);
    };
  }, [inspect]);
  useEffect(
    () => () => {
      window.clearTimeout(hoverTimer.current);
      window.clearTimeout(pressTimer.current);
    },
    [],
  );
  const cancelPress = () => window.clearTimeout(pressTimer.current);

  // Pan by dragging anywhere on the board — but only once the pointer has clearly moved.
  // A press-and-release without movement must NOT capture the pointer, so the browser
  // delivers a real `click` to the highlighted hit target underneath (BUG-QA-02).
  // Two fingers pinch-zoom (touch screens), anchored at the point between them. While a pinch
  // runs the one-finger pan is dropped, and a lifted finger ends the pinch.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; s0: number; bx: number; by: number; a0: number; spin0: number } | null>(null);
  const pinched = useRef(false);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const pts = touches.current;
    const dist = () => {
      const [p, q] = [...pts.values()];
      return { d: Math.hypot(p.x - q.x, p.y - q.y), a: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size !== 2) return;
      drag.current = null; // a second finger turns the pan into a pinch
      window.clearTimeout(pressTimer.current);
      pinched.current = true;
      const { d, a, mx, my } = dist();
      const pt = toView(mx, my);
      if (!pt) return;
      const prev = tfRef.current;
      stopOrbitAnim();
      pinch.current = {
        d0: Math.max(d, 1),
        s0: prev.s,
        bx: (pt[0] - prev.tx) / prev.s,
        by: (pt[1] - prev.ty) / prev.s,
        a0: a,
        spin0: orbitRef.current.spin,
      };
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = pinch.current;
      if (!p || pts.size !== 2) return;
      const { d, a, mx, my } = dist();
      const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, (p.s0 * d) / p.d0));
      // 3D board: twisting the two fingers turns it.
      const v = currentView();
      if (!v) return;
      if (v.tilt > 0) {
        const spin = p.spin0 + (((a - p.a0 + 540) % 360) - 180);
        setOrbit((o) => ({ ...o, spin }));
        v.spin = spin;
      }
      // The board point first under the fingers' midpoint follows the midpoint.
      const pt = toView(mx, my, v);
      if (!pt) return;
      setTf(clampRef.current({ s, tx: pt[0] - p.bx * s, ty: pt[1] - p.by * s }));
    };
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size < 2) pinch.current = null;
      // The fingers of a pinch must not also tap whatever they were lifted from.
      if (pts.size === 0 && pinched.current) {
        pinched.current = false;
        swallowNextClick();
      }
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
  }, [ext, toView, currentView]);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    lastPointer.current = e.pointerType;
    if (e.button !== 0) return;
    if (touches.current.size > 1) return; // second finger: the pinch handler owns it
    stopAnim();
    // Clear a selection left from before (e.g. a double click) so the drag starts clean.
    window.getSelection()?.removeAllRanges();
    const v0 = toView(e.clientX, e.clientY);
    if (!v0) return;
    // 3D board: a mouse drag turns (left / right) and tilts (up / down) it; Shift + drag pans.
    const orbitDrag = view3d && e.pointerType === 'mouse' && !e.shiftKey;
    if (orbitDrag) stopOrbitAnim();
    drag.current = { x: e.clientX, y: e.clientY, tx: tf.tx, ty: tf.ty, vx: v0[0], vy: v0[1], orbit: orbitDrag ? { ...orbitRef.current } : null, active: false };
    // Touch: a long press without moving inspects the hex under the finger.
    pressFired.current = false;
    cancelPress();
    if (e.pointerType === 'touch') {
      const cx = e.clientX;
      const cy = e.clientY;
      pressTimer.current = window.setTimeout(() => {
        if (drag.current?.active || touches.current.size > 1) return;
        if (inspectAt(cx, cy, 'press')) {
          pressFired.current = true;
          navigator.vibrate?.(12);
        }
      }, LONG_PRESS_MS);
    }
    const pointerId = e.pointerId;
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || pinch.current) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (!d.active) {
        if (Math.abs(dx) + Math.abs(dy) <= PAN_THRESHOLD) return; // still just a press
        d.active = true;
        cancelPress();
        svgRef.current?.setPointerCapture(pointerId);
      }
      if (d.orbit) {
        setOrbit({ spin: d.orbit.spin - dx * ORBIT_PER_PX, tilt: clampTilt(d.orbit.tilt - dy * ORBIT_PER_PX) });
        return;
      }
      // Keep the view point first pressed under the pointer. Compute the target now: the updater
      // runs later, when a fast release may already have cleared drag.current (reading it there
      // crashed the board to a blank screen).
      const v = toView(ev.clientX, ev.clientY);
      if (!v) return;
      const tx = d.tx + v[0] - d.vx;
      const ty = d.ty + v[1] - d.vy;
      setTf((prev) => clampTf({ ...prev, tx, ty }));
    };
    const up = () => {
      // After a pan or a long press the release is not a tap.
      if (drag.current?.active || pressFired.current) swallowNextClick();
      cancelPress();
      drag.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // ---- Dragging pieces ------------------------------------------------------------------------
  const [dragView, setDragView] = useState<DragView | null>(null);
  /** True while a piece is being dragged: auto-focus must not move the board under the finger. */
  const dragging = useRef(false);
  const startDrag = useCallback(
    (e: PointerEvent, opts: DragOpts) => {
      if (e.button !== 0 || opts.targets.length === 0) return;
      const id = e.pointerId;
      const sx = e.clientX;
      const sy = e.clientY;
      const radius = e.pointerType === 'mouse' ? 28 : 40;
      let active = false;
      const overAt = (cx: number, cy: number) => {
        const p = toBoard(cx, cy);
        return { p, over: p ? nearestSpot(graphRef.current, opts.targets, p.x, p.y, radius / p.ppu) : null };
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        document.body.classList.remove('board-dragging');
      };
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        if (!active) {
          if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) <= PAN_THRESHOLD * 2) return;
          if (touches.current.size > 1) return cleanup(); // a pinch, not a drag
          active = true;
          dragging.current = true;
          cancelPress();
          window.clearTimeout(hoverTimer.current);
          setInspect(null);
          document.body.classList.add('board-dragging');
          window.dispatchEvent(new Event(BOARD_DRAG_START)); // e.g. the folded build menu closes
          opts.onStart?.();
        }
        const { p, over } = overAt(ev.clientX, ev.clientY);
        if (p) setDragView({ x: p.x, y: p.y, over, targets: opts.targets, ghost: opts.ghost });
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        cleanup();
        if (!active) return;
        dragging.current = false;
        swallowNextClick();
        const over = ev.type === 'pointerup' ? overAt(ev.clientX, ev.clientY).over : null;
        setDragView(null);
        if (over) opts.onDrop(over);
        else opts.onCancel?.();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [toBoard],
  );
  const api = useMemo<BoardApi>(() => ({ startDrag }), [startDrag]);
  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = api;
    return () => {
      apiRef.current = null;
    };
  }, [api, apiRef]);

  // ---- Mouse hover: preview the piece, inspect a number token ----------------------------------
  const [hoverSpot, setHoverSpot] = useState<string | null>(null);
  useEffect(() => {
    if (show3d && hoverSpot && ghost && ghostLayer === null) setGhostLayer('loading');
  }, [show3d, hoverSpot, ghost, ghostLayer]);
  useEffect(() => setHoverSpot(null), [hlIds]);
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse' || drag.current?.active || dragView) return;
    const p = toBoard(e.clientX, e.clientY);
    if (!p) return;
    const spot = ghost && hlIds.length ? nearestSpot(graph, hlIds, p.x, p.y, snapRadiusPx('mouse') / p.ppu) : null;
    if (spot !== hoverSpot) setHoverSpot(spot);
    if (!renderInspect || inspectRef.current?.via === 'press') return;
    const hex = hexAt(board, p.x, p.y);
    const h = hex ? board.hexes.find((x) => x.id === hex) : undefined;
    const c = h ? hexCenter(h.id) : null;
    const onToken = !!h?.token && !!c && Math.hypot(p.x - c.x, p.y - c.y) < SIZE * 0.36;
    if (onToken && inspectRef.current?.hex === h!.id) return;
    window.clearTimeout(hoverTimer.current);
    if (!onToken) {
      if (inspectRef.current?.via === 'hover') setInspect(null);
      return;
    }
    const cx = e.clientX;
    const cy = e.clientY;
    hoverTimer.current = window.setTimeout(() => inspectAt(cx, cy, 'hover'), HOVER_INSPECT_MS);
  };
  const onPointerLeave = () => {
    setHoverSpot(null);
    window.clearTimeout(hoverTimer.current);
    if (inspectRef.current?.via === 'hover') setInspect(null);
  };
  const onContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault(); // no browser menu on the board (also after a long press on touch)
    if (lastPointer.current === 'mouse') inspectAt(e.clientX, e.clientY, 'press');
  };

  // ---- A tap near (not on) a legal spot picks the nearest one ---------------------------------
  const onSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const target = e.target as Element;
    if (target.closest?.('.hit, .ba-hit, .harbor-hit, .ba-steal')) return; // they handle their own clicks
    const p = toBoard(e.clientX, e.clientY);
    if (p && onSnap && snapIds?.length) {
      const id = nearestSpot(graph, snapIds, p.x, p.y, snapRadiusPx(lastPointer.current) / p.ppu);
      if (id) {
        onSnap(id);
        return;
      }
    }
    if (target.classList?.contains('board-sea')) onMiss?.();
  };

  // ---- Touch screens: zoom in on picks that sit close together, back out afterwards -------------
  const savedTf = useRef<Tf | null>(null);
  const hlKey = hlIds.join('|');
  useEffect(() => {
    if (!autoFocus || dragging.current || !isCoarsePointer()) return;
    if (hlIds.length === 0) {
      if (savedTf.current) animateTo(savedTf.current);
      savedTf.current = null;
      return;
    }
    const box = spotsBox(graph, hlIds);
    if (!box) return;
    const pad = SIZE * 1.6;
    const w = box.w + 2 * pad;
    const h = box.h + 2 * pad;
    if (w > ext.w * 0.6 || h > ext.h * 0.6) return; // spread out: the whole board is the best view
    const s = Math.min(FOCUS_MAX_SCALE, ext.w / w, ext.h / h);
    const cur = tfRef.current;
    if (s < cur.s * 1.15) return; // already close enough
    if (!savedTf.current) savedTf.current = cur;
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    animateTo(clampRef.current({ s, tx: ext.x + ext.w / 2 - cx * s, ty: ext.y + ext.h / 2 - cy * s }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hlKey, autoFocus]);

  const zoomBy = (f: number) => {
    stopAnim();
    setTf((prev) => clampTf({ ...prev, s: Math.min(MAX_SCALE, Math.max(MIN_SCALE, prev.s * f)) }));
  };

  // Painted, seamless sea (art2d, 1024 px, lighting flattened in tools/art/build.py) in large
  // tiles so the repeat is hard to spot; flat sea colour until it has loaded.
  const seaPath = art2dUrl('terrain', 'sea');
  const seaOk = useAssets([seaPath])[seaPath];
  const seaTile = SIZE * 8.4;

  // Every hex carrying the inspected hex's number lights up (display only).
  const sameNumber = useMemo(() => {
    if (!inspect) return [];
    const token = board.hexes.find((h) => h.id === inspect.hex)?.token;
    return token ? board.hexes.filter((h) => h.token === token).map((h) => h.id) : [inspect.hex];
  }, [inspect, board.hexes]);

  // While a piece is dragged its targets light up (whatever the pending pick is).
  const shownHl = useMemo<Highlights>(() => {
    if (!dragView) return hl;
    const out: Highlights = { vertices: new Set(), edges: new Set(), hexes: new Set() };
    for (const id of dragView.targets) {
      if (id.startsWith('v:')) out.vertices.add(id);
      else if (id.startsWith('e:')) out.edges.add(id);
      else out.hexes.add(id);
    }
    return out;
  }, [dragView, hl]);

  const keyAct = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  };

  const wrapW = wrapRef.current?.clientWidth ?? 0;
  const wrapH = wrapRef.current?.clientHeight ?? 0;

  return (
    <BoardCtx.Provider value={api}>
      <OrientContext.Provider value={orient}>
      <Pieces3DContext.Provider value={p3dCtx}>
        <div
          className={`board-wrap${view3d ? ' board-wrap-3d' : ''}${terrainShown ? ' board-wrap-terrain' : ''}`}
          ref={wrapRef}
          style={view3d ? { perspective: `${PERSPECTIVE}px` } : undefined}
          data-detail={view3d ? (terrainShown ? 'full' : 'lite') : undefined}
          data-motion={terrainShown ? (motionOk && !calm ? 'on' : 'calm') : undefined}
        >
          {focusOwner && <style>{focusCss(focusOwner)}</style>}
          {terrainOn && view && (
            <Suspense fallback={null}>
              <Terrain3D hexes={board.hexes} ring={seaRing} view={view} animate={motionOk && !calm} store={p3dOn ? p3dStore : null} onStatus={onTerrainStatus} />
            </Suspense>
          )}
          {/* Two SVG layers with the same viewBox and transform: the board itself below, the pieces,
              highlights and click targets above, so the 3D pieces' canvas can sit in between. */}
          <svg
            className={`board-svg-base${focusOwner ? ' focusing' : ''}`}
            viewBox={`${ext.x} ${ext.y} ${ext.w} ${ext.h}`}
            aria-hidden="true"
            style={{ transform: cssTransform(spin, tilt, zoom3) }}
          >
            <defs>
              <pattern id="seaPat" width={seaTile} height={seaTile} patternUnits="userSpaceOnUse">
                <image href={seaPath} width={seaTile} height={seaTile} preserveAspectRatio="none" />
              </pattern>
            </defs>
            <g transform={`translate(${tf.tx} ${tf.ty}) scale(${tf.s})`}>
              {/* The sea reaches far beyond the viewBox: the letterboxed area around the fitted
                  board (and any pan / zoom-out) shows the same wave pattern, never a flat seam. */}
              <rect
                className="board-sea"
                x={ext.x - SEA_PAD}
                y={ext.y - SEA_PAD}
                width={ext.w + 2 * SEA_PAD}
                height={ext.h + 2 * SEA_PAD}
                fill={seaOk ? 'url(#seaPat)' : 'var(--sea)'}
              />
              {/* Sand bed under every tile (island + sea ring): tiles are drawn a little smaller
                  than their cell (HexTile TILE_GAP), so this shows as a seam between neighbours. */}
              <g className="board-bed" style={{ filter: 'drop-shadow(0 3px 4px rgba(27, 21, 18, 0.45))' }}>
                {/* 3D: the sea hexes inside a scenario map get no bed, so the islands stand out. */}
                {[...(view3d ? board.hexes.filter((h) => h.terrain !== 'sea') : board.hexes), ...seaRing].map((h) => (
                  <polygon key={`bed-${h.q},${h.r}`} points={hexPoints(h.q, h.r)} fill="#CDB27C" stroke="#CDB27C" strokeWidth={1.5} pointerEvents="none" />
                ))}
              </g>
              {seaRing.map((h) => (
                <SeaTile key={`sea-${h.q},${h.r}`} q={h.q} r={h.r} />
              ))}
              {board.hexes.map((h) => (
                <HexTile key={h.id} hex={h} producing={producing?.has(h.id)} />
              ))}
              {sameNumber.map((id) => (
                <polygon key={`same${id}`} points={hexPointsOf(id)} className={id === inspect?.hex ? 'hex-same main' : 'hex-same'} />
              ))}
              {board.harbors.map((hb, i) => (
                <Harbor key={i} harbor={hb} graph={graph} isLand={isLand} />
              ))}
              {/* Ground marks of the 3D pieces (registry Ground): under the 3D canvas. */}
              <g className="board-ground" ref={setGroundG} />
            </g>
          </svg>
          {/* Haze towards the horizon, stronger the more the board tilts. */}
          {view3d && tilt > 15 && <div className="board-horizon" aria-hidden="true" style={{ opacity: Math.min(1, (tilt - 15) / 40) }} />}
          {view3d && view && (
            <Suspense fallback={null}>
              <Pieces3D
                store={p3dStore}
                view={view}
                focusOwner={focusOwner}
                onStatus={setP3dStatus}
                shadows
                seaLevel={terrainShown ? SEA_LEVEL : 0}
              />
            </Suspense>
          )}
          <svg
            ref={svgRef}
            className={`board-svg${focusOwner ? ' focusing' : ''}`}
            viewBox={`${ext.x} ${ext.y} ${ext.w} ${ext.h}`}
            style={{ transform: cssTransform(spin, tilt, zoom3) }}
            role="application"
            aria-label={t('appTitle')}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            onContextMenu={onContextMenu}
            onClick={onSvgClick}
          >
            <defs>
              <PieceTintDefs />
            </defs>
            <g ref={gRef} transform={`translate(${tf.tx} ${tf.ty}) scale(${tf.s})`}>
              <PiecesLayer pieces={pieces} graph={graph} />
              {board.blocker && <Blocker hexId={board.blocker} />}
              {overlay}
              <HighlightsLayer hl={shownHl} graph={graph} labels={dragView ? undefined : spotLabels} hot={dragView ? undefined : hotSpots} />
              {hoverSpot && ghost && !dragView && (
                <g className="board-ghost" aria-hidden="true">
                  <Pieces3DContext.Provider value={p3dGhostCtx}>{ghost(hoverSpot)}</Pieces3DContext.Provider>
                </g>
              )}

              {/* Click targets: only highlighted spots are interactive (pointer-events in CSS). */}
              {[...hl.vertices].map((v) => (
                <circle
                  key={`hitv${v}`}
                  cx={vertexPos(v as VertexId).x}
                  cy={vertexPos(v as VertexId).y}
                  r={SIZE * 0.3}
                  className="hit hit-vertex"
                  role="button"
                  tabIndex={0}
                  aria-label={spotLabel(graph.vertexHexes[v as VertexId], 'board_vertex')}
                  data-id={v}
                  onClick={(e) => {
                    e.stopPropagation();
                    onVertex?.(v as VertexId);
                  }}
                  onKeyDown={keyAct(() => onVertex?.(v as VertexId))}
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
                  tabIndex={0}
                  aria-label={`${t('board_hex')} ${hexName(h)}`}
                  data-id={h}
                  onClick={(e) => {
                    e.stopPropagation();
                    onHex?.(h as HexId);
                  }}
                  onKeyDown={keyAct(() => onHex?.(h as HexId))}
                >
                  <title>{`${t('board_hex')} ${hexName(h)}`}</title>
                </polygon>
              ))}
              {/* Harbors the viewer trades through: a tap opens the bank trade at that rate. */}
              {[...(harborActive ?? [])].map((i) => {
                const hb = board.harbors[i];
                if (!hb) return null;
                const c = harborTileCentre(graph, hb.edge, isLand);
                const label = t('board_harborTrade', { r: hb.ratio });
                return (
                  <circle
                    key={`harbor${i}`}
                    cx={c.x}
                    cy={c.y}
                    r={SIZE * 0.46}
                    className="harbor-hit"
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    data-kind={hb.kind}
                    onClick={(e) => {
                      e.stopPropagation();
                      onHarbor?.(i);
                    }}
                    onKeyDown={keyAct(() => onHarbor?.(i))}
                  >
                    <title>{label}</title>
                  </circle>
                );
              })}
              {overlayTop}
              {dragView && (
                <g className="board-drag" aria-hidden="true">
                  {dragView.over && <DropRing graph={graph} id={dragView.over} />}
                  <g transform={`translate(${dragView.x} ${dragView.y})`} className="board-drag-ghost">
                    {dragView.ghost ?? <circle r={SIZE * 0.24} className="board-drag-dot" />}
                  </g>
                </g>
              )}
            </g>
          </svg>
          {ghostLayerOn && view && (
            <Suspense fallback={null}>
              <Pieces3D store={ghostStore} view={view} onStatus={setGhostLayer} className="board-3d-ghost" seaLevel={terrainShown ? SEA_LEVEL : 0} />
            </Suspense>
          )}
          {inspect && renderInspect && (
            <div
              className="board-inspect"
              role="tooltip"
              style={{
                left: inspect.x,
                top: inspect.y,
                // Open towards the roomier side so the card never leaves the board.
                transform: `translate(${inspect.x > wrapW / 2 ? 'calc(-100% - 14px)' : '14px'}, ${inspect.y > wrapH / 2 ? 'calc(-100% - 10px)' : '10px'})`,
              }}
            >
              {renderInspect(inspect.hex)}
            </div>
          )}
        </div>
        {/* Outside the wrap: the 3D board's perspective makes the wrap a stacking context, which put
            these buttons under the table's HUD scrims (dimmed on the 3D board). */}
        <div className="board-zoom">
          {controls}
          <button
            type="button"
            className={`btn btn-icon board-3d-toggle${p3dOn ? ' on' : ''}`}
            aria-pressed={p3dOn}
            aria-label={t('board_pieces3d')}
            title={t('board_pieces3d')}
            onClick={togglePieces3D}
          >
            3D
          </button>
          {view3d && (
            <>
              <button type="button" className="btn btn-icon board-spin" data-dir="left" onClick={() => spinBy(-SPIN_STEP)} aria-label={t('board_spinLeft')} title={t('board_spinLeft')}>
                <SpinIcon mirror />
              </button>
              <button type="button" className="btn btn-icon board-spin" data-dir="right" onClick={() => spinBy(SPIN_STEP)} aria-label={t('board_spinRight')} title={t('board_spinRight')}>
                <SpinIcon />
              </button>
            </>
          )}
          <button type="button" className="btn btn-icon board-zoom-step" onClick={() => zoomBy(1.25)} aria-label={t('board_zoomIn')}>
            <GameIcon name="plus" size={18} />
          </button>
          <button type="button" className="btn btn-icon board-zoom-step" onClick={() => zoomBy(0.8)} aria-label={t('board_zoomOut')}>
            <GameIcon name="minus" size={18} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => {
              stopAnim();
              savedTf.current = null;
              setTf({ s: 1, tx: 0, ty: 0 });
              // Back to the home side by the shortest way round.
              if (view3d) orbitTo({ spin: homeSpin + Math.round((orbitRef.current.spin - homeSpin) / 360) * 360, tilt: TILT_DEFAULT });
            }}
            aria-label={t('board_reset')}
          >
            <GameIcon name="fit" size={18} />
          </button>
        </div>
      </Pieces3DContext.Provider>
      </OrientContext.Provider>
    </BoardCtx.Provider>
  );
}

/** A curved arrow turning clockwise (mirrored: anticlockwise), for the 3D board's turn buttons. */
function SpinIcon({ mirror = false }: { mirror?: boolean }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true" style={mirror ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" />
      <path d="M18.5 3.5v4.5H14" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** fitZoom for the 3D board: the sea frame's outer corners must stay on screen at the default tilt. */
/** Zoom of the 3D board that keeps every hex of the map and every harbor medallion on the screen. */
function fitZoom3D(box: Box, ext: BoardView['ext'], hexes: readonly { q: number; r: number }[], harbors: readonly { x: number; y: number }[]): number {
  const pts: [number, number][] = [];
  for (const h of hexes)
    for (const pair of hexPoints(h.q, h.r).split(' ')) {
      const [x, y] = pair.split(',').map(Number);
      pts.push([x, y]);
    }
  // A medallion (radius 0.4 hex, drawn upright: a little taller on the tilted board).
  const m = SIZE * 0.5;
  for (const c of harbors) pts.push([c.x - m, c.y - m], [c.x + m, c.y - m], [c.x - m, c.y + m], [c.x + m, c.y + m]);
  return fitZoom(box, ext, pts, TILT_DEFAULT, ZOOM_3D);
}

/** Fade the pieces of everyone but `owner` (player ids are plain "p1"… but quote them safely). */
function focusCss(owner: string): string {
  const id = JSON.stringify(owner);
  return [
    `.board-svg.focusing [data-piece-owner]:not([data-piece-owner=${id}])`,
    `.board-svg.focusing .tl-cog:not([data-owner=${id}])`,
    `.board-svg.focusing .sh-warden:not([data-owner=${id}])`,
    `.board-svg.focusing .sh-caravan:not([data-owner=${id}])`,
    `.board-svg-base.focusing .board-ground [data-owner]:not([data-owner=${id}])`,
  ].join(',\n') + ' { opacity: 0.18; }';
}

/** Ring around the spot a dragged piece would land on. */
function DropRing({ graph, id }: { graph: ReturnType<typeof getBoardGraph>; id: string }) {
  if (id.startsWith('h:')) return <polygon points={hexPointsOf(id)} className="board-drop board-drop-hex" />;
  const p = id.startsWith('v:')
    ? vertexPos(id as VertexId)
    : (() => {
        const g = edgeGeom(graph, id as EdgeId);
        return { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
      })();
  return <circle cx={p.x} cy={p.y} r={SIZE * 0.34} className="board-drop" />;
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
      tabIndex={0}
      aria-label={label}
      data-id={edge}
      onClick={(e) => {
        e.stopPropagation();
        onEdge?.(edge);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEdge?.(edge);
        }
      }}
    >
      <title>{label}</title>
    </polygon>
  );
}
