// What every WebGL layer of the 3D board shares (the pieces, the hover previews, the terrain): one
// renderer per canvas, a camera that reproduces the CSS perspective of the tilted SVG layers
// exactly, and the board's frame in three.js space, so each layer draws on the very spot the SVG
// draws (see projection.ts for the spaces).
//
// Three.js space: canvas pixels, x right, y up (a client y maps to -y), the viewer on +z, the eye
// PERSPECTIVE px in front of the canvas centre. Board model space: x right along the board, y up
// from the board, z down the board (board y), in board units (SIZE = one hex radius).
import * as THREE from 'three';
import { boardToLocal, fitOf, localTo3D, PERSPECTIVE, rotation, type BoardView } from '../projection';

const deg = Math.PI / 180;

// ---- One renderer per canvas (StrictMode mounts effects twice on the same canvas) ----------------

const renderers = new WeakMap<HTMLCanvasElement, THREE.WebGLRenderer>();

export function rendererFor(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  let r = renderers.get(canvas);
  if (!r) {
    r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    r.setClearColor(0x000000, 0);
    renderers.set(canvas, r);
  }
  return r;
}

/** Once the canvas has really left the page (not a StrictMode remount), free its GPU context. */
export function releaseRenderer(canvas: HTMLCanvasElement): void {
  const renderer = renderers.get(canvas);
  if (!renderer) return;
  renderer.renderLists.dispose();
  setTimeout(() => {
    if (canvas.isConnected) return;
    renderer.dispose();
    renderer.forceContextLoss();
    renderers.delete(canvas);
  }, 0);
}

/** Size the renderer to its canvas and put the camera where the CSS perspective puts the eye. */
export function fitCamera(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, maxDpr = 2): boolean {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return false;
  renderer.setPixelRatio(Math.min(maxDpr, window.devicePixelRatio || 1));
  renderer.setSize(w, h, false);
  camera.fov = (2 * Math.atan(h / 2 / PERSPECTIVE)) / deg;
  camera.aspect = w / h;
  camera.near = PERSPECTIVE * 0.02;
  camera.far = PERSPECTIVE * 20;
  camera.position.set(w / 2, -h / 2, PERSPECTIVE);
  camera.updateProjectionMatrix();
  return true;
}

/**
 * The board plane in three.js space for one view: its axes, the rotation from board model space,
 * and the scale (px per board unit). Board model space -> three.js space is a similarity:
 * p = origin + k * q * (x, y, z).
 */
export class BoardFrame {
  /** Board x, board y (down the board) and the normal towards the viewer, in three.js space. */
  readonly x = new THREE.Vector3(1, 0, 0);
  readonly y = new THREE.Vector3(0, -1, 0);
  readonly n = new THREE.Vector3(0, 0, 1);
  /** Board model space -> three.js space. */
  readonly q = new THREE.Quaternion();
  /** Board point (0, 0) in three.js space. */
  readonly origin = new THREE.Vector3();
  /** Px per board unit on the plane. */
  k = 1;
  private readonly basis = new THREE.Matrix4();

  update(v: BoardView): void {
    const r = rotation(v.spin, v.tilt);
    // CSS y down -> three.js y up.
    this.x.set(r[0], -r[3], r[6]);
    this.y.set(r[1], -r[4], r[7]);
    this.n.set(r[2], -r[5], r[8]);
    this.q.setFromRotationMatrix(this.basis.makeBasis(this.x, this.n, this.y));
    this.k = fitOf(v).k * v.tf.s * v.zoom;
    this.point(v, 0, 0, this.origin);
  }

  /** Board point (board units) -> three.js space. */
  point(v: BoardView, x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
    const [u, w] = boardToLocal(v, x, y);
    const [X, Y, Z] = localTo3D(v, u, w);
    return out.set(v.w / 2 + X, -(v.h / 2 + Y), Z);
  }

  /** Place an object whose local space is board model space (board units). */
  place(o: THREE.Object3D): void {
    o.position.copy(this.origin);
    o.quaternion.copy(this.q);
    o.scale.setScalar(this.k);
  }
}

/** The sun of the 3D board, in board model space: from the board's upper left and high up (like
 *  the light painted into the tile art and the 2D sprites' drop shadows). */
export const SUN = new THREE.Vector3(-0.6, 0.9, -0.5).normalize();

export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
