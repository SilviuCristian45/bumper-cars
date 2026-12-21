import { randomBytes, randomInt } from 'node:crypto';
import { Room, ServerError, type AuthContext, type Client, type Delayed } from '@colyseus/core';
import {
  addBot,
  addPlayer,
  ARENA_MAPS,
  backToLobby,
  canRematch,
  CLOSE_LOBBY_IDLE,
  COUNTDOWN_TICKS,
  createGameState,
  ERR_BANNED,
  ERR_IN_PROGRESS,
  ERR_NAME_LOCKED,
  ERR_ROOM_FULL,
  ERR_SERVER_FULL,
  ERR_TOO_MANY_ROOMS,
  generateRoomCode,
  IDLE_TICKS,
  InputQueue,
  LEADERBOARD_MIN_ACTIVE_PERCENT,
  leavePlayer,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  MSG_EVENTS,
  MSG_PONG,
  MSG_RECORDS,
  parseInput,
  REACTION_COOLDOWN_TICKS,
  removeBot,
  ROOM_CODE_ALPHABET,
  runTick,
  setArenaMap,
  setBotLevel,
  setConnected,
  setDefaultBotLevel,
  setPowerupFreq,
  setDriver,
  setPowerups,
  setRounds,
  setRematchReady,
  setSpecialRounds,
  skipBotRound,
  startMatch,
  SPECTATOR_REACTIONS,
  TAUNT_COOLDOWN_TICKS,
  TAUNT_KINDS,
  TICK_RATE,
  type GameEvent,
  type GameState,
  type MatchRecords,
  type Pong,
  type RoomStatus,
  type TickEvents,
} from '@masinute/shared';
import { IP_HEADER } from './clientIp';
import { LEADERBOARD_MATCHES_PER_IP_PER_DAY, LOBBY_IDLE_MINUTES, MAX_MESSAGES_PER_SECOND, MAX_ROOMS, MAX_ROOMS_PER_IP, RECONNECT_SECONDS } from './config';
import { currentLeaderboard, matchResult } from './leaderboard';
import { DailyQuota } from './limits';
import { mirror } from './mirror';
import { isCodeTaken, registerRoom, roomCount, roomsOwnedBy, unregisterRoom } from './registry';
import { RoomState } from './schema';

interface JoinOptions {
  name?: unknown;
  /** Bearer token from POST /auth/login or /auth/register when playing with a locked nickname. */
  authToken?: unknown;
  /** The client can watch: a running match (or a full room) makes it a spectator instead of refusing it. */
  spectate?: unknown;
  /** Set by onAuth from the guard's IP_HEADER (never what the client sent): the limit key, '' outside Caddy. */
  [CLIENT_IP]?: unknown;
}

/** Join/create option onAuth overwrites with the requester's limit key. */
const CLIENT_IP = 'clientIp';

/** Leaderboard matches saved per address today, across all rooms. */
export const savedMatchesToday = new DailyQuota(LEADERBOARD_MATCHES_PER_IP_PER_DAY);

/** A finished match nobody can send back to the lobby (no human player left, only spectators): it goes back on its own after this long. */
export const HOSTLESS_PODIUM_MS = 15_000;

/** The limit key onAuth put in the options. */
function clientIpOf(options: JoinOptions | undefined): string {
  const ip = options?.[CLIENT_IP];
  return typeof ip === 'string' ? ip : '';
}

/**
 * One game room. Authoritative: clients only send inputs and lobby intents; the room runs the
 * shared simulation at TICK_RATE and sends one state patch per tick (each carries its tick and
 * every player's last processed input seq, which the clients reconcile their prediction with).
 */
