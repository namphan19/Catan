// The terrain board (docs/research/3D_MAP_SURVEY.md, phase 2): the island itself in 3D, drawn by
// three.js in a canvas UNDER the base SVG layer. Each land hex is a low bevelled tile whose top face
// carries the same painted art as the 2D board (art2d/terrain), on a sand bed, rising out of water
// that lies a little lower: the shallows of the sea frame and of the sea inside scenario maps are
// lighter, the surf breaks along the coast.
//
// The land tiles' tops lie exactly on the plane the SVG layers are drawn on (frame.ts), so the
// number tokens, harbors, highlights and every click target of the SVG keep matching the board
// as before; only what lies lower (bed, water) or higher (props) is new. While this layer shows,
// the base SVG drops its own sea and tile art (Board: class board-wrap-terrain).
//
// Display only: nothing here decides legality.
import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { hexToPixel } from '@hexgame/engine';
import { SIZE } from '../geom';
import { TILE_GAP } from '../HexTile';
import { art2dUrl } from '../assets';
import { TERRAIN_COLORS } from '../../ui/colors';
import type { BoardView } from '../projection';
import { BoardFrame, fitCamera, reducedMotion, releaseRenderer, rendererFor, SUN } from './frame';
import { bedGeometry, TERRAIN, tileGeometry, waterMask, type Cell, type MaskRect } from './terrainGeom';

export type TerrainStatus = 'ready' | 'failed' | 'slow';

export interface TerrainHex {
  q: number;
  r: number;
  terrain: string;
}

export interface Terrain3DProps {
  /** The board's hexes (land, and the sea inside scenario maps). */
  hexes: readonly TerrainHex[];
  /** The sea frame around them. */
  ring: readonly { q: number; r: number }[];
  view: BoardView;
  /** Ambient motion (the water); off for reduced motion. */
  animate?: boolean;
  onStatus: (s: TerrainStatus) => void;
}

/** Sea hexes and hexes not drawn as land tiles. */
const WATER = new Set(['sea']);
/** Ambient frames at most this often (ms), and the frame time that counts as slow. */
const FRAME_MS = 1000 / 30;
const SLOW_MS = 55;

// ---- Water ---------------------------------------------------------------------------------------

