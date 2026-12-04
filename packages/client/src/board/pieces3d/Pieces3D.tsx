// The 3D board (PO 2026-12-03): the board itself stays the 2D SVG art, tilted and turned in
// perspective by a CSS transform (board/projection.ts); every piece standing on it is a real 3D
// model. The models are made with Forma (tools/forma: .forma scripts ->
// public/assets/models/*.glb) and drawn by three.js in ONE transparent WebGL canvas that Board
// places between the SVG tiles and the SVG highlights / click targets, so rings, badges and hints
// stay on top and every click still reaches the SVG.
//
// What to draw comes from the pieces themselves: each 2D piece component registers its 3D
// stand-in (model, ground point, owner...) with use3D (registry.tsx) and hides its 2D drawing
// once this layer reports 'ready'.
//
// Camera: a perspective camera in canvas pixels that reproduces the CSS perspective exactly (eye
// PERSPECTIVE px in front of the box centre), and the board plane is tilted / turned by the same
// rotation as the SVG layers, so a model stands exactly on its 2D spot whatever the view. Standing
// pieces are upright on the board, turned by YAW so they show two sides; flat pieces (roads, cogs)
// lie along their edge.
//
// Light (docs/research/3D_MAP_SURVEY.md, A3): the sun belongs to the board (from its upper left,
// like the light painted into the tile art and the 2D sprites' drop shadows), so it turns with the
// board; a weak fill from the viewer keeps the faces towards the camera readable. The pieces cast
// real shadows on the board plane (a see-through shadow catcher), on top of their soft contact blot.
//
// Display only: nothing here decides legality.
import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SIZE } from '../geom';
import { PLAYER_HEX, seatIndex } from '../../ui/colors';
import { boardToLocal, localTo3D, PERSPECTIVE, rotation, type BoardView } from '../projection';
import type { ModelName, Pieces3DStore, Registered } from './registry';

const deg = Math.PI / 180;
/** Standing pieces are turned this much on the board, so they show their front and +X end. */
const YAW = -35 * deg;
/** Ink outline (as the 2D art), in model units; parts thinner than OUTLINE_MIN get none. */
const OUTLINE = 0.011;
const OUTLINE_MIN = 0.035;
const INK = 0x3b2f2f;
/** Drop-in animation of a newly placed piece. */
const DROP_MS = 320;
/** Opacity of a hover preview, and of the pieces of everyone but the seat in focus. */
const GHOST_OPACITY = 0.55;
const FADED_OPACITY = 0.18;
/** The sun, in model space of the board (x right, y up from the board, z down the board): from the
 *  board's upper left and high up. */
const SUN = new THREE.Vector3(-0.6, 0.9, -0.5).normalize();
/** Darkness of the cast shadows on the board. */
const SHADOW_OPACITY = 0.38;
/** Loaded with the layer: what every game has on the board. The others load when first needed. */
const BASE_MODELS: ModelName[] = ['road', 'settlement', 'city', 'blocker'];

type PieceMaterial = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;

interface Template {
  root: THREE.Object3D;
  /** Footprint (model units, ground plane x / z) for the contact shadow. */
  w: number;
  d: number;
}

export type Pieces3DStatus = 'ready' | 'failed';

/** The board view (the canvas has the wrap's box). */
export type View3D = BoardView;

export interface Pieces3DProps {
  /** The pieces to draw (registered by the 2D piece components). */
  store: Pieces3DStore;
  /** The board's view (viewBox, pan / zoom, turn and tilt): every change redraws. */
  view: View3D;
  /** Fade every piece that does not belong to this player (hovering a seat). */
  focusOwner?: string | null;
  onStatus: (s: Pieces3DStatus) => void;
  /** The canvas class: "board-3d" (the pieces, under the highlights) or "board-3d-ghost" (hover previews, over them). */
  className?: string;
  /** Cast shadows on the board (the main layer; hover previews have none). */
  shadows?: boolean;
}

// ---- Models: loaded once each, shared by every board ------------------------------------------------