export class MasinuteRoom extends Room<{ state: RoomState }> {
  private game!: GameState;
  private readonly inputQueue = new InputQueue();
  /** Events produced outside a tick (leaving players, skipped rounds), sent with the next one. */
  private pendingEvents: GameEvent[] = [];
  private botCounter = 0;
  /** Closes the room if it sits in the lobby this long without a Start; a field so tests can shorten it. */
  lobbyIdleMs = LOBBY_IDLE_MINUTES * 60_000;
  private lobbyTimer: Delayed | undefined;
  /** Each player's limit key ('' outside Caddy), for the leaderboard quota. */
  private readonly clientIps = new Map<string, string>();
  /** The tick each player's last input arrived on (for idle). */
  private readonly lastInputTick = new Map<string, number>();
  /** Per human, this match: ticks on the ring after the countdown, and of those the ones they were driving. */
  private readonly activity = new Map<string, { onRing: number; driving: number }>();
  /**
   * Watching, by session id (in join order): joined during a match or into a full room. They get the
   * state like everyone (RoomState.spectators counts them) but have no car; back in the lobby each one
   * takes a free place (promoteSpectators), the rest keep watching.
   */
  private readonly spectators = new Map<string, string>();
  private readonly awaySpectators = new Set<string>();
  private readonly lastReactionTick = new Map<string, number>();
  private readonly lastTauntTick = new Map<string, number>();
  /** Back to the lobby on its own: a finished match without a human player to press the button. */
  private hostlessPodium: Delayed | undefined;
  /** A field so tests can shorten it. */
  hostlessPodiumMs = HOSTLESS_PODIUM_MS;

  /**
   * Runs for every create/join request, before the room exists for a create. Only stamps the options
   * with the requester's limit key (onCreate counts rooms per key); anything but a plain object is refused.
   */
  static async onAuth(_token: string, options: unknown, context: AuthContext): Promise<boolean> {
    if (typeof options !== 'object' || options === null || Array.isArray(options)) return false;
    const opts = options as JoinOptions;
    opts[CLIENT_IP] = context.headers.get(IP_HEADER) ?? '';

    const accounts = currentLeaderboard()?.accounts;
    if (accounts) {
      const token = typeof opts.authToken === 'string' ? opts.authToken : null;
      const session = accounts.verifyToken(token);
      if (session?.banned) throw new ServerError(ERR_BANNED, 'Contul tău este blocat.');
      const rawName = typeof opts.name === 'string' ? opts.name : '';
      const check = accounts.checkName(rawName);
      if (check.banned) throw new ServerError(ERR_BANNED, 'Această poreclă este blocată.');
      if (check.locked && session?.id !== check.ownerId) {
        throw new ServerError(ERR_NAME_LOCKED, 'Porecla este protejată cu parolă. Autentifică-te sau alege altă poreclă.');
      }
      if (check.locked && check.canonicalName) opts.name = check.canonicalName;
    }
    return true;
  }

