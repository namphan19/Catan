// Upright marks on the 3D board (docs/research/3D_MAP_SURVEY.md, A1). Number tokens, harbor
// medallions, badges and labels lie flat on the board, so turning the board would turn their text
// sideways or upside down (a 6 reads as a 9). Wrapped in upright(x, y), a mark is turned back by
// the board's spin about its own centre, then stretched along the screen's vertical against half
// of the tilt's foreshortening, so it always reads straight. The flat 2D board (spin = tilt = 0)
// gets no transform at all.
import { createContext, useContext } from 'react';

export interface Orient {
  /** Degrees: the board's turn (clockwise) and its tilt away from the viewer. */
  spin: number;
  tilt: number;
}

export const OrientContext = createContext<Orient>({ spin: 0, tilt: 0 });

/** Stretch along the screen's vertical for this tilt: 1 / sqrt(cos(tilt)) (half the foreshortening). */
export function uprightStretch(tilt: number): number {
  return 1 / Math.sqrt(Math.max(0.25, Math.cos((tilt * Math.PI) / 180)));
}

/** SVG transform that keeps a mark centred on (x, y) upright on the turned / tilted board. */
export function uprightTransform(o: Orient, x: number, y: number): string | undefined {
  if (!o.spin && !o.tilt) return undefined;
  const k = uprightStretch(o.tilt);
  return `translate(${x} ${y}) rotate(${(-o.spin).toFixed(3)}) scale(1 ${k.toFixed(4)}) translate(${-x} ${-y})`;
}

/** upright(x, y) for marks drawn in board coordinates. */
export function useUpright(): (x: number, y: number) => string | undefined {
  const o = useContext(OrientContext);
  return (x, y) => uprightTransform(o, x, y);
}

export function useOrient(): Orient {
  return useContext(OrientContext);
}
