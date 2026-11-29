import { useEffect, useState, type PointerEvent } from 'react';

/** How long a tapped tip stays open on a touch screen. */
const TAP_TIP_MS = 2500;

/**
 * Touch screens have no hover, so hover tips are off there (CSS `(hover: hover) and (pointer: fine)`):
 * a hover tip made the first tap on a build button only show the tip and the second one build
 * (tablets wide enough for the desktop layout). A tap on a DISABLED control does nothing anyway,
 * so that tap opens the tip (why it is not possible) for a moment instead. Enabled controls act at
 * the first tap. Put `onPointerDown` on the wrapper and the class `tip-open` on it while `open`.
 */
export function useTapTip(disabled: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => setOpen(false), TAP_TIP_MS);
    const away = () => setOpen(false);
    // Any later tap (also on this control) closes it; added after the opening tap has finished.
    const add = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    return () => {
      clearTimeout(id);
      clearTimeout(add);
      window.removeEventListener('pointerdown', away);
    };
  }, [open]);
  useEffect(() => {
    if (!disabled) setOpen(false);
  }, [disabled]);
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' && disabled) setOpen(true);
  };
  return { open, onPointerDown };
}