  onCreate(options?: JoinOptions): void {
    if (roomCount() >= MAX_ROOMS) throw new ServerError(ERR_SERVER_FULL, 'Serverul e plin');
    const ownerIp = clientIpOf(options);
    if (ownerIp && roomsOwnedBy(ownerIp) >= MAX_ROOMS_PER_IP) throw new ServerError(ERR_TOO_MANY_ROOMS, 'Prea multe jocuri de la aceeași adresă');
    // Room codes double as Colyseus room ids, so players join with joinById(code).
    // From crypto: Math.random could be predicted from the codes of rooms one creates oneself.
    const code = generateRoomCode(() => (randomInt(ROOM_CODE_ALPHABET.length) + 0.5) / ROOM_CODE_ALPHABET.length, isCodeTaken);
    this.roomId = code;
    registerRoom(code, this, ownerIp);
    // Out of the public listing: only someone with the code (joinById) finds the room.
    void this.setPrivate(true);

    // Bots take places but no connection: six cars at most, plus the spectators.
    this.maxClients = MAX_PLAYERS + MAX_SPECTATORS;
    this.autoDispose = true;
    this.maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;

    this.game = createGameState({ code, seed: randomBytes(8).toString('hex') });
    this.state = new RoomState();
    mirror(this.game, this.state);

    this.onMessage('input', (client, msg: unknown) => {
      if (this.game.phase !== 'playing') return;
      const input = parseInput(msg);
      // The player id always comes from the connection, never from the message.
      if (!input || !this.game.players[client.sessionId]) return;
      this.inputQueue.push(client.sessionId, input);
      this.lastInputTick.set(client.sessionId, this.game.tick);
    });
    this.onMessage('ping', (client, msg: { t?: unknown }) => {
      if (typeof msg?.t === 'number' && Number.isFinite(msg.t)) client.send(MSG_PONG, { t: msg.t } satisfies Pong);
    });
    // Lobby actions: the shared functions check that the sender is the host and the room is in the lobby.
    this.onMessage('rounds', (client, msg: { rounds?: unknown }) => {
      if (typeof msg?.rounds === 'number') setRounds(this.game, client.sessionId, msg.rounds);
    });
    this.onMessage('addBot', (client) => {
      addBot(this.game, client.sessionId, `bot${++this.botCounter}`);
    });
    this.onMessage('removeBot', (client) => {
      removeBot(this.game, client.sessionId);
    });
    this.onMessage('botLevel', (client, msg: { level?: unknown }) => {
      if (typeof msg?.level === 'number') setDefaultBotLevel(this.game, client.sessionId, msg.level);
    });
    this.onMessage('powerups', (client, msg: { on?: unknown }) => {
      if (typeof msg?.on === 'boolean') setPowerups(this.game, client.sessionId, msg.on);
    });
    this.onMessage('powerupFreq', (client, msg: { level?: unknown }) => {
      if (typeof msg?.level === 'number') setPowerupFreq(this.game, client.sessionId, msg.level);
    });
    this.onMessage('specialRounds', (client, msg: { on?: unknown }) => {
      if (typeof msg?.on === 'boolean') setSpecialRounds(this.game, client.sessionId, msg.on);
    });
    this.onMessage('arenaMap', (client, msg: { map?: unknown }) => {
      const map = ARENA_MAPS.find((option) => option === msg?.map);
      if (map) setArenaMap(this.game, client.sessionId, map);
    });
    this.onMessage('driver', (client, msg: { driver?: unknown }) => {
      if (typeof msg?.driver === 'number') setDriver(this.game, client.sessionId, msg.driver);
    });
    this.onMessage('setBotLevel', (client, msg: { botId?: unknown; level?: unknown }) => {
      if (typeof msg?.botId === 'string' && typeof msg.level === 'number') {
        setBotLevel(this.game, client.sessionId, msg.botId, msg.level);
      }
    });
    this.onMessage('start', (client) => this.beginMatch(client.sessionId));
    this.onMessage('rematchReady', (client, msg: { ready?: unknown }) => {
      if (typeof msg?.ready === 'boolean') setRematchReady(this.game, client.sessionId, msg.ready);
    });
    this.onMessage('rematch', (client) => {
      const id = client.sessionId;
      if (!canRematch(this.game, id) || this.pendingEvents.some((e) => e.type === 'matchEnd')) return;
      backToLobby(this.game, id);
      this.promoteSpectators();
      this.beginMatch(id);
    });
    this.onMessage('reaction', (client, msg: { reaction?: unknown }) => {
      const id = client.sessionId;
      const p = this.game.players[id];
      if ((this.game.phase !== 'playing' && this.game.phase !== 'intermission') || p?.alive || p?.left) return;
      const name = p?.name ?? this.spectators.get(id);
      const reaction = SPECTATOR_REACTIONS.find((kind) => kind === msg?.reaction);
      if (!name || !reaction || this.game.tick - (this.lastReactionTick.get(id) ?? -Infinity) < REACTION_COOLDOWN_TICKS) return;
      this.lastReactionTick.set(id, this.game.tick);
      this.pendingEvents.push({ type: 'reaction', name, reaction });
    });
    this.onMessage('taunt', (client, msg: { kind?: unknown }) => {
      const id = client.sessionId;
      const p = this.game.players[id];
      if ((this.game.phase !== 'playing' && this.game.phase !== 'intermission') || !p || !p.alive || p.left) return;
      const kind = TAUNT_KINDS.find((k) => k === msg?.kind);
      if (!kind || this.game.tick - (this.lastTauntTick.get(id) ?? -Infinity) < TAUNT_COOLDOWN_TICKS) return;
      this.lastTauntTick.set(id, this.game.tick);
      this.pendingEvents.push({ type: 'taunt', playerId: id, name: p.name, kind });
    });
    // The room is never locked: a match in progress takes spectators (onJoin), and onJoin refuses the rest.
    this.onMessage('lobby', (client) => {
      if (backToLobby(this.game, client.sessionId)) this.armLobbyTimer();
    });
    // Online a round may be fast-forwarded only by the host, and only once every human is out.
    this.onMessage('skipRound', (client) => {
      if (client.sessionId !== this.game.hostId) return;
      this.inputQueue.clear();
      this.pendingEvents.push(...skipBotRound(this.game));
    });
    this.onMessage('*', () => {
      // unknown message types are ignored
    });

    this.setFixedTimestep(() => this.tick(), TICK_RATE);
    // No patch timer: tick() sends a patch right after every simulation step. Only after
    // setFixedTimestep: without a simulation loop, Colyseus would start a second timer that
    // advances the room clock on its own, and the fixed-step loop would barely ever step.
    this.patchRate = null;
    this.armLobbyTimer();
  }