const models = new Map<ModelName, Promise<Template>>();

function loadModel(name: ModelName): Promise<Template> {
  let p = models.get(name);
  if (!p) {
    p = new GLTFLoader().loadAsync(`/assets/models/${name}.glb`).then((gltf) => {
      const root = addOutlines(gltf.scene);
      const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
      return { root, w: size.x, d: size.z };
    });
    p.catch(() => models.delete(name));
    models.set(name, p);
  }
  return p;
}

/**
 * Ink outline: each part gets a back-face hull, scaled about its own box centre so the rim is
 * about OUTLINE thick on every side.
 */
function addOutlines(root: THREE.Object3D): THREE.Object3D {
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, name: '__outline' });
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  for (const mesh of meshes) {
    const g = mesh.geometry;
    g.computeBoundingBox();
    const box = g.boundingBox!;
    const size = box.getSize(new THREE.Vector3());
    if (Math.min(size.x, size.y, size.z) < OUTLINE_MIN) continue;
    const c = box.getCenter(new THREE.Vector3());
    const hull = new THREE.Mesh(g, ink);
    hull.scale.set(1 + (2 * OUTLINE) / size.x, 1 + (2 * OUTLINE) / size.y, 1 + (2 * OUTLINE) / size.z);
    hull.position.set(c.x * (1 - hull.scale.x), c.y * (1 - hull.scale.y), c.z * (1 - hull.scale.z));
    mesh.add(hull);
  }
  return root;
}

