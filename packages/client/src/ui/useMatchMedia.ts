import { useEffect, useState } from 'react';

/**
 * Where the expansion panel can be pinned beside the board (GameTable): desktops and tablets at least
 * 1000 x 600 (iPad landscape, iPad Pro either way). Not on phones (portrait or landscape) or narrow
 * portrait tablets: a column next to the board leaves the board, the top bar and the hand too little
 * room there (checked on screenshots), so the panel stays a drawer.
 */
export const PANEL_PIN_QUERY = '(min-width: 1000px) and (min-height: 600px)';

/** Live result of a CSS media query (re-renders when the window crosses it, e.g. on rotation). */
export function useMatchMedia(query: string): boolean {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}
