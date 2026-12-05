// Online shell: owns the WebSocket connection and turns server messages into screen
// state. Screens: OnlineHome (create/join), Lobby (before start), and the GameTable fed
// by the server's redacted `state` (view + legal) and `events` — identical props to the
// hot-seat shell, only their source changes (docs/PROTOCOL.md).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Action, GameEvent, PlayerView } from '@hexgame/engine';
import { defaultStyle } from '@hexgame/engine';
import { Connection } from '../net/connection';
import type { AvatarId, BotLevel, ChatMessage, RoomInfo, RoomOptions, ServerMsg } from '../net/protocol';
import { AFK_BOT_LEVEL, CODE_RE } from '../net/protocol';
import { useErrorText } from '../net/errors';
import { useI18n } from '../i18n';
import { NamesProvider } from './names';
import { OnlineHome } from './OnlineHome';
import { Lobby } from './Lobby';
import { GameTable } from '../table/GameTable';
import type { OnlineIntent } from './HomeScreen';
import { Dialog } from '../ui/Dialog';
import { Button } from '../ui/Button';
import { ChatBubble } from './ChatBubble';

/** A seat was handed to its stand-in bot or taken back (server `afk` message). */
interface AfkNotice {
  id: number;
  name: string;
  afk: boolean;
}

export const NAME_KEY = 'boschtan.name';
export const ROOM_KEY = 'boschtan.room';

/** Forget the last room before an explicit "create room" (auto-rejoin is for reloads only). */
export function forgetStoredRoom(): void {
  try {
    localStorage.removeItem(ROOM_KEY);
  } catch {
    /* storage disabled */
  }
}

export interface OnlineShellProps {
  onHome: () => void;
  onLangToggle: () => void;
  /** From the home screen's online tab: create or join a room as soon as the connection is up. */
  intent?: OnlineIntent;
}