/** Soft contact shadow (as the 2D sprites' drop shadow): a radial blot on the piece's ground. */
function shadowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  r.addColorStop(0, 'rgba(27, 21, 18, 0.42)');
  r.addColorStop(0.55, 'rgba(27, 21, 18, 0.2)');
  r.addColorStop(1, 'rgba(27, 21, 18, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const YAW_Q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, YAW);

// ---- One renderer per canvas (StrictMode mounts effects twice on the same canvas) ----------------

const renderers = new WeakMap<HTMLCanvasElement, THREE.WebGLRenderer>();

function rendererFor(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  let r = renderers.get(canvas);
  if (!r) {
    r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    r.setClearColor(0x000000, 0);
    renderers.set(canvas, r);
  }
  return r;
}

interface Placed {
  obj: THREE.Object3D;
  /** The registered piece as JSON: any change (settlement -> city, new owner) replaces the object. */
  sig: string;
  item: Registered;
  born: number;
}

interface Events {
  ready: () => void;
  failed: () => void;
}

class PieceScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** Canvas pixels: x right, y up (so a client y maps to -y), the viewer on +z; the eye where CSS puts it. */
  private readonly camera = new THREE.PerspectiveCamera(45, 1, 10, 1e5);
  private readonly placed = new Map<string, Placed>();
  /** When each registered piece (as it is now) first showed up: its drop-in starts then. */
  private readonly seen = new Map<string, { sig: string; t: number }>();
  private readonly mats = new Map<string, PieceMaterial>();
  private readonly templates = new Map<ModelName, Template>();
  private readonly loading = new Set<ModelName>();
  private readonly shadowTex = shadowTexture();
  private readonly shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private focus: string | null = null;
  private ready = false;
  private frame = 0;
  private disposed = false;
  private readonly q = new THREE.Quaternion();
  private readonly boardQ = new THREE.Quaternion();
  private readonly basis = new THREE.Matrix4();
  private readonly bx = new THREE.Vector3();
  private readonly by = new THREE.Vector3();
  private readonly bn = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly hsl = { h: 0, s: 0, l: 0 };
  private readonly hemi = new THREE.HemisphereLight(0xfff6e8, 0x5a4a3a, 1.5);
  private readonly sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  private readonly sunDir = new THREE.Vector3();
  /** Shadow catcher on the board plane (main layer only). */
  private readonly catcher: THREE.Mesh | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly view: RefObject<View3D>,
    private readonly store: Pieces3DStore,
    private readonly on: Events,
    private readonly shadows: boolean,
  ) {
    this.renderer = rendererFor(canvas);
    this.scene.add(this.hemi);
    this.scene.add(this.sun, this.sun.target);
    // Weak fill from the viewer (fixed on screen), so the faces turned to the camera never go dark.
    const fill = new THREE.DirectionalLight(0xfff6ea, 0.8);
    fill.position.set(-0.3, 0.45, 1);
    this.scene.add(fill);
    if (shadows) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      this.sun.shadow.bias = -0.0004;
      const catcher = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.ShadowMaterial({ opacity: SHADOW_OPACITY, depthWrite: false }),
      );
      catcher.receiveShadow = true;
      catcher.renderOrder = -2;
      this.catcher = catcher;
      this.scene.add(catcher);
    }
    this.resize();
    for (const m of BASE_MODELS) this.request(m);
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    // CSS perspective: the eye PERSPECTIVE px in front of the box centre, looking straight in.
    this.camera.fov = (2 * Math.atan(h / 2 / PERSPECTIVE)) / deg;
    this.camera.aspect = w / h;
    this.camera.near = PERSPECTIVE * 0.02;
    this.camera.far = PERSPECTIVE * 20;
    this.camera.position.set(w / 2, -h / 2, PERSPECTIVE);
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private request(model: ModelName): void {
    if (this.templates.has(model) || this.loading.has(model)) return;
    this.loading.add(model);
    loadModel(model).then(
      (t) => {
        if (this.disposed) return;
        this.loading.delete(model);
        this.templates.set(model, t);
        this.sync();
      },
      () => !this.disposed && this.on.failed(),
    );
  }

  /**
   * One copy of a source material per owner and tone ("" / ruin / ghost): the seat colour on
   * "player", shared by all that owner's pieces. Key: owner|tone|name.
   */
  private material(owner: string, tone: string, src: THREE.Material): PieceMaterial {
    const key = `${owner}|${tone}|${src.name}`;
    let m = this.mats.get(key);
    if (!m) {
      m = (src as PieceMaterial).clone();
      if (src.name === 'player') m.color.set(PLAYER_HEX[`p${seatIndex(owner)}`] ?? '#6b5b4e');
      if (m instanceof THREE.MeshStandardMaterial) m.metalness = 0;
      // Highlands ruin: as the 2D piece's filter, saturate(0.35) brightness(0.8).
      if (tone === 'ruin' && src.name !== '__outline') {
        m.color.getHSL(this.hsl);
        m.color.setHSL(this.hsl.h, this.hsl.s * 0.35, this.hsl.l * 0.8);
      }
      this.fade(key, m);
      this.mats.set(key, m);
    }
    return m;
  }

  private shadowMaterial(owner: string, tone: string): PieceMaterial {
    const key = `${owner}|${tone}|__shadow`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, name: '__shadow' });
      this.fade(key, m);
      this.mats.set(key, m);
    }
    return m;
  }

  private fade(key: string, m: PieceMaterial): void {
    const [owner, tone] = key.split('|');
    const faded = this.focus !== null && !!owner && owner !== this.focus;
    const opacity = (tone === 'ghost' ? GHOST_OPACITY : 1) * (faded ? FADED_OPACITY : 1);
    const transparent = m.name === '__shadow' || opacity < 1;
    if (m.transparent !== transparent) m.needsUpdate = true;
    m.transparent = transparent;
    m.opacity = opacity;
    m.depthWrite = !transparent;
  }

  setFocus(owner: string | null): void {
    this.focus = owner;
    for (const [key, m] of this.mats) this.fade(key, m);
    this.invalidate();
  }

  private make(t: Template, it: Registered): THREE.Object3D {
    const owner = it.owner ?? '';
    const tone = it.ghost ? 'ghost' : it.ruin ? 'ruin' : '';
    const holder = new THREE.Group();
    const obj = t.root.clone(true);
    // Variants: parts named only_<tag> belong to one tag (warden rank, warship).
    const drop: THREE.Object3D[] = [];
    obj.traverse((o) => o.name.startsWith('only_') && o.name.slice(5) !== it.tag && drop.push(o));
    for (const o of drop) o.removeFromParent();
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = this.material(owner, tone, mesh.material as THREE.Material);
      // Solid parts cast shadows (not the ink outline hulls, not the see-through previews).
      mesh.castShadow = this.shadows && !it.ghost && (mesh.material as THREE.Material).name !== '__outline';
    });
    if (it.shadow !== false) {
      // Contact shadow on the piece's own ground, a little larger than its footprint.
      const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMaterial(owner, tone));
      shadow.scale.set(t.w * 1.45, 1, t.d * 1.9);
      shadow.position.set(0.012, 0.001, -0.01);
      shadow.renderOrder = -1;
      holder.add(shadow);
    }
    holder.add(obj);
    return holder;
  }

  /** Bring the scene in line with the registered pieces (new ones drop in once the layer shows). */
  sync(): void {
    if (this.disposed) return;
    const items = this.store.items;
    const now = performance.now();
    for (const [key, pl] of this.placed) {
      const it = items.get(key);
      if (!it || JSON.stringify(it) !== pl.sig) {
        this.scene.remove(pl.obj);
        this.placed.delete(key);
      }
    }
    for (const key of this.seen.keys()) if (!items.has(key)) this.seen.delete(key);
    let waiting = false;
    let count = 0;
    for (const [key, it] of items) {
      const sig = JSON.stringify(it);
      let s = this.seen.get(key);
      if (!s || s.sig !== sig) {
        s = { sig, t: this.ready && !it.ghost && !reducedMotion() ? now : -Infinity };
        this.seen.set(key, s);
      }
      if (!it.ghost) count++;
      if (this.placed.has(key)) continue;
      const t = this.templates.get(it.model);
      if (!t) {
        this.request(it.model);
        waiting = true;
        continue;
      }
      const obj = this.make(t, it);
      this.scene.add(obj);
      this.placed.set(key, { obj, sig, item: it, born: s.t });
    }
    this.canvas.dataset.pieces = String(count);
    // Show once everything registered so far can be drawn (the 2D twins hide then).
    if (!waiting && !this.ready) {
      this.ready = true;
      this.on.ready();
    }
    this.invalidate();
  }

  invalidate(): void {
    if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.frame = 0;
    if (this.render(now)) this.invalidate();
  };

  /** Re-anchors every piece on the current board view and draws; true while pieces still drop. */
  private render(now: number): boolean {
    const v = this.view.current;
    if (!v || !v.w || !this.canvas.clientWidth) return false;
    const { w, h } = v;
    // The board's axes in three.js space (CSS y down -> three.js y up): x, y (down the board) and
    // the normal towards the viewer. A model stands with +Y on the normal and its front (+Z) facing
    // down the board.
    const r = rotation(v.spin, v.tilt);
    this.bx.set(r[0], -r[3], r[6]);
    this.by.set(r[1], -r[4], r[7]);
    this.bn.set(r[2], -r[5], r[8]);
    this.boardQ.setFromRotationMatrix(this.basis.makeBasis(this.bx, this.bn, this.by));
    const k = Math.min(v.bw / v.ext.w, v.bh / v.ext.h) * v.tf.s * v.zoom; // px per board unit on the plane
    const scale = SIZE * k;
    this.placeLights(v, w, h, k);
    let moving = false;
    for (const pl of this.placed.values()) {
      const it = pl.item;
      const [u, ww] = boardToLocal(v, it.x, it.y);
      const [X, Y, Z] = localTo3D(v, u, ww);
      const t = (now - pl.born) / DROP_MS;
      let lift = 0;
      if (t < 1) {
        // Falls from above and lands with a small bounce (easeOutBack).
        const e = Math.max(0, t) - 1;
        lift = -(2.6 * e ** 3 + 1.6 * e ** 2) * scale;
        moving = true;
      }
      const o = pl.obj;
      o.quaternion.copy(this.boardQ).multiply(it.flat ? this.q.setFromAxisAngle(Y_AXIS, -(it.angle ?? 0) * deg) : YAW_Q);
      o.scale.setScalar(scale);
      o.position.set(w / 2 + X, -(h / 2 + Y), Z).addScaledVector(this.bn, lift);
      if (it.at) {
        // Model units (Z up, -Y to the viewer) -> three.js model space (Y up, +Z to the viewer).
        o.position.add(this.v.set(it.at[0], it.at[2], -it.at[1]).applyQuaternion(o.quaternion).multiplyScalar(scale));
      }
    }
    this.renderer.render(this.scene, this.camera);
    return moving;
  }

  /**
   * The sun and the shadow catcher follow the board: the sun shines from SUN (board space) onto the
   * board's centre, its shadow camera covers the whole board extent.
   */
  private placeLights(v: View3D, w: number, h: number, k: number): void {
    this.hemi.position.copy(this.bn);
    const cx = v.ext.x + v.ext.w / 2;
    const cy = v.ext.y + v.ext.h / 2;
    const [u, ww] = boardToLocal(v, cx, cy);
    const [X, Y, Z] = localTo3D(v, u, ww);
    const centre = this.v.set(w / 2 + X, -(h / 2 + Y), Z);
    const radius = 0.5 * Math.hypot(v.ext.w, v.ext.h) * k;
    const sunDir = this.sunDir.copy(SUN).applyQuaternion(this.boardQ);
    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).addScaledVector(sunDir, radius * 2);
    this.sun.target.updateMatrixWorld();
    if (!this.catcher) return;
    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = radius * 0.2;
    cam.far = radius * 4;
    cam.updateProjectionMatrix();
    this.sun.shadow.normalBias = SIZE * k * 0.004;
    this.catcher.position.copy(centre);
    this.catcher.quaternion.copy(this.boardQ);
    this.catcher.scale.setScalar(radius * 2.4);
  }

  dispose(): void {
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    // Template geometries are shared and cached: only this scene's own resources go.
    for (const m of this.mats.values()) m.dispose();
    this.mats.clear();
    this.shadowTex.dispose();
    this.shadowGeo.dispose();
    if (this.catcher) {
      this.catcher.geometry.dispose();
      (this.catcher.material as THREE.Material).dispose();
    }
    this.sun.shadow.map?.dispose();
    this.placed.clear();
    this.renderer.renderLists.dispose();
    // Once the canvas has really left the page (not a StrictMode remount), free the GPU context.
    const canvas = this.canvas;
    const renderer = this.renderer;
    setTimeout(() => {
      if (canvas.isConnected) return;
      renderer.dispose();
      renderer.forceContextLoss();
      renderers.delete(canvas);
    }, 0);
  }
}

