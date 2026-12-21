import {
  addBot,
  addPlayer,
  backToLobby,
  createGameState,
  generateRoomCode,
  removeBot,
  runTick,
  setArenaMap,
  setBotLevel,
  setDriver,
  setDefaultBotLevel,
  setPowerupFreq,
  setPowerups,
  setRounds,
  skipBotRound,
  startMatch,
  TICK_MS,
  type ArenaMap,
  type GameEvent,
  type GameState,
  type NewRecord,
  type PlayerInput,
} from '@masinute/shared';
import type { DriveInput } from '../input/InputSource';
import type { ConnectionStatus, GameTransport, RoomMessage } from './GameTransport';
import { TickBlend, type RenderView } from './view';

export interface LocalOptions {
  name: string;
  bots: number;
  /** Level of the bots added at the start (BOT_EASY..BOT_HARD); the room default otherwise. */
  botLevel?: number;
  rounds: number;
  /** Power-ups on the ring (default: on, as in a new room). */
  powerups?: boolean;
  /** How often power-ups appear, 1..5 (default: as in a new room). */
  powerupFreq?: number;
  arenaMap?: ArenaMap;
  seed: string;
  /** The player's character in the 3D driver seat (0 = plain driver). */
  driver?: number;
  /** Start round 1 right away (test URL options) instead of waiting in the lobby. */
  autoStart: boolean;
}

const MAX_FRAME_MS = 250; // after a stall, catch up at most this much

/** Runs the shared simulation in the browser at a fixed 30 ticks/s, with bots filling the room. */
export class LocalTransport implements GameTransport {
  readonly playerId = 'local';
  readonly online = false;
  readonly pausable = true;
  readonly closeReason = '';
  private readonly state: GameState;
  private readonly listeners = new Set<(events: GameEvent[]) => void>();
  private steer = 0;
  private throttle = 0;
  private boostLatched = false;
  private seq = 0;
  private acc = 0;
  private paused = false;
  private botCounter = 0;
  private readonly blend = new TickBlend();

  constructor(opts: LocalOptions) {
    this.state = createGameState({ code: generateRoomCode(Math.random), seed: opts.seed });
    addPlayer(this.state, this.playerId, opts.name);
    if (opts.driver !== undefined) setDriver(this.state, this.playerId, opts.driver);
    if (opts.botLevel !== undefined) setDefaultBotLevel(this.state, this.playerId, opts.botLevel);
    for (let i = 0; i < opts.bots; i++) this.addBot();
    setRounds(this.state, this.playerId, opts.rounds);
    if (opts.powerups !== undefined) setPowerups(this.state, this.playerId, opts.powerups);
    if (opts.powerupFreq !== undefined) setPowerupFreq(this.state, this.playerId, opts.powerupFreq);
    if (opts.arenaMap) setArenaMap(this.state, this.playerId, opts.arenaMap);
    if (opts.autoStart) startMatch(this.state, this.playerId);
  }

  getState(): Readonly<GameState> {
    return this.state;
  }

  setInput(input: DriveInput): void {
    this.steer = input.steer;
    this.throttle = input.throttle;
    if (input.boost) this.boostLatched = true;
  }

  send(msg: RoomMessage): void {
    if (msg.type === 'rounds') setRounds(this.state, this.playerId, msg.rounds);
    else if (msg.type === 'addBot') this.addBot();
    else if (msg.type === 'removeBot') removeBot(this.state, this.playerId);
    else if (msg.type === 'botLevel') setDefaultBotLevel(this.state, this.playerId, msg.level);
    else if (msg.type === 'setBotLevel') setBotLevel(this.state, this.playerId, msg.botId, msg.level);
    else if (msg.type === 'powerups') setPowerups(this.state, this.playerId, msg.on);
    else if (msg.type === 'driver') setDriver(this.state, this.playerId, msg.driver);
    else if (msg.type === 'powerupFreq') setPowerupFreq(this.state, this.playerId, msg.level);
    else if (msg.type === 'arenaMap') setArenaMap(this.state, this.playerId, msg.map);
    else if (msg.type === 'start') startMatch(this.state, this.playerId);
    else if (msg.type === 'lobby') backToLobby(this.state, this.playerId);
    else if (msg.type === 'skipRound') this.skipRound();
    else if (msg.type === 'taunt') {
      const p = this.state.players[this.playerId];
      if (p && p.alive && !p.left && (this.state.phase === 'playing' || this.state.phase === 'intermission')) {
        this.emit([{ type: 'taunt', playerId: p.id, name: p.name, kind: msg.kind }]);
      }
    }
  }

  onEvents(cb: (events: GameEvent[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  update(dtMs: number): void {
    if (this.paused) return;
    this.acc += Math.min(dtMs, MAX_FRAME_MS);
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      this.tick();
    }
  }

  view(): RenderView {
    this.blend.push(this.state);
    return this.blend.view(this.paused ? 1 : Math.min(1, this.acc / TICK_MS));
  }

  /** Offline matches never reach the all-time leaderboard. */
  newRecords(): readonly NewRecord[] {
    return [];
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.acc = 0;
  }

  connectionStatus(): ConnectionStatus {
    return 'connected';
  }

  dispose(): void {
    this.listeners.clear();
  }

  private skipRound(): void {
    this.acc = 0;
    this.emit(skipBotRound(this.state));
  }

  private addBot(): void {
    addBot(this.state, this.playerId, `bot${++this.botCounter}`);
  }

  /** One fixed step: this tick's input (boost consumed) for the player, bots decide inside runTick. */
  private tick(): void {
    const input: PlayerInput = {
      playerId: this.playerId,
      seq: ++this.seq,
      steer: this.steer,
      throttle: this.throttle,
      boost: this.boostLatched,
    };
    this.boostLatched = false;
    this.emit(runTick(this.state, [input]));
  }

  private emit(events: GameEvent[]): void {
    if (events.length > 0) for (const cb of this.listeners) cb(events);
  }
}