export function OnlineShell({ onHome, onLangToggle, intent }: OnlineShellProps) {
  const { t } = useI18n();
  const errText = useErrorText();

  const [name, setName] = useState<string>(() => localStorage.getItem(NAME_KEY) ?? '');
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [view, setView] = useState<PlayerView | null>(null);
  const [legal, setLegal] = useState<Action[]>([]);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [online, setOnline] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Popups for the other players' "a bot plays for me" / "I am back" switches, oldest first. */
  const [afkNotices, setAfkNotices] = useState<AfkNotice[]>([]);
  const afkSeq = useRef(0);
  /** Chat lines of the current room, oldest first. */
  const [chat, setChat] = useState<ChatMessage[]>([]);

  // Latest values for the connection callbacks (created once, closure-safe via refs).
  const nameRef = useRef(name);
  nameRef.current = name;
  const roomRef = useRef<RoomInfo | null>(room);
  roomRef.current = room;
  const errRef = useRef(errText);
  errRef.current = errText;

  const handleMessage = useCallback((msg: ServerMsg) => {
    switch (msg.type) {
      case 'welcome':
        break; // token already stored by the connection
      case 'room': {
        const info: RoomInfo = {
          code: msg.code,
          hostSeat: msg.hostSeat,
          playerCount: msg.playerCount,
          options: msg.options,
          seats: msg.seats,
          you: msg.you,
          started: msg.started,
          ...(msg.diceCheat ? { diceCheat: true } : {}),
        };
        setRoom(info);
        setNotice(null);
        if (info.you !== null) localStorage.setItem(ROOM_KEY, info.code);
        break;
      }
      case 'state': {
        setView(msg.view as PlayerView);
        setLegal(msg.legal as Action[]);
        break;
      }
      case 'events': {
        // The server sends only fresh events per action; GameTable keeps a cumulative feed.
        setEvents((prev) => [...prev, ...(msg.events as GameEvent[])]);
        break;
      }
      case 'chat': {
        const m = msg.message;
        setChat((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m].slice(-100)));
        break;
      }
      case 'chatHistory':
        // Authoritative recent history (join / reconnect): replaces what we had.
        setChat(msg.messages);
        break;
      case 'afk': {
        // My own switch needs no popup: the "a bot plays for you" banner shows it.
        if (msg.seat !== roomRef.current?.you)
          setAfkNotices((prev) => [...prev, { id: ++afkSeq.current, name: msg.name, afk: msg.afk }]);
        break;
      }
      case 'error': {
        const text = errRef.current(msg.code, msg.message);
        if (msg.code === 'NO_SUCH_ROOM') {
          // The room is gone (expired/deleted): forget it and show the home screen.
          localStorage.removeItem(ROOM_KEY);
          setRoom(null);
          setView(null);
          setNotice(text);
        } else if (roomRef.current?.started) {
          setErrors((prev) => [...prev, text]);
        } else {
          setNotice(text);
        }
        break;
      }
    }
  }, []);

  const clearGame = useCallback(() => {
    setView(null);
    setLegal([]);
    setEvents([]);
    setErrors([]);
    setAfkNotices([]);
    setChat([]);
  }, []);

  /** Final WebSocket close codes (no reconnect): 4001 KICKED clears the session and shows
   * the lobby home with a message; 4000 SEAT_TAKEN_OVER reports the takeover. */
  const handleClosed = useCallback((code: number) => {
    if (code === 4001) {
      localStorage.removeItem(ROOM_KEY);
      localStorage.removeItem('boschtan.sessionToken');
      setRoom(null);
      clearGame();
      setNotice(t('err_KICKED'));
    } else if (code === 4000) {
      setRoom(null);
      clearGame();
      setNotice(t('err_SEAT_TAKEN_OVER'));
    }
  }, [clearGame, t]);

  const connRef = useRef<Connection | null>(null);
  useEffect(() => {
    const conn = new Connection({
      getName: () => nameRef.current,
      getToken: () => localStorage.getItem('boschtan.sessionToken'),
      setToken: (token) => localStorage.setItem('boschtan.sessionToken', token),
      // Stored code so a reload or a drop rejoins automatically; cleared on leave.
      getRoom: () => roomRef.current?.code ?? localStorage.getItem(ROOM_KEY),
      onMessage: handleMessage,
      onStatus: setOnline,
      onClosed: handleClosed,
    });
    connRef.current = conn;
    conn.start();
    return () => {
      conn.stop();
      connRef.current = null;
    };
  }, [handleMessage, handleClosed]);

  const changeName = useCallback((n: string) => {
    setName(n);
    const trimmed = n.trim();
    if (trimmed) localStorage.setItem(NAME_KEY, trimmed);
    else localStorage.removeItem(NAME_KEY);
  }, []);

  const createRoom = useCallback(
    (playerCount: number, options?: RoomOptions) => {
      if (!nameRef.current.trim()) {
        setNotice(t('online_name_required'));
        return;
      }
      if (!online) {
        setNotice(t('net_offline'));
        return;
      }
      setNotice(null);
      clearGame();
      setRoom(null);
      // Repeat hello first: the first handshake may have been rejected for an empty name.
      connRef.current?.hello();
      connRef.current?.send({ type: 'createRoom', playerCount, ...(options ? { options } : {}) });
    },
    [clearGame, online, t],
  );

  const joinRoom = useCallback(
    (code: string) => {
      if (!nameRef.current.trim()) {
        setNotice(t('online_name_required'));
        return;
      }
      if (!online) {
        setNotice(t('net_offline'));
        return;
      }
      setNotice(null);
      clearGame();
      setRoom(null);
      connRef.current?.hello();
      connRef.current?.send({ type: 'joinRoom', code });
    },
    [clearGame, online, t],
  );

  // The home screen's online tab already chose: create / join once the connection is up.
  const [pending, setPending] = useState<OnlineIntent | null>(intent ?? null);
  useEffect(() => {
    if (!pending || !online) return;
    if (pending.kind === 'create') createRoom(pending.playerCount, pending.options);
    else joinRoom(pending.code);
    setPending(null);
  }, [pending, online, createRoom, joinRoom]);
  const [awaiting, setAwaiting] = useState(!!intent);
  useEffect(() => {
    if (room || notice) setAwaiting(false);
  }, [room, notice]);

  const leaveRoom = useCallback(() => {
    connRef.current?.send({ type: 'leaveRoom' });
    localStorage.removeItem(ROOM_KEY);
    setRoom(null);
    clearGame();
    onHome();
  }, [clearGame, onHome]);

  const setReady = useCallback((ready: boolean) => {
    connRef.current?.send({ type: 'setReady', ready });
  }, []);

  const startGame = useCallback(() => {
    connRef.current?.send({ type: 'startGame' });
  }, []);

  const kickSeat = useCallback((seat: string) => {
    connRef.current?.send({ type: 'kick', seat });
  }, []);

  const addBot = useCallback((level: BotLevel) => {
    connRef.current?.send({ type: 'addBot', level });
  }, []);

  /** Hand my seat to the stand-in bot while I am away (true), or take it back (false). */
  const setAfk = useCallback((afk: boolean) => {
    connRef.current?.send({ type: 'setAfk', afk });
  }, []);

  /** Lobby: pick my portrait (the server refuses one another seat already has). */
  const setAvatar = useCallback((avatar: AvatarId | null) => {
    connRef.current?.send({ type: 'setAvatar', avatar });
  }, []);

  const sendChat = useCallback((text: string) => {
    connRef.current?.send({ type: 'chat', text });
  }, []);

  const sendAction = useCallback((a: Action) => {
    // The server only accepts actions naming our own seat; legal actions from the server
    // already carry it, but be defensive for engine shapes without a player field.
    const withSeat = 'player' in a && a.player ? a : { ...a, player: roomRef.current?.you ?? undefined };
    connRef.current?.send({ type: 'action', action: withSeat });
  }, []);

  // Derived screen: room before start -> lobby; started -> game; none -> home.
  const screen = room ? (room.started ? 'game' : 'lobby') : 'home';

  const board = view?.board;
  const names = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    room?.seats.forEach((s) => {
      // A bot's personality (picked by the engine from the board and the seat) follows its name.
      const style = s.bot && board ? ` · ${t(`style_${defaultStyle({ board }, s.seat).id}`)}` : '';
      map[s.seat] = s.bot ? `🤖 ${s.name}${style}` : s.afk ? `${s.name} 🤖` : s.name;
    });
    return map;
  }, [room, board, t]);

  const avatars = useMemo<Record<string, AvatarId | undefined>>(() => {
    const map: Record<string, AvatarId | undefined> = {};
    room?.seats.forEach((s) => {
      map[s.seat] = s.avatar;
    });
    return map;
  }, [room]);

  // Seats played by the server: real bots and the stand-in bots of away players.
  const botSeats = useMemo(() => (room?.seats ?? []).filter((s) => s.bot || s.afk).map((s) => s.seat), [room]);
  const meAfk = !!room?.seats.find((s) => s.seat === room.you)?.afk;
  const gameOver = !!view?.winner;
  const botLevelName = t(`bot_${AFK_BOT_LEVEL}`);
  // While my stand-in plays I only watch: no legal actions reach the table (the server refuses them too).
  const noLegal = useMemo<Action[]>(() => [], []);
  const afkNotice = afkNotices[0];
  const dismissAfkNotice = () => setAfkNotices((prev) => prev.slice(1));

  return (
    <>
      {!online && (
        <div className="net-banner" role="status" aria-live="polite">
          {t('net_offline')}
        </div>
      )}
      {screen === 'home' && awaiting && (
        <main className="home net-connecting">
          <p className="hint" role="status">
            {t('hub_connecting')}
          </p>
          <Button variant="ghost" onClick={onHome}>
            {t('online_back')}
          </Button>
        </main>
      )}
      {screen === 'home' && !awaiting && (
        <OnlineHome
          name={name}
          onName={changeName}
          onCreate={createRoom}
          onJoin={joinRoom}
          online={online}
          onBack={onHome}
          onLangToggle={onLangToggle}
          notice={notice}
        />
      )}
      {screen === 'lobby' && room && (
        <Lobby
          room={room}
          onReady={setReady}
          onStart={startGame}
          onLeave={leaveRoom}
          onKick={kickSeat}
          onAddBot={addBot}
          onAvatar={setAvatar}
          chat={chat}
          onChat={sendChat}
          notice={notice}
          onLangToggle={onLangToggle}
        />
      )}
      {screen === 'game' && room && (
        <NamesProvider names={names} avatars={avatars}>
          <div className="shell">
            {/* The room code and the home button live in the game's single top bar. */}
            {view ? (
              <GameTable
                seatView
                barInfo={<span className="shell-viewing">{t('net_room', { code: room.code })}</span>}
                barActions={
                  <>
                    {meAfk ? (
                      <button type="button" className="btn btn-primary" onClick={() => setAfk(false)}>
                        {t('afk_back')}
                      </button>
                    ) : (
                      !gameOver && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          title={t('afk_goTitle', { level: botLevelName })}
                          onClick={() => setAfk(true)}
                        >
                          {t('afk_go')}
                        </button>
                      )
                    )}
                    <button type="button" className="btn btn-ghost" onClick={leaveRoom}>
                      {t('net_home')}
                    </button>
                  </>
                }
                view={view}
                legal={meAfk ? noLegal : legal}
                onAction={sendAction}
                events={events}
                errors={errors}
                diceCheat={!!room.diceCheat}
                onHome={leaveRoom}
                botSeats={botSeats}
                boardOverlay={
                  <ChatBubble messages={chat} you={room.you} onSend={sendChat} placement="board" roomCode={room.code} />
                }
              />
            ) : (
              <div className="shell-strip">
                <span className="shell-viewing">{t('net_room', { code: room.code })}</span>
                <button type="button" className="btn btn-ghost" onClick={leaveRoom}>
                  {t('net_home')}
                </button>
                <p className="hint net-loading">{t('net_loading')}</p>
              </div>
            )}
            {meAfk && view && (
              <div className="afk-banner" role="status" aria-live="polite">
                <span>{t('afk_banner', { level: botLevelName })}</span>
                <button type="button" className="btn btn-primary" onClick={() => setAfk(false)}>
                  {t('afk_back')}
                </button>
              </div>
            )}
            {afkNotice && (
              <Dialog
                key={afkNotice.id}
                title={t(afkNotice.afk ? 'afk_popOnTitle' : 'afk_popOffTitle')}
                onClose={dismissAfkNotice}
              >
                <p>{t(afkNotice.afk ? 'afk_popOn' : 'afk_popOff', { name: afkNotice.name, level: botLevelName })}</p>
                <div className="dialog-actions">
                  <Button variant="primary" onClick={dismissAfkNotice}>
                    {t('afk_ok')}
                  </Button>
                </div>
              </Dialog>
            )}
          </div>
        </NamesProvider>
      )}
    </>
  );
}

/** Uppercases and validates a room code as typed (5 chars, no O/0/I/1). */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().slice(0, 5);
}

export function isValidCode(raw: string): boolean {
  return CODE_RE.test(raw);
}