  /** (Re)starts the countdown after which a lobby nobody started is closed. */
  armLobbyTimer(): void {
    this.lobbyTimer?.clear();
    this.lobbyTimer = this.clock.setTimeout(() => {
      // Everyone goes back to the menu with a message (CLOSE_LOBBY_IDLE); the room disposes itself.
      if (this.game.phase === 'lobby') void this.disconnect(CLOSE_LOBBY_IDLE);
    }, this.lobbyIdleMs);
  }

  onJoin(client: Client, options?: JoinOptions): void {
    const name = typeof options?.name === 'string' ? options.name : '';
    const result = addPlayer(this.game, client.sessionId, name);
    if (!result.ok) {
      const canWatch = options?.spectate === true && (result.reason === 'in-progress' || result.reason === 'full');
      if (!canWatch || this.spectators.size >= MAX_SPECTATORS) {
        if (result.reason === 'in-progress') throw new ServerError(ERR_IN_PROGRESS, 'Meciul e în desfășurare');
        throw new ServerError(ERR_ROOM_FULL, 'Jocul e plin');
      }
      this.spectators.set(client.sessionId, name);
    }
    this.clientIps.set(client.sessionId, clientIpOf(options));
    this.state.spectators = this.spectators.size;
    mirror(this.game, this.state);
  }

  onDrop(client: Client): void {
    setConnected(this.game, client.sessionId, false);
    if (this.spectators.has(client.sessionId)) this.awaySpectators.add(client.sessionId);
    // Rejected when the window runs out (onLeave follows) or the room is shutting down.
    this.allowReconnection(client, RECONNECT_SECONDS).catch(() => undefined);
  }

  onReconnect(client: Client): void {
    setConnected(this.game, client.sessionId, true);
    this.awaySpectators.delete(client.sessionId);
    // A reloaded tab numbers its inputs on from PlayerState.lastSeq, which may be below the last one
    // received; whatever the old connection still had queued is stale anyway.
    this.inputQueue.remove(client.sessionId);
  }

  /** Gone for good: a consented leave, or the reconnection window expired. */
  onLeave(client: Client): void {
    this.pendingEvents.push(...leavePlayer(this.game, client.sessionId));
    this.inputQueue.remove(client.sessionId);
    this.spectators.delete(client.sessionId);
    this.awaySpectators.delete(client.sessionId);
    this.lastReactionTick.delete(client.sessionId);
    this.state.spectators = this.spectators.size;
  }

  onDispose(): void {
    unregisterRoom(this.roomId);
  }

  /** Read by GET /rooms/:code to explain why a join was refused. */
  status(): RoomStatus {
    const carsFull = Object.keys(this.game.players).length >= MAX_PLAYERS;
    if (this.spectators.size >= MAX_SPECTATORS && (carsFull || this.game.phase !== 'lobby')) return 'full';
    if (this.game.phase !== 'lobby') return 'playing';
    return carsFull ? 'full' : 'open';
  }

  private tick(): void {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    // Inputs only count while a round is being played; nothing moves in the lobby.
    if (this.game.phase !== 'playing') this.inputQueue.clear();
    if (this.game.phase !== 'lobby') events.push(...runTick(this.game, this.inputQueue.take()));
    this.watchHostlessPodium();
    this.promoteSpectators();
    this.trackActivity();
    mirror(this.game, this.state);
    // The patch first: clients hold a tick's events until their state has reached it.
    this.broadcastPatch();
    if (events.length > 0) this.broadcast(MSG_EVENTS, { tick: this.game.tick, events } satisfies TickEvents);
    // matchEnd happens once per match, from a tick or from a skipped round (sent with this tick).
    if (events.some((e) => e.type === 'matchEnd')) this.saveMatch();
  }

