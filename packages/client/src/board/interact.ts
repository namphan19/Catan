// Board interaction geometry shared by the board and the table: where a spot id (vertex "v:…",
// edge "e:…", hex "h:…") sits, which of a set of spots is nearest to a point, and the pip count of
// a number token. Display / input helpers only: which spots are legal always comes from
// getLegalActions (the caller passes the ids).
import type { Board as EngineBoard, EdgeId, Graph, VertexId } from '@hexgame/engine';
import { edgeGeom, hexCenter, SIZE, vertexPos } from './geom';

type Pt = { x: number; y: number };

/** Centre of a spot in board units (edge: its midpoint). */
export function spotPos(graph: Graph, id: string): Pt {
  if (id.startsWith('v:')) return vertexPos(id as VertexId);
  if (id.startsWith('e:')) {
    const g = edgeGeom(graph, id as EdgeId);
    return { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
  }
  return hexCenter(id);
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy));
}

/** Distance from a point to a spot: a vertex is a point, an edge a segment, a hex its inner disc. */
export function spotDist(graph: Graph, id: string, x: number, y: number): number {
  const p = { x, y };
  if (id.startsWith('v:')) {
    const v = vertexPos(id as VertexId);
    return Math.hypot(x - v.x, y - v.y);
  }
  if (id.startsWith('e:')) {
    // Inset from the corners (like the highlight band) so a tap on a corner picks the corner.
    const g = edgeGeom(graph, id as EdgeId);
    const k = 0.14;
    const a = { x: g.a.x + (g.b.x - g.a.x) * k, y: g.a.y + (g.b.y - g.a.y) * k };
    const b = { x: g.b.x - (g.b.x - g.a.x) * k, y: g.b.y - (g.b.y - g.a.y) * k };
    return segDist(p, a, b);
  }
  const c = hexCenter(id);
  return Math.max(0, Math.hypot(x - c.x, y - c.y) - SIZE * 0.75);
}

/** The spot of `ids` nearest to (x, y), if it lies within `maxDist` board units. */
export function nearestSpot(graph: Graph, ids: Iterable<string>, x: number, y: number, maxDist: number): string | null {
  let best: string | null = null;
  let bestD = maxDist;
  for (const id of ids) {
    const d = spotDist(graph, id, x, y);
    if (d <= bestD) {
      best = id;
      bestD = d;
    }
  }
  return best;
}

/** The land hex under a point (board units), if any. */
export function hexAt(board: EngineBoard, x: number, y: number): string | null {
  let best: string | null = null;
  let bestD = SIZE * 0.92;
  for (const h of board.hexes) {
    const c = hexCenter(h.id);
    const d = Math.hypot(x - c.x, y - c.y);
    if (d < bestD) {
      best = h.id;
      bestD = d;
    }
  }
  return best;
}

/** Dots printed under a number token: how many of the 36 dice outcomes give it. */
export function pipsOf(token: number | undefined | null): number {
  return token ? Math.max(0, 6 - Math.abs(7 - token)) : 0;
}

/** Total pips of the hexes around a vertex (the classic "how good is this spot" number). */
export function vertexPips(board: EngineBoard, graph: Graph, v: string): number {
  const tokens = new Map(board.hexes.map((h) => [h.id as string, h.token] as const));
  return (graph.vertexHexes[v as VertexId] ?? []).reduce((s, h) => s + pipsOf(tokens.get(h)), 0);
}

/** Bounding box of a set of spots (board units). */
export function spotsBox(graph: Graph, ids: Iterable<string>): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const id of ids) {
    const p = spotPos(graph, id);
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The phone layout (same query as table/mobile.css): build buttons folded, no drag and drop. */
export const PHONE_QUERY = '(max-width: 640px), (max-height: 520px) and (max-width: 1000px)';

export function isPhoneLayout(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches;
}

export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

/** Screen radius (px) within which a tap / click picks the nearest legal spot. */
export function snapRadiusPx(pointerType: string): number {
  return pointerType === 'mouse' ? 18 : 30;
}

/**
 * Swallow the click that follows the current pointerup (after a drag, a pan, a pinch or a long
 * press the release must not also act as a tap). Removed right after if no click follows.
 */
export function swallowNextClick(): void {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 60);
}
