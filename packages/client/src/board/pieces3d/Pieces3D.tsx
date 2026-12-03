// 3D board pieces (PO 2026-12-03): the board itself stays the 2D SVG; only the pieces standing on
// it (roads, settlements, cities) are real 3D models. The models are made with Forma
// (tools/forma: .forma scripts -> public/assets/models/*.glb) and drawn by three.js in ONE
// transparent WebGL canvas that Board places between the SVG tiles and the SVG highlights /
// click targets, so rings and hints stay on top and every click still reaches the SVG.
//
// View: like the 2D sprites they replace (art2d/piece/*.webp), every building is seen from the
// same true orthographic 3/4 view (no shear: the models keep their exact, symmetric shape), drawn
// with its footprint centre on the 2D anchor point. A road is the 2D road bar made solid: seen
// from the front and above, then turned in the screen plane to lie exactly along its board edge.
// The camera works in canvas pixels; each frame every piece is re-anchored from the board <g>'s
// screen matrix (pan, zoom and fit of the SVG), so the 3D pieces follow the 2D board exactly.
//
// Display only: placements come from the engine's Pieces; nothing here decides legality.
import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { EdgeId, Graph, Pieces, VertexId } from '@hexgame/engine';
import { edgeGeom, SIZE, vertexPos } from '../geom';
import { PLAYER_HEX, seatIndex } from '../../ui/colors';

const deg = Math.PI / 180;
/** Buildings: camera height above the horizon and turn of the model (shows its front and +X end). */
const ELEV = 30 * deg;
const YAW = -35 * deg;
/** Roads: seen more from above, like the flat 2D bar, with a sliver of their side. */
const ROAD_ELEV = 62 * deg;
/** Ink outline (as the 2D art), in model units; parts thinner than OUTLINE_MIN get none. */
const OUTLINE = 0.011;
const OUTLINE_MIN = 0.035;
const INK = 0x3b2f2f;
/** Drop-in animation of a newly placed piece. */
const DROP_MS = 320;
/** View depth: buildings always in front of roads (as the 2D layer draws them), lower = nearer. */
const BUILDING_Z = 200_000;
const Z_PER_PX = 10;

const MODELS = ['road', 'settlement', 'city'] as const;
type ModelName = (typeof MODELS)[number];
type PieceMaterial = THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;

/** Model scale on the board (model units are hex radii): the 2D sprites' size. */
const SCALE: Record<ModelName, number> = { road: 1, settlement: 1, city: 1 };

interface Template {
  root: THREE.Object3D;
  /** Footprint (model units, ground plane x / z) for the contact shadow. */
  w: number;
  d: number;
}
type Templates = Record<ModelName, Template>;

export type Pieces3DStatus = 'ready' | 'failed';

export interface Pieces3DProps {
  pieces: Pieces;
  graph: Graph;
  /** The board's transformed <g>: its screen matrix maps board units to client pixels. */
  boardG: RefObject<SVGGElement>;
  /** Changes whenever the board view moves (pan / zoom): triggers a redraw. */
  view: unknown;
  /** Fade every piece that does not belong to this player (hovering a seat). */
  focusOwner?: string | null;
  onStatus: (s: Pieces3DStatus) => void;
}

// ---- Models: loaded once, shared by every board ---------------------------------------------------

let modelsPromise: Promise<Templates> | null = null;

function loadModels(): Promise<Templates> {
  if (!modelsPromise) {
    const loader = new GLTFLoader();
    modelsPromise = Promise.all(MODELS.map((n) => loader.loadAsync(`/assets/models/${n}.glb`))).then((gltfs) => {
      const out = {} as Templates;
      MODELS.forEach((n, i) => {
        const root = addOutlines(gltfs[i]!.scene);
        const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
        out[n] = { root, w: size.x, d: size.z };
      });
      return out;
    });
    modelsPromise.catch(() => (modelsPromise = null));
  }
  return modelsPromise;
}

/**
 * Ink outline: each part gets a back-face hull, scaled about its own box centre so the rim is
 * about OUTLINE thick on every side (the parts are box-like prisms).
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
  r.addColorStop(0, 'rgba(27, 21, 18, 0.55)');
  r.addColorStop(0.55, 'rgba(27, 21, 18, 0.3)');
  r.addColorStop(1, 'rgba(27, 21, 18, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The model of a building kind; ruins (Highlands) and unknown kinds stay 2D. */