  private beginMatch(id: string): void {
    if (!startMatch(this.game, id)) return;
    this.lobbyTimer?.clear();
    this.inputQueue.clear();
    this.activity.clear();
  }

  /** In the lobby, spectators take the free places in the order they came (the first human becomes host). */
  private promoteSpectators(): void {
    if (this.game.phase !== 'lobby' || this.spectators.size === 0) return;
    for (const [id, name] of this.spectators) {
      if (this.awaySpectators.has(id)) continue;
      if (!addPlayer(this.game, id, name).ok) break;
      this.spectators.delete(id);
    }
    this.state.spectators = this.spectators.size;
  }

  /** A podium with nobody to press "Înapoi în lobby" (every human player gone, spectators left) ends on its own. */
  private watchHostlessPodium(): void {
    const stuck = this.game.phase === 'finished' && !this.game.hostId && this.spectators.size > 0;
    if (!stuck) {
      this.hostlessPodium?.clear();
      this.hostlessPodium = undefined;
      return;
    }
    this.hostlessPodium ??= this.clock.setTimeout(() => {
      this.hostlessPodium = undefined;
      // With no host, hostId is '' and so is the sender here.
      if (backToLobby(this.game, '')) this.armLobbyTimer();
    }, this.hostlessPodiumMs);
  }

  /**
   * Who is idle (no input for IDLE_TICKS while a round is played: a hidden tab, a dropped connection)
   * and how much each human really drove, for the leaderboard's "played for real" rule. Room-side
   * bookkeeping: the simulation never reads PlayerState.idle.
   */
  private trackActivity(): void {
    const game = this.game;
    const playing = game.phase === 'playing';
    // Counted from the round's start at the latest, so nobody shows idle in a round's first two seconds.
    const roundStart = game.tick - game.roundTick;
    for (const p of Object.values(game.players)) {
      const idle = playing && !p.isBot && !p.left && game.tick - Math.max(this.lastInputTick.get(p.id) ?? 0, roundStart) > IDLE_TICKS;
      p.idle = idle;
      if (!playing || p.isBot || !p.alive || game.roundTick <= COUNTDOWN_TICKS) continue;
      let a = this.activity.get(p.id);
      if (!a) this.activity.set(p.id, (a = { onRing: 0, driving: 0 }));
      a.onRing++;
      if (!idle && (p.steer !== 0 || p.throttle !== 0)) a.driving++;
    }
  }

  /** Whether a human played for real this match (LEADERBOARD_MIN_ACTIVE_PERCENT of their time on the ring). */
  playedForReal(playerId: string): boolean {
    const a = this.activity.get(playerId);
    return !!a && a.onRing > 0 && a.driving * 100 >= a.onRing * LEADERBOARD_MIN_ACTIVE_PERCENT;
  }

  /** Writes the finished match to the all-time leaderboard. A database error is only logged. */
  private saveMatch(): void {
    const board = currentLeaderboard();
    const now = new Date();
    const result = matchResult(this.game, now, (id) => this.playedForReal(id));
    if (!board || !result) return;
    // One address saves at most LEADERBOARD_MATCHES_PER_IP_PER_DAY matches a day (one person with
    // several tabs); players from an address past it are left out of this save, the others still count.
    const ipOf = (playerId: string) => this.clientIps.get(playerId) ?? '';
    const players = result.players.filter((p) => !ipOf(p.playerId) || savedMatchesToday.has(ipOf(p.playerId), now));
    if (players.length < result.players.length) {
      console.warn(`Clasament: ${result.players.length - players.length} jucător(i) din ${this.roomId} lăsați afară (limita zilnică de meciuri per adresă).`);
    }
    if (players.length === 0) return;
    try {
      const records = board.record({ ...result, players });
      for (const ip of new Set(players.map((p) => ipOf(p.playerId)).filter(Boolean))) savedMatchesToday.use(ip, now);
      if (records.length > 0) this.broadcast(MSG_RECORDS, { records } satisfies MatchRecords);
    } catch (err) {
      console.error(`Clasament: meciul din ${this.roomId} nu s-a putut salva:`, err);
    }
  }
}