const WATER_VERT = /* glsl */ `
varying vec2 vBoard;
void main() {
  vBoard = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The painted sea (art2d/terrain/sea, seamless) in two layers drifting apart, tinted turquoise and
// brightened over the shallows, with surf along the coast (where the blurred land mask falls off).
const WATER_FRAG = /* glsl */ `
uniform sampler2D uSea;
uniform sampler2D uMask;
uniform vec4 uRect;
uniform float uTime;
uniform float uTile;
uniform vec3 uShallow;
uniform vec3 uFoam;
varying vec2 vBoard;
void main() {
  vec2 p = vBoard / uTile;
  vec3 a = texture2D(uSea, p + vec2(uTime * 0.0045, uTime * 0.0021)).rgb;
  vec3 b = texture2D(uSea, p * 1.37 + vec2(0.31, 0.17) - vec2(uTime * 0.0032, -uTime * 0.0026)).rgb;
  vec3 sea = mix(a, b, 0.42);
  vec4 m = texture2D(uMask, (vBoard - uRect.xy) / uRect.zw);
  float shallow = m.r;
  float land = m.g;
  float near = m.b;
  // Shallows: turquoise water over sand, lightest close to the coast.
  vec3 col = mix(sea, sea * 0.55 + uShallow * 0.62, clamp(shallow * 0.55 + near * 0.45, 0.0, 1.0));
  // Surf: a band just off the coast, broken up by the moving sea texture.
  float band = smoothstep(0.03, 0.22, land) * (1.0 - smoothstep(0.42, 0.62, land));
  float n = texture2D(uSea, vBoard / (uTile * 0.23) + vec2(uTime * 0.011, -uTime * 0.008)).g;
  float wave = 0.5 + 0.5 * sin(uTime * 1.1 - land * 18.0);
  float foam = band * smoothstep(0.38, 0.62, n * 0.8 + wave * 0.35);
  col = mix(col, uFoam, clamp(foam * 0.8 + band * 0.12, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

// ---- Textures --------------------------------------------------------------------------------------

const textures = new Map<string, Promise<THREE.Texture | null>>();

function loadTexture(url: string): Promise<THREE.Texture | null> {
  let p = textures.get(url);
  if (!p) {
    p = new THREE.TextureLoader().loadAsync(url).then(
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      },
      () => null,
    );
    textures.set(url, p);
  }
  return p;
}

/** Average colour of a painted tile (its opaque pixels), for the tile's sides. */
function averageColour(t: THREE.Texture | null, fallback: string): THREE.Color {
  const img = t?.image as CanvasImageSource | undefined;
  if (!img) return new THREE.Color(fallback);
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return new THREE.Color(fallback);
  g.drawImage(img, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue;
    r += d[i];
    gg += d[i + 1];
    b += d[i + 2];
    n++;
  }
  if (!n) return new THREE.Color(fallback);
  return new THREE.Color().setRGB(r / n / 255, gg / n / 255, b / n / 255, THREE.SRGBColorSpace);
}

interface Events {
  status: (s: TerrainStatus) => void;
}

class TerrainScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 10, 1e5);
  private readonly frame3 = new BoardFrame();
  /** Everything in board model space (board units), placed on the board's frame each frame. */
  private readonly world = new THREE.Group();
  private readonly island = new THREE.Group();
  private readonly hemi = new THREE.HemisphereLight(0xfff4e2, 0x6b5a44, 1.45);
  private readonly sun = new THREE.DirectionalLight(0xfff0d8, 2.0);
  private readonly sunDir = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly tileGeo = tileGeometry(TERRAIN.bevel / (SIZE * TILE_GAP), TERRAIN.tile / (SIZE * TILE_GAP));
  private readonly owned: { dispose(): void }[] = [this.tileGeo];
  private water: THREE.Mesh | null = null;
  private waterMat: THREE.ShaderMaterial | null = null;
  private build = 0;
  private ready = false;
  private raf = 0;
  private disposed = false;
  private animate = false;
  private lastFrame = 0;
  private readonly slowFrames: number[] = [];
  private t0 = performance.now();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly view: RefObject<BoardView>,
    private readonly on: Events,
  ) {
    this.renderer = rendererFor(canvas);
    this.scene.add(this.world);
    this.world.add(this.island);
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.resize();
  }

  resize(): void {
    if (fitCamera(this.renderer, this.camera, this.canvas)) this.invalidate();
  }

  setAnimate(on: boolean): void {
    this.animate = on && !reducedMotion();
    this.slowFrames.length = 0;
    this.invalidate();
  }

  /** (Re)build the island for these hexes; reports 'ready' once its art has loaded and drawn. */
  async setBoard(hexes: readonly TerrainHex[], ring: readonly { q: number; r: number }[]): Promise<void> {
    const build = ++this.build;
    const cell = (q: number, r: number): Cell => hexToPixel(q, r, SIZE);
    const landHexes = hexes.filter((h) => !WATER.has(h.terrain));
    const land = landHexes.map((h) => cell(h.q, h.r));
    const shallow = [...hexes.filter((h) => WATER.has(h.terrain)).map((h) => cell(h.q, h.r)), ...ring.map((h) => cell(h.q, h.r))];
    const kinds = [...new Set(landHexes.map((h) => h.terrain))];
    const [arts, sea] = await Promise.all([
      Promise.all(kinds.map((k) => loadTexture(art2dUrl('terrain', k)))),
      loadTexture(art2dUrl('terrain', 'sea')),
    ]);
    if (this.disposed || build !== this.build) return;
    this.clearIsland();
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    // Land tiles: painted top, sides in the art's own (darkened) colour.
    const tops = new Map<string, THREE.MeshLambertMaterial>();
    const sides = new Map<string, THREE.MeshLambertMaterial>();
    kinds.forEach((k, i) => {
      const t = arts[i];
      if (t) t.anisotropy = maxAniso;
      const side = new THREE.MeshLambertMaterial({ color: averageColour(t, TERRAIN_COLORS[k] ?? '#9c8b6a').multiplyScalar(0.62) });
      sides.set(k, side);
      this.owned.push(side);
    });
    const topFor = (k: string, bright: number) => {
      const key = `${k}|${bright.toFixed(3)}`;
      let m = tops.get(key);
      if (!m) {
        const t = arts[kinds.indexOf(k)];
        m = t ? new THREE.MeshLambertMaterial({ map: t }) : new THREE.MeshLambertMaterial({ color: TERRAIN_COLORS[k] ?? '#9c8b6a' });
        m.color.multiplyScalar(bright);
        tops.set(key, m);
        this.owned.push(m);
      }
      return m;
    };
    const R = SIZE * TILE_GAP;
    for (const h of landHexes) {
      const c = cell(h.q, h.r);
      // As the 2D tiles: a slight brightness per tile, and some mirrored (HexTile).
      const bright = 0.96 + (Math.abs(h.q * 13 + h.r * 7) % 7) * 0.012;
      const flip = Math.abs(h.q * 5 + h.r * 3) % 3 === 0;
      const tile = new THREE.Mesh(this.tileGeo, [topFor(h.terrain, bright), sides.get(h.terrain)!]);
      tile.position.set(c.x, 0, c.y);
      tile.scale.set(flip ? -R : R, R, R);
      tile.receiveShadow = true;
      this.island.add(tile);
    }

    // Sand bed under the island (shows in the seams and as the island's low cliffs).
    const bedGeo = bedGeometry(land, TERRAIN.bed, TERRAIN.sea - SIZE * 0.2);
    const bedMat = new THREE.MeshLambertMaterial({ color: '#CDB27C' });
    this.owned.push(bedGeo, bedMat);
    const bed = new THREE.Mesh(bedGeo, bedMat);
    bed.receiveShadow = true;
    this.island.add(bed);

    // Water: one large plane at the sea level with the shallows / surf mask.
    const mask = waterMask(land, shallow);
    const maskTex = new THREE.DataTexture(mask.data, mask.w, mask.h, THREE.RGBAFormat);
    maskTex.flipY = false;
    maskTex.magFilter = THREE.LinearFilter;
    maskTex.minFilter = THREE.LinearFilter;
    maskTex.wrapS = maskTex.wrapT = THREE.ClampToEdgeWrapping;
    maskTex.needsUpdate = true;
    if (sea) {
      sea.wrapS = sea.wrapT = THREE.RepeatWrapping;
      sea.anisotropy = maxAniso;
    }
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uSea: { value: sea ?? new THREE.DataTexture(new Uint8Array([45, 110, 155, 255]), 1, 1) },
        uMask: { value: maskTex },
        uRect: { value: rectVec(mask.rect) },
        uTime: { value: 0 },
        uTile: { value: SIZE * 8.4 },
        uShallow: { value: new THREE.Color('#7fd6cf') },
        uFoam: { value: new THREE.Color('#f4f7ee') },
      },
    });
    const span = Math.max(mask.rect.w, mask.rect.h) + SIZE * 80;
    const waterGeo = new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2);
    waterGeo.translate(mask.rect.x + mask.rect.w / 2, TERRAIN.sea, mask.rect.y + mask.rect.h / 2);
    this.owned.push(maskTex, this.waterMat, waterGeo);
    this.water = new THREE.Mesh(waterGeo, this.waterMat);
    this.water.renderOrder = -1;
    this.island.add(this.water);

    this.invalidate();
    if (!this.ready) {
      this.ready = true;
      // Shown once drawn: the SVG drops its own tiles in the same frame.
      requestAnimationFrame(() => !this.disposed && this.on.status('ready'));
    }
  }

  private clearIsland(): void {
    for (const o of [...this.island.children]) this.island.remove(o);
    for (const d of this.owned.splice(1)) d.dispose();
    this.water = null;
    this.waterMat = null;
  }

  invalidate(): void {
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    if (this.animate) {
      // Ambient motion at ~30 fps; a device that cannot keep up asks for calm water (Board).
      if (now - this.lastFrame < FRAME_MS - 2) {
        this.invalidate();
        return;
      }
      if (this.lastFrame && document.visibilityState === 'visible') this.watchSpeed(now - this.lastFrame);
      this.lastFrame = now;
    }
    this.render(now);
    if (this.animate) this.invalidate();
  };

  private watchSpeed(dt: number): void {
    this.slowFrames.push(dt);
    if (this.slowFrames.length < 90) return;
    const sorted = [...this.slowFrames].sort((a, b) => a - b);
    this.slowFrames.length = 0;
    if (sorted[Math.floor(sorted.length / 2)] > SLOW_MS) this.on.status('slow');
  }

  private render(now: number): void {
    const v = this.view.current;
    if (!v || !v.w || !this.canvas.clientWidth) return;
    const f = this.frame3;
    f.update(v);
    f.place(this.world);
    this.hemi.position.copy(f.n);
    const centre = f.point(v, v.ext.x + v.ext.w / 2, v.ext.y + v.ext.h / 2, this.v);
    const sunDir = this.sunDir.copy(SUN).applyQuaternion(f.q);
    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).addScaledVector(sunDir, 1000);
    this.sun.target.updateMatrixWorld();
    if (this.waterMat) this.waterMat.uniforms.uTime.value = this.animate ? (now - this.t0) / 1000 : 0;
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.clearIsland();
    this.tileGeo.dispose();
    releaseRenderer(this.canvas);
  }
}

