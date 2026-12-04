// Geometry of the terrain board (Terrain3D): the land tiles as low bevelled hex prisms, the sand
// bed under the island, and the mask that tells the water where the shallows and the coast are.
// Board model space (frame.ts): x right, y up from the board, z down the board; the land tiles'
// top faces lie at y = 0, the plane the SVG layers (tokens, highlights, click targets) are drawn on.
import * as THREE from 'three';
import { CORNERS, SIZE } from '../geom';
import { SEA_LEVEL } from './mode';

const SQRT3 = Math.sqrt(3);

/** Heights in board units (SIZE = one hex radius). */
export const TERRAIN = {
  /** Thickness of a land tile (its top at 0). */
  tile: SIZE * 0.075,
  /** Bevel of a tile's top edge. */
  bevel: SIZE * 0.03,
  /** Top of the sand bed under the island (shows in the seams between tiles). */
  bed: -SIZE * 0.05,
  /** The water level. */
  sea: SEA_LEVEL,
} as const;

type V3 = [number, number, number];

class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];

  /** One flat triangle facing `out` (its winding is fixed to face that way). */
  tri(a: V3, b: V3, c: V3, out: V3, uv?: (p: V3) => [number, number]): void {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) [b, c] = [c, b];
    const len = Math.hypot(...out) || 1;
    for (const p of [a, b, c]) {
      this.pos.push(...p);
      this.nor.push(out[0] / len, out[1] / len, out[2] / len);
      this.uv.push(...(uv ? uv(p) : [0, 0]));
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, out: V3, uv?: (p: V3) => [number, number]): void {
    this.tri(a, b, c, out, uv);
    this.tri(a, c, d, out, uv);
  }

  get count(): number {
    return this.pos.length / 3;
  }
}

/** Unit hex corners (radius 1, pointy top) in model space at height y. */
const corners = (r: number, y: number, cx = 0, cz = 0): V3[] => CORNERS.map(([x, z]) => [cx + x * r, y, cz + z * r]);

/**
 * A land tile: unit radius, top face at 0, bevelled top edge, sides down to -depth (all in tile
 * radii). Group 0 is the top and the bevel (UVs map the painted hex art, which is cut exactly to
 * the hex: sqrt(3) wide, 2 high), group 1 the sides.
 */
export function tileGeometry(bevel: number, depth: number): THREE.BufferGeometry {
  const b = new Builder();
  const up: V3 = [0, 1, 0];
  const uv = (p: V3): [number, number] => [p[0] / SQRT3 + 0.5, 0.5 - p[2] / 2];
  const inner = corners(1 - bevel, 0);
  const outer = corners(1, -bevel);
  for (let i = 0; i < 6; i++) b.tri([0, 0, 0], inner[i], inner[(i + 1) % 6], up, uv);
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    const mx = (CORNERS[i][0] + CORNERS[j][0]) / 2;
    const mz = (CORNERS[i][1] + CORNERS[j][1]) / 2;
    b.quad(inner[i], inner[j], outer[j], outer[i], [mx, 0.9, mz], uv);
  }
  const top = b.count;
  const low = corners(1, -depth);
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    const mx = (CORNERS[i][0] + CORNERS[j][0]) / 2;
    const mz = (CORNERS[i][1] + CORNERS[j][1]) / 2;
    b.quad(outer[i], outer[j], low[j], low[i], [mx, 0, mz]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.addGroup(0, top, 0);
  g.addGroup(top, b.count - top, 1);
  return g;
}

export interface Cell {
  /** Hex centre, board units. */
  x: number;
  y: number;
}

const key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;

/**
 * The sand bed under the island: every land hex at full size (no seam) from `top` down to below
 * the water, without the walls between two land hexes. One geometry, board units.
 */
export function bedGeometry(land: readonly Cell[], top: number, bottom: number): THREE.BufferGeometry {
  const b = new Builder();
  const at = new Set(land.map((c) => key(c.x, c.y)));
  const up: V3 = [0, 1, 0];
  for (const c of land) {
    const hi = corners(SIZE, top, c.x, c.y);
    const lo = corners(SIZE, bottom, c.x, c.y);
    for (let i = 0; i < 6; i++) b.tri([c.x, top, c.y], hi[i], hi[(i + 1) % 6], up);
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      const mx = (CORNERS[i][0] + CORNERS[j][0]) / 2;
      const mz = (CORNERS[i][1] + CORNERS[j][1]) / 2;
      // The neighbour across this edge: twice the edge midpoint away.
      if (at.has(key(c.x + 2 * mx * SIZE, c.y + 2 * mz * SIZE))) continue;
      b.quad(hi[i], hi[j], lo[j], lo[i], [mx, 0, mz]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  return g;
}

export interface MaskRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The water's map of the board, one texel per `res` board units: red = the shallows (the sea frame
 * and the sea inside the map, blurred out a little), green = the land (blurred, so it falls off
 * just past the coast: the band where the surf breaks), blue = the land blurred wide (the water
 * close to a coast, the lightest). The rect has a margin, so its border is 0.
 */
export function waterMask(land: readonly Cell[], shallow: readonly Cell[], res = 4): { data: Uint8Array; w: number; h: number; rect: MaskRect } {
  const all = [...land, ...shallow];
  const pad = SIZE * 3;
  const minX = Math.min(...all.map((c) => c.x)) - pad;
  const maxX = Math.max(...all.map((c) => c.x)) + pad;
  const minY = Math.min(...all.map((c) => c.y)) - pad;
  const maxY = Math.max(...all.map((c) => c.y)) + pad;
  const w = Math.min(1024, Math.ceil((maxX - minX) / res));
  const h = Math.min(1024, Math.ceil((maxY - minY) / res));
  const rect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  const sx = w / rect.w;
  const sy = h / rect.h;
  const paint = (cells: readonly Cell[], grow = 1): Float32Array => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fff';
    for (const c of cells) {
      g.beginPath();
      CORNERS.forEach(([dx, dy], i) => {
        const px = (c.x + dx * SIZE * grow - rect.x) * sx;
        const py = (c.y + dy * SIZE * grow - rect.y) * sy;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.closePath();
      g.fill();
    }
    const img = g.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = img[i * 4] / 255;
    return out;
  };
  const shallowMap = blur(paint(all, 1.02), w, h, Math.max(1, Math.round((SIZE * 0.45) / res)));
  const landPaint = paint(land, 1.0);
  const nearMap = blur(landPaint, w, h, Math.max(1, Math.round((SIZE * 0.7) / res)));
  const landMap = blur(landPaint, w, h, Math.max(1, Math.round((SIZE * 0.2) / res)));
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = Math.round(shallowMap[i] * 255);
    data[i * 4 + 1] = Math.round(landMap[i] * 255);
    data[i * 4 + 2] = Math.round(Math.min(1, nearMap[i] * 1.6) * 255);
    data[i * 4 + 3] = 255;
  }
  return { data, w, h, rect };
}

/** Three box blurs of radius r (close to a gaussian), horizontal then vertical. */
function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  let a = src;
  let b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    boxH(a, b, w, h, r);
    boxV(b, a === src ? (a = new Float32Array(src.length)) : a, w, h, r);
  }
  return a;
}

function boxH(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / n;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
}

function boxV(src: Float32Array, dst: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += src[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / n;
      sum += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x];
    }
  }
}
