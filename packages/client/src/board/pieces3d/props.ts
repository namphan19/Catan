// Terrain props of the 3D board (docs/research/3D_MAP_SURVEY.md, phase 4: the diorama): small
// models standing on the land tiles (pines in the forest, sheep on the meadow, sheaves on the
// field, bricks at the clay pit, boulders in the quarry...), built with Forma from
// tools/forma/props/*.forma and drawn by Terrain3D, many at a time (instanced).
//
// Where they stand: a ring between the number token and the hex's edges and corners, at spots
// that come out the same for a hex on every screen (seeded by its coordinates). A prop that would
// stand where a piece is (a settlement on a corner, a road on an edge, the blocker, a caravan...)
// steps aside: it is hidden while that piece is there (hiddenBy).
//
// Display only: nothing here decides legality.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SIZE } from '../geom';
import type { Registered } from './registry';

export const PROPS = ['pine', 'oak', 'sheep', 'sheaf', 'rock', 'bricks'] as const;
export type PropName = (typeof PROPS)[number];

interface Rule {
  prop: PropName;
  /** How many on one hex. */
  n: number;
  /** Tint (multiplies the model's colours). */
  tint?: string;
  /** Size factor. */
  size?: number;
}

/** The props of each terrain (terrains not listed get none: sea, mist, village, fishery). */
const RULES: Record<string, Rule[]> = {
  forest: [{ prop: 'pine', n: 5 }],
  wilds: [{ prop: 'pine', n: 4, tint: '#8fa88a', size: 1.1 }],
  grove: [{ prop: 'oak', n: 3, tint: '#d8f0a8' }],
  jungle: [{ prop: 'oak', n: 4, tint: '#9fc28f', size: 1.1 }],
  meadow: [
    { prop: 'sheep', n: 3, size: 0.9 },
    { prop: 'oak', n: 1, size: 0.85 },
  ],
  field: [{ prop: 'sheaf', n: 4, size: 0.9 }],
  claypit: [{ prop: 'bricks', n: 2 }],
  quarry: [{ prop: 'rock', n: 3 }],
  waste: [{ prop: 'rock', n: 2, tint: '#f2cf98', size: 0.9 }],
  goldmine: [{ prop: 'rock', n: 2, tint: '#f6d36a' }],
};

/** One prop on the board: board units, y down the board as in 2D. */
export interface PropSpot {
  prop: PropName;
  x: number;
  y: number;
  /** Turn about the vertical (radians) and size factor. */
  turn: number;
  size: number;
  tint?: string;
}

/** Props are drawn this much larger than their models (a diorama: they read at the fitted view). */
export const PROP_SCALE = 1.5;
/** Footprint radius of a prop, board units (for stepping aside). */
const PROP_R = SIZE * 0.1;

/** Small deterministic generator per hex (mulberry32). */
function rng(q: number, r: number): () => number {
  let a = (Math.imul(q + 1013, 73856093) ^ Math.imul(r + 2029, 19349663)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The props of one hex centred on (cx, cy): spots chosen among twelve around the ring (towards
 * the six corners and the six edges), each nudged a little, in a shuffled order seeded by (q, r).
 */
export function propsOfHex(q: number, r: number, terrain: string, cx: number, cy: number): PropSpot[] {
  const rules = RULES[terrain];
  if (!rules) return [];
  const rand = rng(q, r);
  const slots = Array.from({ length: 12 }, (_, i) => i);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  const out: PropSpot[] = [];
  let s = 0;
  for (const rule of rules) {
    for (let i = 0; i < rule.n && s < slots.length; i++, s++) {
      const a = ((slots[s] * 30 + (rand() - 0.5) * 12) * Math.PI) / 180;
      const d = SIZE * (0.58 + (rand() - 0.5) * 0.06);
      out.push({
        prop: rule.prop,
        x: cx + Math.cos(a) * d,
        y: cy + Math.sin(a) * d,
        turn: rand() * Math.PI * 2,
        size: PROP_SCALE * (rule.size ?? 1) * (0.86 + rand() * 0.28),
        tint: rule.tint,
      });
    }
  }
  return out;
}

/** Room a piece takes on the board around its ground point (board units). */
const PIECE_R: Partial<Record<string, number>> = {
  settlement: 0.24,
  city: 0.32,
  blocker: 0.26,
  warden: 0.24,
  rampart: 0.3,
  capital: 0.2,
  toppled: 0.3,
  caravan: 0.32,
  corsair: 0.3,
  fort: 0.28,
  landing: 0.18,
};
/** Flat pieces (roads, cogs): a bar this long (half) and this wide (half), along their angle. */
const BAR_HALF = 0.42;
const BAR_W = 0.08;

/** Is the prop at (x, y) in the way of one of these pieces? */
export function hiddenBy(x: number, y: number, pieces: readonly Registered[]): boolean {
  for (const p of pieces) {
    if (p.ghost) continue;
    const dx = x - p.x;
    const dy = y - p.y;
    if (p.flat) {
      const a = ((p.angle ?? 0) * Math.PI) / 180;
      const along = Math.abs(dx * Math.cos(a) + dy * Math.sin(a));
      const across = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a));
      if (along < SIZE * BAR_HALF + PROP_R && across < SIZE * BAR_W + PROP_R) return true;
      continue;
    }
    const room = SIZE * (PIECE_R[p.model] ?? 0.26) + PROP_R;
    if (dx * dx + dy * dy < room * room) return true;
  }
  return false;
}

