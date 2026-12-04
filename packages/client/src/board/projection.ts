// Where a board point lands on screen, and back (PO 2026-12-03: the 3D board can be turned all the
// way round and tilted). The board stays the 2D SVG: in 3D the two SVG layers are tilted and turned
// with a CSS transform (`rotateX(tilt) rotateZ(spin) scale(zoom)` under the wrap's `perspective`), so the
// browser draws and hit-tests them in perspective; the 3D pieces' camera (pieces3d) uses the same
// numbers. getScreenCTM ignores CSS 3D transforms, so every pointer -> board conversion goes
// through here instead. With spin = tilt = 0 (the 2D board) all of this is the plain viewBox fit.
//
// Spaces: board units (geom.ts) -> view units (the SVG viewBox: the board <g> is translated and
// scaled by `tf`) -> local px (the SVG element box, viewBox fitted with "meet") -> screen px (the
// wrap box, after the tilt / turn about the SVG box centre and the perspective about the wrap
// centre). The SVG box can be smaller than the wrap (the table's HUD insets).

/** CSS perspective of the 3D board (px): the eye's distance from the screen. */
export const PERSPECTIVE = 1600;

export interface Tf {
  s: number;
  tx: number;
  ty: number;
}

export interface Extent {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Layout boxes (px, untransformed): the wrap, and the SVG layers inside it. */
export interface Box {
  w: number;
  h: number;
  bx: number;
  by: number;
  bw: number;
  bh: number;
}

export interface BoardView extends Box {
  /** The viewBox. */
  ext: Extent;
  tf: Tf;
  /** Degrees: the turn of the board (clockwise) and its tilt away from the viewer (0 = from straight above). */
  spin: number;
  tilt: number;
  /** Scale of the 3D board about its centre (the tilt makes it look shorter); 1 for the flat board. */
  zoom: number;
}

export interface Fit {
  /** Local px per view unit, and the local px of view point (0, 0). */
  k: number;
  ox: number;
  oy: number;
}

/** The viewBox fitted into the element box ("xMidYMid meet"). */
export function fitOf(v: BoardView): Fit {
  const k = Math.min(v.bw / v.ext.w, v.bh / v.ext.h) || 1;
  return { k, ox: (v.bw - v.ext.w * k) / 2 - v.ext.x * k, oy: (v.bh - v.ext.h * k) / 2 - v.ext.y * k };
}

/** The SVG box centre, relative to the wrap centre (where the perspective looks from). */
function centre(v: BoardView): [number, number] {
  return [v.bx + v.bw / 2 - v.w / 2, v.by + v.bh / 2 - v.h / 2];
}

const rad = Math.PI / 180;

/** The tilt / turn as a 3x3 rotation (CSS axes: x right, y down, z to the viewer), row-major. */
export function rotation(spin: number, tilt: number): number[] {
  const cs = Math.cos(spin * rad);
  const ss = Math.sin(spin * rad);
  const ct = Math.cos(tilt * rad);
  const st = Math.sin(tilt * rad);
  // rotateX(tilt) * rotateZ(spin)
  return [cs, -ss, 0, ss * ct, cs * ct, -st, ss * st, cs * st, ct];
}

/** Local px on the (untilted) board plane -> 3D point in CSS px around the wrap centre (z to the viewer). */
export function localTo3D(v: BoardView, u: number, w: number): [number, number, number] {
  const r = rotation(v.spin, v.tilt);
  const [cx, cy] = centre(v);
  const x = (u - v.bw / 2) * v.zoom;
  const y = (w - v.bh / 2) * v.zoom;
  return [cx + r[0] * x + r[1] * y, cy + r[3] * x + r[4] * y, r[6] * x + r[7] * y];
}

/** Board units -> local px. */
export function boardToLocal(v: BoardView, x: number, y: number): [number, number] {
  const f = fitOf(v);
  return [f.ox + f.k * (v.tf.tx + v.tf.s * x), f.oy + f.k * (v.tf.ty + v.tf.s * y)];
}

/** Board units -> screen px (in the wrap box). */
export function boardToScreen(v: BoardView, x: number, y: number): [number, number] {
  const [u, w] = boardToLocal(v, x, y);
  const [X, Y, Z] = localTo3D(v, u, w);
  const s = PERSPECTIVE / (PERSPECTIVE - Z);
  return [v.w / 2 + X * s, v.h / 2 + Y * s];
}

/** Screen px (in the wrap box) -> local px on the board plane; null where the eye misses the plane. */
export function screenToLocal(v: BoardView, sx: number, sy: number): [number, number] | null {
  const r = rotation(v.spin, v.tilt);
  const [cx, cy] = centre(v);
  // Ray from the eye (0, 0, P) through the screen point (x, y, 0); the plane goes through the SVG
  // box centre (cx, cy, 0) with normal r * (0, 0, 1).
  const dx = sx - v.w / 2;
  const dy = sy - v.h / 2;
  const dz = -PERSPECTIVE;
  const nx = r[2];
  const ny = r[5];
  const nz = r[8];
  const den = nx * dx + ny * dy + nz * dz;
  if (Math.abs(den) < 1e-9) return null;
  const t = (nx * cx + ny * cy - nz * PERSPECTIVE) / den;
  if (t <= 0) return null;
  const X = t * dx - cx;
  const Y = t * dy - cy;
  const Z = PERSPECTIVE + t * dz;
  // Back to the untilted plane: the transpose of r.
  const u = r[0] * X + r[3] * Y + r[6] * Z;
  const w = r[1] * X + r[4] * Y + r[7] * Z;
  return [u / v.zoom + v.bw / 2, w / v.zoom + v.bh / 2];
}

/** Screen px -> view units (independent of `tf`: the anchor for pans and zooms). */
export function screenToView(v: BoardView, sx: number, sy: number): [number, number] | null {
  const l = screenToLocal(v, sx, sy);
  if (!l) return null;
  const f = fitOf(v);
  return [(l[0] - f.ox) / f.k, (l[1] - f.oy) / f.k];
}

/** Screen px -> board units, plus the screen px per board unit there (for snap radii). */
export function screenToBoard(v: BoardView, sx: number, sy: number): { x: number; y: number; ppu: number } | null {
  const p = screenToView(v, sx, sy);
  if (!p) return null;
  const x = (p[0] - v.tf.tx) / v.tf.s;
  const y = (p[1] - v.tf.ty) / v.tf.s;
  const a = boardToScreen(v, x, y);
  const b = boardToScreen(v, x + 1, y);
  const c = boardToScreen(v, x, y + 1);
  // Area scale of the projection at that point: its square root is the mean px per unit.
  const ppu = Math.sqrt(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))) || 1;
  return { x, y, ppu };
}

/** The CSS transform of the SVG layers for this view (none for the flat 2D board). */
export function cssTransform(spin: number, tilt: number, zoom: number): string | undefined {
  if (!spin && !tilt && zoom === 1) return undefined;
  return `rotateX(${tilt}deg) rotateZ(${spin}deg) scale(${zoom})`;
}

/**
 * The largest zoom (at most `max`) of the 3D board at which every point (board units) still lands
 * inside the SVG box, `margin` px in, seen at this tilt with no turn, pan or zoom. Binary search:
 * the projected size grows with the zoom.
 */
export function fitZoom(box: Box, ext: Extent, pts: readonly (readonly [number, number])[], tilt: number, max: number, margin = 6): number {
  const fits = (zoom: number) => {
    const v: BoardView = { ...box, ext, tf: { s: 1, tx: 0, ty: 0 }, spin: 0, tilt, zoom };
    return pts.every(([x, y]) => {
      const [sx, sy] = boardToScreen(v, x, y);
      return sx >= box.bx + margin && sx <= box.bx + box.bw - margin && sy >= box.by + margin && sy <= box.by + box.bh - margin;
    });
  };
  if (!box.bw || !box.bh || pts.length === 0 || fits(max)) return max;
  let lo = 0.6;
  let hi = max;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
