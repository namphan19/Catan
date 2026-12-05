// Player display names and portraits for the shells. GameTable stays free of name state: it reads
// this context, falling back to "Người chơi N" when the shell has no custom name, and to the seat's
// default portrait (the one matching its emblem) when the shell has none.
import { createContext, useContext, type ReactNode } from 'react';
import type { PlayerId } from '@hexgame/engine';
import type { AvatarId } from '../net/protocol';
import { defaultAvatar } from '../ui/Avatar';
import { seatIndex } from '../ui/colors';
import { useI18n } from '../i18n';

const NamesCtx = createContext<Record<string, string>>({});
const AvatarsCtx = createContext<Record<string, AvatarId | undefined>>({});
const BotsCtx = createContext<readonly string[]>([]);

export function NamesProvider({
  names,
  avatars = {},
  bots = [],
  children,
}: {
  names: Record<string, string>;
  /** Portrait per seat (online rooms); seats missing here use their default portrait. */
  avatars?: Record<string, AvatarId | undefined>;
  /** Seats played by a bot of the room or game (not a human's away-autopilot): their personality is shown. */
  bots?: readonly string[];
  children: ReactNode;
}) {
  return (
    <NamesCtx.Provider value={names}>
      <AvatarsCtx.Provider value={avatars}>
        <BotsCtx.Provider value={bots}>{children}</BotsCtx.Provider>
      </AvatarsCtx.Provider>
    </NamesCtx.Provider>
  );
}

/** Whether a seat is a bot (see NamesProvider `bots`). */
export function useIsBot(): (id: PlayerId) => boolean {
  const bots = useContext(BotsCtx);
  return (id: PlayerId) => bots.includes(id);
}

/** Returns a resolver id -> display name (never changes identity between renders). */
export function useName(): (id: PlayerId) => string {
  const names = useContext(NamesCtx);
  const { t } = useI18n();
  return (id: PlayerId) => names[id] ?? t('player', { n: seatIndex(id) });
}

/** Returns a resolver id -> portrait. */
export function useAvatar(): (id: PlayerId) => AvatarId {
  const avatars = useContext(AvatarsCtx);
  return (id: PlayerId) => avatars[id] ?? defaultAvatar(id);
}