export default function Pieces3D({ store, view, focusOwner, onStatus, className = 'board-3d', shadows = false }: Pieces3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<PieceScene | null>(null);
  const viewRef = useRef<View3D>(view);
  viewRef.current = view;
  const latest = useRef({ focusOwner, onStatus });
  latest.current = { focusOwner, onStatus };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let s: PieceScene;
    let alive = true;
    const events: Events = {
      ready: () => alive && latest.current.onStatus('ready'),
      failed: () => alive && latest.current.onStatus('failed'),
    };
    try {
      s = new PieceScene(canvas, viewRef, store, events, shadows);
    } catch {
      latest.current.onStatus('failed');
      return;
    }
    sceneRef.current = s;
    s.setFocus(latest.current.focusOwner ?? null);
    const unsubscribe = store.subscribe(() => s.sync());
    s.sync();
    const lost = (e: Event) => {
      e.preventDefault();
      events.failed();
    };
    canvas.addEventListener('webglcontextlost', lost);
    const ro = new ResizeObserver(() => s.resize());
    ro.observe(canvas);
    return () => {
      alive = false;
      unsubscribe();
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      s.dispose();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  useEffect(() => {
    sceneRef.current?.invalidate();
  }, [view]);

  useEffect(() => {
    sceneRef.current?.setFocus(focusOwner ?? null);
  }, [focusOwner]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