// ---- Models ------------------------------------------------------------------------------------------

/** One part of a prop model: its geometry and material, and where it sits in the model (model units). */
export interface PropPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}

const loaded = new Map<PropName, Promise<PropPart[] | null>>();

/**
 * Trial (PO 2026-12-04): props modelled by Tripo from a generated image instead of Forma.
 * `?props=tripo`: models/props/tripo/ (simplified, painted by us); `?props=tripo-tex`:
 * models/props/tripo-tex/ (Tripo's textured model simplified to ~10k triangles, its texture kept);
 * `?props=tripo-full`: models/props/tripo-full/ (Tripo's textured model untouched: millions of
 * triangles, 140 MB, kept out of git: copy it there by hand to try).
 * A Tripo model comes in its own size: it is brought to the Forma prop's length (TRIPO_LEN, hex
 * radii) and stood on the ground.
 */
const TRIPO_LEN: Partial<Record<PropName, number>> = { sheep: 0.13 };
function tripoDir(name: PropName): string | null {
  try {
    const v = new URLSearchParams(window.location.search).get('props');
    return TRIPO_LEN[name] && (v === 'tripo' || v === 'tripo-tex' || v === 'tripo-full') ? v : null;
  } catch {
    return null;
  }
}

/** Matrix that centres the parts on the ground point, base on the ground, `len` long. */
function normalise(parts: PropPart[], len: number): THREE.Matrix4 {
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!.clone().applyMatrix4(p.matrix));
  }
  const size = box.getSize(new THREE.Vector3());
  const k = len / Math.max(size.x, size.z);
  const c = box.getCenter(new THREE.Vector3());
  return new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
}

/** The parts of a prop model (cached; null when it cannot load: the board then goes without it). */
export function loadProp(name: PropName): Promise<PropPart[] | null> {
  let p = loaded.get(name);
  if (!p) {
    const dir = tripoDir(name);
    const url = dir ? `/assets/models/props/${dir}/${name}.glb` : `/assets/models/props/${name}.glb`;
    p = new GLTFLoader().loadAsync(url).then(
      (gltf) => {
        const parts: PropPart[] = [];
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          // Lambert, as the tiles: the same light, cheap.
          const std = src as THREE.MeshStandardMaterial;
          // Forma models: one flat colour per part, faceted. Tripo models: painted vertex
          // colours (or a texture), smooth.
          const painted = !!mesh.geometry.getAttribute('color') || !!std.map;
          const material = new THREE.MeshLambertMaterial({
            color: std.color ?? 0xffffff,
            map: std.map ?? null,
            normalMap: std.normalMap ?? undefined,
            vertexColors: !!mesh.geometry.getAttribute('color'),
            flatShading: !painted,
          });
          parts.push({ geometry: mesh.geometry, material, matrix: mesh.matrixWorld.clone() });
        });
        if (dir) {
          const n = normalise(parts, TRIPO_LEN[name]!);
          for (const part of parts) part.matrix.premultiply(n);
        }
        return parts;
      },
      () => {
        loaded.delete(name);
        return null;
      },
    );
    loaded.set(name, p);
  }
  return p;
}