function buildingModel(kind: string): ModelName | null {
  return kind === 'settlement' || kind === 'city' ? kind : null;
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Fixed orientation of a building in view space: turned by YAW, then tilted towards the viewer. */
const BUILDING_Q = new THREE.Quaternion()
  .setFromAxisAngle(new THREE.Vector3(1, 0, 0), ELEV)
  .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), YAW));
const ROAD_TILT_Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), ROAD_ELEV);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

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
  /** owner|model: a change (settlement -> city, new owner) replaces the object. */
  sig: string;
  model: ModelName;
  /** Anchor on the board (board units) and, for roads, the edge's angle (degrees, y down). */
  x: number;
  y: number;
  angle: number;
  born: number;
}

class PieceScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** Canvas pixels: x right, y up (so a client y maps to -y), the viewer on +z. */
  private readonly camera = new THREE.OrthographicCamera(0, 1, 0, -1, -1e7, 1e7);
  private readonly placed = new Map<string, Placed>();
  private readonly mats = new Map<string, PieceMaterial>();
  private readonly shadowTex = shadowTexture();
  private readonly shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private templates: Templates | null = null;
  private focus: string | null = null;
  private frame = 0;
  private disposed = false;
  private readonly q = new THREE.Quaternion();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly boardG: RefObject<SVGGElement>,
  ) {
    this.renderer = rendererFor(canvas);
    // Light fixed on screen, from the upper left and in front, like the painted sprites.
    this.scene.add(new THREE.HemisphereLight(0xfff6e8, 0x5a4a3a, 1.7));
    const sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
    sun.position.set(-0.55, 0.8, 0.7);
    this.scene.add(sun);
    this.resize();
  }

  setTemplates(t: Templates): void {
    this.templates = t;
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h, false);
    this.camera.right = w;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** One owner's copy of a material (seat colour on "player"), shared by their pieces. */
  private material(owner: string, src: THREE.Material): PieceMaterial {
    const key = `${owner}|${src.name}`;
    let m = this.mats.get(key);
    if (!m) {
      m = (src as PieceMaterial).clone();
      if (src.name === 'player') m.color.set(PLAYER_HEX[`p${seatIndex(owner)}`] ?? '#6b5b4e');
      if (m instanceof THREE.MeshStandardMaterial) m.metalness = 0;
      this.fade(owner, m);
      this.mats.set(key, m);
    }
    return m;
  }

  private shadowMaterial(owner: string): PieceMaterial {
    const key = `${owner}|__shadow`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, name: '__shadow' });
      this.fade(owner, m);
      this.mats.set(key, m);
    }
    return m;
  }

  private fade(owner: string, m: PieceMaterial): void {
    const faded = this.focus !== null && owner !== this.focus;
    const transparent = m.name === '__shadow' || faded;
    if (m.transparent !== transparent) m.needsUpdate = true;
    m.transparent = transparent;
    m.opacity = faded ? 0.18 : 1;
    m.depthWrite = !transparent;
  }

  setFocus(owner: string | null): void {
    this.focus = owner;
    for (const [key, m] of this.mats) this.fade(key.slice(0, key.indexOf('|')), m);
    this.invalidate();
  }

  private make(model: ModelName, owner: string): THREE.Object3D {
    const t = this.templates![model];
    const holder = new THREE.Group();
    const obj = t.root.clone(true);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.material = this.material(owner, mesh.material as THREE.Material);
    });
    // Contact shadow on the piece's own ground, a little larger than its footprint.
    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMaterial(owner));
    shadow.scale.set(t.w * 1.45, 1, t.d * 1.9);
    shadow.position.set(0.012, 0.001, -0.01);
    shadow.renderOrder = -1;
    holder.add(shadow, obj);
    return holder;
  }

  /** Bring the 3D pieces in line with the engine's pieces (new ones drop in when `animate`). */
  sync(pieces: Pieces, graph: Graph, animate: boolean): void {
    if (!this.templates) return;
    const now = animate && !reducedMotion() ? performance.now() : -Infinity;
    const want = new Map<string, Omit<Placed, 'obj' | 'born'> & { owner: string }>();
    for (const [e, owner] of Object.entries(pieces.roads)) {
      const g = edgeGeom(graph, e as EdgeId);
      // Same bar whichever way the edge was listed: keep the angle in (-90, 90].
      const angle = g.angle > 90 ? g.angle - 180 : g.angle <= -90 ? g.angle + 180 : g.angle;
      want.set(`r:${e}`, { sig: `${owner}|road`, model: 'road', owner, x: g.mid.x, y: g.mid.y, angle });
    }
    for (const [v, b] of Object.entries(pieces.buildings)) {
      const model = buildingModel(b.kind);
      if (!model) continue;
      const p = vertexPos(v as VertexId);
      want.set(`b:${v}`, { sig: `${b.owner}|${model}`, model, owner: b.owner, x: p.x, y: p.y, angle: 0 });
    }
    for (const [key, pl] of this.placed)
      if (want.get(key)?.sig !== pl.sig) {
        this.scene.remove(pl.obj);
        this.placed.delete(key);
      }
    for (const [key, w] of want) {
      if (this.placed.has(key)) continue;
      const obj = this.make(w.model, w.owner);
      this.scene.add(obj);
      this.placed.set(key, { obj, sig: w.sig, model: w.model, x: w.x, y: w.y, angle: w.angle, born: now });
    }
    this.canvas.dataset.pieces = String(this.placed.size);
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
    const m = this.boardG.current?.getScreenCTM();
    if (!m || !this.canvas.clientWidth) return false;
    const r = this.canvas.getBoundingClientRect();
    const k = m.a; // client px per board unit (the board is only ever scaled and moved)
    let moving = false;
    for (const pl of this.placed.values()) {
      const px = k * pl.x + m.e - r.left;
      const py = m.d * pl.y + m.f - r.top;
      const t = (now - pl.born) / DROP_MS;
      let lift = 0;
      if (t < 1) {
        // Falls from above and lands with a small bounce (easeOutBack).
        const u = Math.max(0, t) - 1;
        lift = -(2.6 * u ** 3 + 1.6 * u ** 2) * SIZE * k;
        moving = true;
      }
      const o = pl.obj;
      o.position.set(px, -py + lift, (pl.model === 'road' ? 0 : BUILDING_Z) + py * Z_PER_PX);
      o.scale.setScalar(SIZE * SCALE[pl.model] * k);
      if (pl.model === 'road') o.quaternion.copy(this.q.setFromAxisAngle(Z_AXIS, -pl.angle * deg)).multiply(ROAD_TILT_Q);
      else o.quaternion.copy(BUILDING_Q);
    }
    this.renderer.render(this.scene, this.camera);
    return moving;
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

export default function Pieces3D({ pieces, graph, boardG, view, focusOwner, onStatus }: Pieces3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<PieceScene | null>(null);
  const latest = useRef({ pieces, graph, focusOwner, onStatus });
  latest.current = { pieces, graph, focusOwner, onStatus };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let s: PieceScene;
    try {
      s = new PieceScene(canvas, boardG);
    } catch {
      latest.current.onStatus('failed');
      return;
    }
    sceneRef.current = s;
    let alive = true;
    loadModels()
      .then((t) => {
        if (!alive) return;
        s.setTemplates(t);
        s.setFocus(latest.current.focusOwner ?? null);
        s.sync(latest.current.pieces, latest.current.graph, false);
        latest.current.onStatus('ready');
      })
      .catch(() => alive && latest.current.onStatus('failed'));
    const lost = (e: Event) => {
      e.preventDefault();
      latest.current.onStatus('failed');
    };
    canvas.addEventListener('webglcontextlost', lost);
    const ro = new ResizeObserver(() => s.resize());
    ro.observe(canvas);
    const svg = boardG.current?.ownerSVGElement;
    if (svg) ro.observe(svg);
    return () => {
      alive = false;
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      s.dispose();
      sceneRef.current = null;
    };
  }, [boardG]);

  useEffect(() => {
    sceneRef.current?.sync(pieces, graph, true);
  }, [pieces, graph]);

  useEffect(() => {
    sceneRef.current?.invalidate();
  }, [view]);

  useEffect(() => {
    sceneRef.current?.setFocus(focusOwner ?? null);
  }, [focusOwner]);

  return <canvas ref={canvasRef} className="board-3d" aria-hidden="true" />;
}
