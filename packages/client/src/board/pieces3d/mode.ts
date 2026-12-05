// The flat 2D board or the 3D board (PO 2026-12-03: the 2D board art tilted / turned in
// perspective with 3D models for every piece). Kept tiny and free of three.js so the board can
// read it without the 3D chunk.
import { useEffect, useState } from 'react';
import { SIZE } from '../geom';

const KEY = 'boschtan.pieces3d';

/** Phone screens (the media query of table/mobile.css). */
const PHONE = '(max-width: 640px), (max-height: 520px) and (max-width: 1000px)';

/**
 * 3D unless the player chose otherwise; phones start on the flat 2D board (PO 2026-12-05: the
 * tilted board is small and hard to tap on a phone). The 3D button on the board switches.
 */
function defaultPieces3D(): boolean {
  try {
    return !window.matchMedia?.(PHONE).matches;
  } catch {
    return true;
  }
}

/** `?pieces3d=0|1` in the URL wins (tests, screenshots), then the saved choice, then the screen. */
export function readPieces3D(): boolean {
  const DEFAULT = defaultPieces3D();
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

// ---- Detail of the 3D board (docs/research/3D_MAP_SURVEY.md: quality setting) ----------------------
// "full": the terrain board (Terrain3D: thick tiles, water, props, ambient motion); "lite": the 2D
// board art tilted under the 3D pieces (no terrain layer), for slow devices. Switched in the table's
// menu, remembered in localStorage; `?board3d=full|lite` in the URL wins.

export type Detail3D = 'full' | 'lite';
const DETAIL_KEY = 'boschtan.board3d';
const DETAIL_EVENT = 'boschtan-board3d';

export function readDetail3D(): Detail3D {
  try {
    const q = new URLSearchParams(window.location.search).get('board3d');
    if (q === 'full' || q === 'lite') return q;
    return localStorage.getItem(DETAIL_KEY) === 'lite' ? 'lite' : 'full';
  } catch {
    return 'full';
  }
}

export function writeDetail3D(d: Detail3D): void {
  try {
    localStorage.setItem(DETAIL_KEY, d);
  } catch {
    /* private mode: the choice just lasts this visit */
  }
  window.dispatchEvent(new CustomEvent(DETAIL_EVENT, { detail: d }));
}

/** The current detail, following changes made elsewhere on the page (the menu) or in another tab. */
export function useDetail3D(): Detail3D {
  const [d, setD] = useState<Detail3D>(readDetail3D);
  useEffect(() => {
    const on = (e: Event) => setD((e as CustomEvent<Detail3D>).detail ?? readDetail3D());
    const storage = (e: StorageEvent) => e.key === DETAIL_KEY && setD(readDetail3D());
    window.addEventListener(DETAIL_EVENT, on);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(DETAIL_EVENT, on);
      window.removeEventListener('storage', storage);
    };
  }, []);
  return d;
}

/** Water level of the terrain board (board units; the land tiles' tops are at 0). Ships sit on it. */
export const SEA_LEVEL = -SIZE * 0.13;
