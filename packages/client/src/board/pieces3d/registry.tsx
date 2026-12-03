// How a 2D piece hands itself over to the 3D layer (PO 2026-12-03: every piece standing on the 2D
// board is a 3D model). Each piece component calls use3D() with its model and ground point, right
// where it computes its 2D placement, so the 2D and 3D placements never drift apart. While the 3D
// layer shows, the hook returns true and the component keeps its 2D drawing in the DOM but
// invisible (class "in-3d": owner, tooltip and tests stay), and moves any ground mark that must
// lie UNDER the 3D model (a warden's ring, the blocker's pale spot) to the base SVG with <Ground>.
//
// Kept free of three.js: the board imports it without loading the 3D chunk.
import { createContext, useContext, useId, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The .glb models built from tools/forma/pieces/*.forma. */
export const MODELS = [
  'road',
  'settlement',
  'city',
  'blocker',
  'warden',
  'rampart',
  'capital',
  'toppled',
  'caravan',
  'cog',
  'corsair',
  'fort',
  'landing',
] as const;
export type ModelName = (typeof MODELS)[number];

/** One piece drawn by the 3D layer. Board units for positions (SIZE px = 1 hex radius). */
export interface Piece3D {
  model: ModelName;
  /** Ground point on the board: the model's origin (its footprint centre) stands here. */
  x: number;
  y: number;
  /** Owner seat: the model's "player" material takes the seat colour, and fades while another seat is in focus. */
  owner?: string;
  /** Lies along the board like the 2D road bar (roads, cogs), turned to `angle` (degrees, y down). Otherwise stands, seen from the fixed 3/4 view. */
  flat?: boolean;
  angle?: number;
  /** Variant: the model's parts named only_<tag> show only for this tag (warden rank "r2", "r3"; cog "war"). */
  tag?: string;
  /** Shift in model units (x right, y away from the viewer, z up), turned with the model: for a piece set on or beside another one at the same spot (capital, rampart). */
  at?: readonly [number, number, number];
  /** Highlands: a building of a tribe in decline (faded colours; the 2D vines stay on top). */
  ruin?: boolean;
  /** Contact shadow on the ground (default true; off for a piece standing on another). */
  shadow?: boolean;
}

export interface Registered extends Piece3D {
  /** Hover preview of a pick (Board `ghost`): see-through, no drop-in. */
  ghost?: boolean;
}

/** The pieces the 3D layer draws; filled by use3D, read by the 3D layer (batched per microtask). */
export class Pieces3DStore {
  readonly items = new Map<string, Registered>();
  private readonly listeners = new Set<() => void>();
  private queued = false;

  set(id: string, item: Registered): void {
    this.items.set(id, item);
    this.changed();
  }

  delete(id: string): void {
    if (this.items.delete(id)) this.changed();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      for (const fn of this.listeners) fn();
    });
  }
}

interface Ctx {
  /** Set while the 3D pieces are on (also while the models load): pieces register here. */
  store: Pieces3DStore | null;
  /** True once the 3D layer really draws: the 2D twins hide. */
  shown: boolean;
  /** Inside the board's hover preview. */
  ghost: boolean;
  /** <g> in the base SVG (under the 3D canvas) for ground marks. */
  ground: SVGGElement | null;
}

export const Pieces3DContext = createContext<Ctx>({ store: null, shown: false, ghost: false, ground: null });

/**
 * Registers `item` with the 3D layer while the component is mounted (null: nothing to draw).
 * Returns true when the 3D layer draws it: hide the 2D drawing then (className "in-3d").
 */
export function use3D(item: Piece3D | null): boolean {
  const { store, shown, ghost } = useContext(Pieces3DContext);
  const id = useId();
  const sig = item ? JSON.stringify(item) : '';
  useLayoutEffect(() => {
    if (!store || !sig) return;
    store.set(id, ghost ? { ...(JSON.parse(sig) as Piece3D), ghost: true } : (JSON.parse(sig) as Piece3D));
    return () => store.delete(id);
  }, [store, ghost, id, sig]);
  return shown && !!item;
}

/**
 * A mark on the ground under a piece. While the 3D layer shows it is drawn in the base SVG, under
 * the 3D canvas, so it does not cover the model; otherwise right here. Children use board
 * coordinates (the portal loses the transforms of the surrounding groups).
 */
export function Ground({ children }: { children: ReactNode }) {
  const { shown, ground, ghost } = useContext(Pieces3DContext);
  if (!shown || !ground) return <>{children}</>;
  return createPortal(ghost ? <g className="board-ghost">{children}</g> : children, ground);
}

/** An edge's angle folded into (-90, 90]: the same bar or hull whichever way the edge is listed. */
export function foldAngle(angle: number): number {
  const a = ((angle % 180) + 180) % 180;
  return a > 90 ? a - 180 : a;
}