function rectVec(r: MaskRect): THREE.Vector4 {
  return new THREE.Vector4(r.x, r.y, r.w, r.h);
}

export default function Terrain3D({ hexes, ring, view, animate = false, onStatus }: Terrain3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<TerrainScene | null>(null);
  const viewRef = useRef<BoardView>(view);
  viewRef.current = view;
  const latest = useRef({ onStatus, animate });
  latest.current = { onStatus, animate };
  // The island changes only with the map (a hex's terrain: Tidelands mist turning into land).
  const sig = JSON.stringify([hexes.map((h) => [h.q, h.r, h.terrain]), ring.map((h) => [h.q, h.r])]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let s: TerrainScene;
    let alive = true;
    const events: Events = { status: (st) => alive && latest.current.onStatus(st) };
    try {
      s = new TerrainScene(canvas, viewRef, events);
    } catch {
      latest.current.onStatus('failed');
      return;
    }
    sceneRef.current = s;
    s.setAnimate(latest.current.animate);
    const lost = (e: Event) => {
      e.preventDefault();
      events.status('failed');
    };
    canvas.addEventListener('webglcontextlost', lost);
    const ro = new ResizeObserver(() => s.resize());
    ro.observe(canvas);
    return () => {
      alive = false;
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      s.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const [hx, rg] = JSON.parse(sig) as [[number, number, string][], [number, number][]];
    sceneRef.current
      ?.setBoard(
        hx.map(([q, r, terrain]) => ({ q, r, terrain })),
        rg.map(([q, r]) => ({ q, r })),
      )
      .catch(() => latest.current.onStatus('failed'));
  }, [sig]);

  useEffect(() => {
    sceneRef.current?.invalidate();
  }, [view]);

  useEffect(() => {
    sceneRef.current?.setAnimate(animate);
  }, [animate]);

  return <canvas ref={canvasRef} className="board-terrain" aria-hidden="true" />;
}
