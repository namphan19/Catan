// The flat 2D board or the 3D board (PO 2026-12-03: the 2D board art tilted / turned in
// perspective with 3D models for every piece). Kept tiny and free of three.js so the board can
// read it without the 3D chunk.

const KEY = 'boschtan.pieces3d';
const DEFAULT = true;

/** `?pieces3d=0|1` in the URL wins (tests, screenshots), then the saved choice. */
export function readPieces3D(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('pieces3d');
    if (q === '0' || q === '1') return q === '1';
    const v = localStorage.getItem(KEY);
    return v === null ? DEFAULT : v === '1';
  } catch {
    return DEFAULT;
  }
}

export function writePieces3D(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* private mode: the choice just lasts this visit */
  }
}
