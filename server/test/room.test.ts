import { ColyseusTestServer } from '@colyseus/testing';
import type { Room as ClientRoom } from '@colyseus/sdk';
import {
  BOT_EASY,
  BOT_HARD,
  BOT_MEDIUM,
  cloneState,
  COUNTDOWN_TICKS,
  ERR_IN_PROGRESS,
  ERR_ROOM_FULL,
  ERR_SERVER_FULL,
  FP,
  isValidRoomCode,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  MSG_EVENTS,
  MSG_PONG,
  MSG_RECORDS,
  PU_MICI,
  PU_SPRINGS,
  rebuildState,
  ROOM_NAME,
  type GameEvent,
  type GameState,
  type LeaderboardResponse,
  type MatchRecords,
  type RemoteState,
  type TickEvents,
} from '@masinute/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/app';
import { MAX_MESSAGES_PER_SECOND, MAX_ROOMS } from '../src/config';
import { openLeaderboard, useLeaderboard, type Leaderboard } from '../src/leaderboard';
import type { MasinuteRoom } from '../src/MasinuteRoom';

// A real server on 2569: not the dev/production port (2568) and not Bombe și Petarde's.
const TEST_PORT = 2569;

let colyseus: ColyseusTestServer;
let board: Leaderboard;

beforeAll(async () => {
  // boot() would listen on its default port (2568) whatever port it is given for a Server instance.
  const server = createServer();
  await server.listen(TEST_PORT, '127.0.0.1');
  colyseus = new ColyseusTestServer(server.colyseus);
});
afterAll(async () => {
  await colyseus.shutdown();
});
beforeEach(async () => {
  await colyseus.cleanup();
  board = openLeaderboard(':memory:')!;
  useLeaderboard(board);
});
afterEach(() => {
  useLeaderboard(null);
  try {
    board.close();
  } catch {
    // a test closed it already
  }
});

/** The authoritative game state inside the server room. */
const game = (room: MasinuteRoom): GameState => room['game'];

async function create(name = 'Ana'): Promise<{ client: ClientRoom; room: MasinuteRoom }> {
  const client = await colyseus.sdk.create(ROOM_NAME, { name });
  const room = colyseus.getRoomById<MasinuteRoom>(client.roomId);
  return { client, room };
}

function join(code: string, name = 'Ion'): Promise<ClientRoom> {
  return colyseus.sdk.joinById(code, { name });
}

/** As the menu joins: a running match or a full room makes a spectator. */
function watch(code: string, name = 'Vali'): Promise<ClientRoom> {
  return colyseus.sdk.joinById(code, { name, spectate: true });
}

/** Sends a message and waits until the room has processed it. */
async function send(client: ClientRoom, room: MasinuteRoom, type: string, payload?: unknown): Promise<void> {
  client.send(type, payload);
  await room.waitForNextMessage();
  await room.waitForNextTimestep();
}

/** Skips the "3, 2, 1" countdown so the next tick is a fighting one. */
function skipCountdown(room: MasinuteRoom): void {
  game(room).roundTick = COUNTDOWN_TICKS;
}

/** Ends the match at once: last round, only `winnerId` left on the ring. */
async function finishMatch(room: MasinuteRoom, winnerId: string): Promise<void> {
  const g = game(room);
  // The humans here count as having played for real (that rule has its own tests in security.test.ts).
  for (const p of Object.values(g.players)) if (!p.isBot) room['activity'].set(p.id, { onRing: 1, driving: 1 });
  g.roundsTotal = 1;
  g.roundTick = COUNTDOWN_TICKS;
  for (const p of Object.values(g.players)) p.alive = p.id === winnerId;
  for (let i = 0; i < 100 && g.phase !== 'finished'; i++) await room.waitForNextTimestep();
  expect(g.phase).toBe('finished');
  await room.waitForNextTimestep(); // the tick's messages are out
}

async function status(code: string): Promise<string> {
  const res = await colyseus.http.get(`/rooms/${code}`);
  return (res.data as { status: string }).status;
}

async function rejection(promise: Promise<unknown>): Promise<{ code?: number; message: string }> {
  try {
    await promise;
  } catch (e) {
    return e as { code?: number; message: string };
  }
  throw new Error('expected the promise to reject');
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('MasinuteRoom', () => {
  it('uses a 6-character room code as its id and makes the creator host', async () => {
    const { client, room } = await create();
    expect(isValidRoomCode(client.roomId)).toBe(true);
    expect(game(room).code).toBe(client.roomId);
    expect(game(room).hostId).toBe(client.sessionId);
    await room.waitForNextPatch();
    expect(room.state.code).toBe(client.roomId);
    const health = await colyseus.http.get('/health');
    expect(health.data).toMatchObject({ ok: true, rooms: 1, maxRooms: MAX_ROOMS });
  });

  it('lets players join by code, with a cleaned nickname', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId, '  Ion\u0007‮ cel Mare din Deal ');
    expect(Object.keys(game(room).players)).toHaveLength(2);
    expect(game(room).players[guest.sessionId]!.name).toBe('Ion cel Mare din');
    expect(await status(client.roomId)).toBe('open');
  });

  it('refuses an unknown code', async () => {
    const err = await rejection(join('ABCDEF'));
    expect(err.message).toMatch(/not found/);
    expect(await status('ABCDEF')).toBe('missing');
    expect(await status('nu-e-cod')).toBe('missing');
  });

  it('refuses a seventh player', async () => {
    const { client } = await create();
    for (let i = 1; i < MAX_PLAYERS; i++) await join(client.roomId, `P${i}`);
    expect(await status(client.roomId)).toBe('full');
    const err = await rejection(join(client.roomId));
    expect(err.code).toBe(ERR_ROOM_FULL);
  });

  it('counts bots against the six places', async () => {
    const { client, room } = await create();
    for (let i = 1; i < MAX_PLAYERS; i++) await send(client, room, 'addBot');
    expect(Object.keys(game(room).players)).toHaveLength(MAX_PLAYERS);
    const err = await rejection(join(client.roomId));
    expect(err.code).toBe(ERR_ROOM_FULL);
  });

  it('takes spectators during a match, who get a car back in the lobby', async () => {
    const { client, room } = await create();
    await join(client.roomId);
    await send(client, room, 'start');
    expect(game(room).phase).toBe('playing');
    expect(room.locked).toBe(false);
    expect(await status(client.roomId)).toBe('playing');
    // A client that cannot watch (an old page) is still refused.
    expect((await rejection(join(client.roomId, 'Eva'))).code).toBe(ERR_IN_PROGRESS);

    const eva = await watch(client.roomId, 'Eva');
    expect(game(room).players[eva.sessionId]).toBeUndefined();
    await room.waitForNextPatch();
    expect(room.state.spectators).toBe(1);
    // Inputs and lobby actions from a spectator change nothing.
    skipCountdown(room);
    eva.send('input', { seq: 1, steer: 100, throttle: 100, boost: true });
    await room.waitForNextMessage();
    expect(room['inputQueue'].size(eva.sessionId)).toBe(0);
    expect(Object.keys(game(room).players)).toHaveLength(2);

    game(room).phase = 'finished';
    await send(client, room, 'lobby');
    expect(game(room).phase).toBe('lobby');
    await room.waitForNextTimestep();
    expect(game(room).players[eva.sessionId]?.name).toBe('Eva');
    expect(room.state.spectators).toBe(0);
    expect(Object.keys(game(room).players)).toHaveLength(3);
  });

  it('starts a rematch in the same room once all human racers are ready', async () => {
    const { client: host, room } = await create();
    const guest = await join(host.roomId);
    await send(guest, room, 'specialRounds', { on: true });
    expect(game(room).specialRounds).toBe(false);
    await send(host, room, 'specialRounds', { on: true });
    await send(host, room, 'driver', { driver: 2 });
    await send(host, room, 'addBot');
    await send(host, room, 'start');
    const spectator = await watch(host.roomId);
    await finishMatch(room, host.sessionId);
    const state = game(room);
    state.roundsTotal = 3;
    await send(host, room, 'rematchReady', { ready: true });
    await send(spectator, room, 'rematchReady', { ready: true });
    await send(host, room, 'rematch');
    expect(state.phase).toBe('finished');
    await send(guest, room, 'rematchReady', { ready: true });
    await send(guest, room, 'rematch');
    expect(state.phase).toBe('finished');
    await send(host, room, 'rematch');
    expect(state.phase).toBe('playing');
    expect(state.code).toBe(host.roomId);
    expect(state.round).toBe(1);
    expect(state.specialRounds).toBe(true);
    expect(state.players[host.sessionId]).toMatchObject({ driver: 2, points: 0, rematchReady: false });
    expect(state.players[guest.sessionId]).toMatchObject({ points: 0, rematchReady: false });
    expect(state.players[spectator.sessionId]?.alive).toBe(true);
    expect(room.state.spectators).toBe(0);
  });

  it('lets only the host select the arena in the lobby and mirrors the choice to the room', async () => {
    const { client: host, room } = await create();
    const guest = await join(host.roomId);
    await send(guest, room, 'arenaMap', { map: 'winter' });
    expect(room.state.arenaMap).toBe('classic');
    await send(host, room, 'arenaMap', { map: 'other' });
    expect(room.state.arenaMap).toBe('classic');
    await send(host, room, 'arenaMap', { map: 'winter' });
    expect(room.state.arenaMap).toBe('winter');
    await send(host, room, 'start');
    await send(host, room, 'arenaMap', { map: 'classic' });
    expect(room.state.arenaMap).toBe('winter');
    expect(rebuildState(guest.state as RemoteState).arenaMap).toBe('winter');
  });

  it('allows only spectators and eliminated drivers to react, with a cooldown per sender', async () => {
    const { client: host, room } = await create();
    const guest = await join(host.roomId);
    await send(host, room, 'addBot');
    await send(host, room, 'start');
    const spectator = await watch(host.roomId);
    const reactions: GameEvent[] = [];
    host.onMessage(MSG_EVENTS, ({ events }: TickEvents) => reactions.push(...events.filter((e) => e.type === 'reaction')));
    await send(host, room, 'reaction', { reaction: 'applause' });
    await send(spectator, room, 'reaction', { reaction: 'invalid' });
    expect(reactions).toHaveLength(0);
    const first = host.waitForMessage(MSG_EVENTS);
    await send(spectator, room, 'reaction', { reaction: 'applause' });
    await first;
    await send(spectator, room, 'reaction', { reaction: 'horn' });
    game(room).players[guest.sessionId]!.alive = false;
    const second = host.waitForMessage(MSG_EVENTS);
    await send(guest, room, 'reaction', { reaction: 'niceHit' });
    await second;
    expect(reactions).toEqual([
      { type: 'reaction', name: 'Vali', reaction: 'applause' },
      { type: 'reaction', name: 'Ion', reaction: 'niceHit' },
    ]);
  });

  it('a full lobby takes spectators until a place frees up, and caps them', async () => {
    const { client, room } = await create();
    for (let i = 1; i < MAX_PLAYERS; i++) await send(client, room, 'addBot');
    const watchers: ClientRoom[] = [];
    for (let i = 0; i < MAX_SPECTATORS; i++) watchers.push(await watch(client.roomId, `S${i}`));
    expect(room['spectators'].size).toBe(MAX_SPECTATORS);
    expect(await status(client.roomId)).toBe('full');
    expect((await rejection(watch(client.roomId))).code).toBe(ERR_ROOM_FULL);

    // One bot less: the first spectator takes the place.
    await send(client, room, 'removeBot');
    await room.waitForNextTimestep();
    expect(game(room).players[watchers[0]!.sessionId]?.name).toBe('S0');
    expect(room['spectators'].size).toBe(MAX_SPECTATORS - 1);
    // A spectator who leaves frees their seat.
    await watchers[1]!.leave(true);
    await sleep(50);
    expect(room['spectators'].size).toBe(MAX_SPECTATORS - 2);
  });

  it('goes back to the lobby on its own when only spectators are left to see the podium', async () => {
    const { client, room } = await create();
    room.hostlessPodiumMs = 100;
    await send(client, room, 'addBot');
    await send(client, room, 'start');
    const eva = await watch(client.roomId, 'Eva');
    const g = game(room);
    g.roundsTotal = g.round;
    const bot = Object.values(g.players).find((p) => p.isBot)!;
    await client.leave(true);
    for (let i = 0; i < 60 && g.phase !== 'lobby'; i++) await sleep(25);
    expect(bot.wins).toBe(1);
    expect(g.phase).toBe('lobby');
    await room.waitForNextTimestep();
    expect(g.hostId).toBe(eva.sessionId);
  });

  it('only lets the host start the match, change rounds or add bots', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    await send(guest, room, 'rounds', { rounds: 7 });
    await send(guest, room, 'addBot');
    await send(guest, room, 'start');
    expect(game(room).phase).toBe('lobby');
    expect(game(room).roundsTotal).toBe(3);
    expect(Object.keys(game(room).players)).toHaveLength(2);

    await send(client, room, 'rounds', { rounds: 7 });
    await send(client, room, 'start');
    expect(game(room).roundsTotal).toBe(7);
    expect(game(room).phase).toBe('playing');
  });

  it('passes the host to the next human, never to a bot', async () => {
    const { client, room } = await create();
    await send(client, room, 'addBot'); // joined before the guest
    const guest = await join(client.roomId);
    await client.leave();
    await room.waitForNextTimestep();
    expect(game(room).hostId).toBe(guest.sessionId);
    await room.waitForNextPatch();
    expect(room.state.hostId).toBe(guest.sessionId);
  });

  it('lets only the host switch power-ups, only in the lobby, only with a boolean', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    expect(game(room).powerups).toBe(true);
    await send(guest, room, 'powerups', { on: false });
    expect(game(room).powerups).toBe(true);
    await send(client, room, 'powerups', { on: 'nu' });
    expect(game(room).powerups).toBe(true);
    await send(client, room, 'powerups', { on: false });
    expect(game(room).powerups).toBe(false);
    await room.waitForNextPatch();
    expect(room.state.powerups).toBe(false);
    await send(client, room, 'start');
    await send(client, room, 'powerups', { on: true });
    expect(game(room).powerups).toBe(false);
  });

  it('lets only the host set how often power-ups appear, 1..5, only in the lobby', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    expect(game(room).puFreq).toBe(3);
    await send(guest, room, 'powerupFreq', { level: 5 });
    expect(game(room).puFreq).toBe(3);
    await send(client, room, 'powerupFreq', { level: 9 });
    await send(client, room, 'powerupFreq', { level: '5' });
    expect(game(room).puFreq).toBe(3);
    await send(client, room, 'powerupFreq', { level: 5 });
    expect(game(room).puFreq).toBe(5);
    await room.waitForNextPatch();
    expect(room.state.puFreq).toBe(5);
    await send(client, room, 'start');
    await send(client, room, 'powerupFreq', { level: 1 });
    expect(game(room).puFreq).toBe(5);
  });

  it('lets only the host set bot levels, only in the lobby, only to valid values', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    await send(client, room, 'addBot');
    const botId = Object.values(game(room).players).find((p) => p.isBot)!.id;
    expect(game(room).players[botId]!.botLevel).toBe(BOT_MEDIUM);

    await send(guest, room, 'botLevel', { level: BOT_HARD });
    await send(guest, room, 'setBotLevel', { botId, level: BOT_HARD });
    await send(client, room, 'botLevel', { level: 7 });
    await send(client, room, 'setBotLevel', { botId, level: '2' });
    expect(game(room).botLevel).toBe(BOT_MEDIUM);
    expect(game(room).players[botId]!.botLevel).toBe(BOT_MEDIUM);

    await send(client, room, 'botLevel', { level: BOT_EASY });
    await send(client, room, 'setBotLevel', { botId, level: BOT_HARD });
    expect(game(room).botLevel).toBe(BOT_EASY);
    expect(game(room).players[botId]!.botLevel).toBe(BOT_HARD);
  });

  it('refuses skipRound while a human is on the ring, allows it to the host once all are out', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    // Two bots: with a single car left the round would simply end.
    await send(client, room, 'addBot');
    await send(client, room, 'addBot');
    await send(client, room, 'start');

    game(room).players[client.sessionId]!.alive = false;
    await send(client, room, 'skipRound'); // the guest is still on the ring
    expect(game(room).round).toBe(1);
    expect(game(room).phase).toBe('playing');

    game(room).players[guest.sessionId]!.alive = false;
    await send(guest, room, 'skipRound'); // not the host
    expect(game(room).phase).toBe('playing');

    await send(client, room, 'skipRound');
    expect(game(room).phase).toBe('intermission');
  });

  it('applies inputs only to the sender, only while playing, and reports the last seq', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    await send(guest, room, 'input', { seq: 1, steer: 0, throttle: 100, boost: false }); // lobby: ignored
    await send(client, room, 'start');
    skipCountdown(room);
    const host = game(room).players[client.sessionId]!;
    const me = game(room).players[guest.sessionId]!;
    expect(me.lastSeq).toBe(0);

    await send(guest, room, 'input', { seq: 2, steer: 0, throttle: 100, boost: false, playerId: client.sessionId });
    await send(guest, room, 'input', { seq: 'x', steer: 100, throttle: 0 });
    await send(guest, room, 'input', { seq: 2, steer: 100, throttle: 0, boost: false }); // repeated seq
    expect(me.lastSeq).toBe(2);
    expect(me.throttle).toBe(100);
    expect(me.steer).toBe(0);
    expect(host.throttle).toBe(0);
    expect(host.lastSeq).toBe(0);
    await room.waitForNextPatch();
    expect(room.state.players.get(guest.sessionId)?.lastSeq).toBe(2);
  });

  it('applies at most one input per player per tick, and drops the oldest beyond the queue limit', async () => {
    const { client, room } = await create();
    await send(client, room, 'addBot');
    await send(client, room, 'start');
    skipCountdown(room);
    const me = game(room).players[client.sessionId]!;
    const seqs: number[] = [];
    const original = room.broadcastPatch.bind(room);
    room.broadcastPatch = () => {
      seqs.push(me.lastSeq);
      return original();
    };
    const queue = room['inputQueue'];
    for (let seq = 1; seq <= 8; seq++) queue.push(client.sessionId, { seq, steer: 0, throttle: 100, boost: false });
    expect(queue.size(client.sessionId)).toBe(4);
    await sleep(250);
    expect(seqs.slice(0, 5)).toEqual([5, 6, 7, 8, 8]);
  });

  it('sends one patch per tick, from which the client rebuilds the exact server state', async () => {
    const { client, room } = await create();
    await send(client, room, 'addBot');
    await send(client, room, 'addBot');
    await send(client, room, 'start');
    skipCountdown(room);
    // Every power-up field in use: one about to appear, one lying far away, effects and a puddle.
    const g = game(room);
    Object.assign(g, { puTimer: 4, pu1Kind: PU_MICI, pu1X: -300 * FP, pu1Y: -40 * FP, pu1Ticks: 200 });
    const bot = Object.values(g.players).find((p) => p.isBot)!;
    Object.assign(bot, { effect: PU_SPRINGS, effectTicks: 120, confusedTicks: 60, oilX: 5 * FP, oilY: -7 * FP, oilTicks: 90, pickups: 3 });

    // What the server sent, tick by tick.
    const sent = new Map<number, GameState>();
    const original = room.broadcastPatch.bind(room);
    room.broadcastPatch = () => {
      sent.set(game(room).tick, cloneState(game(room)));
      return original();
    };
    const received: GameState[] = [];
    client.onStateChange(() => received.push(rebuildState(client.state as unknown as RemoteState)));
    for (let i = 0; i < 30; i++) {
      client.send('input', { seq: i + 1, steer: i % 5 === 0 ? 80 : -20, throttle: 100, boost: i === 3 });
      await sleep(30);
    }
    await sleep(200);

    const ticks = received.map((s) => s.tick);
    expect(ticks.length).toBeGreaterThan(25);
    // Consecutive ticks, none skipped.
    ticks.slice(1).forEach((tick, i) => expect(tick).toBe(ticks[i]! + 1));
    // Patches already on their way when the hook was installed are skipped.
    const first = Math.min(...sent.keys());
    for (const state of received.filter((r) => r.tick >= first)) expect(state).toEqual(sent.get(state.tick));
    expect(received.at(-1)!.players[client.sessionId]!.lastSeq).toBe(30);
    expect(received.some((r) => r.pu0Kind !== 0 && r.pu1Kind === PU_MICI && r.players[bot.id]!.oilTicks > 0 && r.players[bot.id]!.pickups >= 3)).toBe(true);
  });

  it("sends a tick's events after its patch, tagged with the tick", async () => {
    const { client, room } = await create();
    await send(client, room, 'addBot');
    // The client's state when each events message arrives.
    const seen: { msg: TickEvents; stateTick: number }[] = [];
    client.onMessage(MSG_EVENTS, (msg: TickEvents) => seen.push({ msg, stateTick: (client.state as unknown as RemoteState).tick }));
    await send(client, room, 'start');
    skipCountdown(room);
    await room.waitForNextTimestep();
    await sleep(50);
    const go = seen.find((s) => s.msg.events.some((e) => e.type === 'go'));
    expect(go).toBeDefined();
    expect(go!.stateTick).toBe(go!.msg.tick);
  });

  it('answers a ping with the same timestamp', async () => {
    const { client } = await create();
    const pong = client.waitForMessage(MSG_PONG);
    client.send('ping', { t: 1234.5 });
    expect(await pong).toEqual({ t: 1234.5 });
  });

  it(`disconnects a client that sends more than ${MAX_MESSAGES_PER_SECOND} messages a second`, async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    guest.reconnection.enabled = false;
    const left = new Promise<void>((resolve) => guest.onLeave(() => resolve()));
    for (let i = 0; i < MAX_MESSAGES_PER_SECOND + 10; i++) guest.send('ping', { t: i });
    await left;
    await room.waitForNextTimestep();
    expect(game(room).players[guest.sessionId]!.connected).toBe(false);
    expect(game(room).players[client.sessionId]!.connected).toBe(true);
  });

  it('takes a player who leaves mid-round off the ring, without crediting anyone', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    await send(client, room, 'addBot');
    await send(client, room, 'start');
    const guestId = guest.sessionId;
    const out = client.waitForMessage(MSG_EVENTS);
    await guest.leave();
    await room.waitForNextTimestep();
    expect(game(room).players[guestId]).toMatchObject({ alive: false, left: true, outs: 0 });
    const msg = (await out) as TickEvents;
    expect(msg.events).toContainEqual({ type: 'out', playerId: guestId, byId: '' });
  });

  it('frees a lobby seat at once when a player leaves', async () => {
    const { client, room } = await create();
    const guests: ClientRoom[] = [];
    for (let i = 1; i < MAX_PLAYERS; i++) guests.push(await join(client.roomId, `P${i}`));
    expect(await status(client.roomId)).toBe('full');
    await guests[0]!.leave();
    await room.waitForNextTimestep();
    expect(game(room).players[guests[0]!.sessionId]).toBeUndefined();
    expect(await status(client.roomId)).toBe('open');
  });

  it('keeps a dropped player for reconnection', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    const token = guest.reconnectionToken;
    guest.reconnection.enabled = false;
    await guest.leave(false); // not consented: a drop
    await room.waitForNextTimestep();
    expect(game(room).players[guest.sessionId]!.connected).toBe(false);

    const back = await colyseus.sdk.reconnect(token);
    expect(back.sessionId).toBe(guest.sessionId);
    await room.waitForNextTimestep();
    expect(game(room).players[guest.sessionId]!.connected).toBe(true);
  });

  it('resumes a reloaded tab mid-round: same car, its inputs numbered on from lastSeq', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    await send(client, room, 'addBot');
    await send(client, room, 'start');
    skipCountdown(room);
    const id = guest.sessionId;
    await send(guest, room, 'input', { seq: 40, steer: 0, throttle: 100, boost: false });
    expect(game(room).players[id]!.lastSeq).toBe(40);

    // The reload: the socket closes without a consented leave and the page reconnects with the saved token.
    const token = guest.reconnectionToken;
    guest.reconnection.enabled = false;
    await guest.leave(false);
    await room.waitForNextTimestep();
    expect(game(room).players[id]).toMatchObject({ connected: false, alive: true });
    expect(game(room).phase).toBe('playing');

    const back = await colyseus.sdk.reconnect(token);
    expect(back.sessionId).toBe(id);
    await room.waitForNextPatch();
    const seen = rebuildState(back.state as unknown as RemoteState);
    expect(seen.phase).toBe('playing');
    expect(seen.players[id]).toMatchObject({ connected: true, alive: true, lastSeq: 40 });

    // The new page's predictor numbers on from the lastSeq it was given (Predictor test in shared).
    await send(back, room, 'input', { seq: 41, steer: 100, throttle: 0, boost: false });
    expect(game(room).players[id]).toMatchObject({ lastSeq: 41, steer: 100, throttle: 0 });
  });

  it('frees the seat of a reloaded tab that chose to join another room', async () => {
    const { client, room } = await create();
    const guest = await join(client.roomId);
    const id = guest.sessionId;
    const token = guest.reconnectionToken;
    guest.reconnection.enabled = false;
    await guest.leave(false);
    await room.waitForNextTimestep();
    expect(game(room).players[id]!.connected).toBe(false);

    // abandonResumableRoom: reconnect only to leave for good, without waiting out the 15 s.
    const back = await colyseus.sdk.reconnect(token);
    await back.leave(true);
    await room.waitForNextTimestep();
    expect(game(room).players[id]).toBeUndefined();
    expect(Object.keys(game(room).players)).toEqual([client.sessionId]);
  });

  it(`refuses to create more than ${MAX_ROOMS} rooms`, async () => {
    for (let i = 0; i < MAX_ROOMS; i++) await create(`P${i}`);
    const err = await rejection(create());
    expect(err.code).toBe(ERR_SERVER_FULL);
    expect(err.message).toBe('Serverul e plin');
  });
});

describe('all-time leaderboard', () => {
  it('saves a finished online match with two humans, without bots, and announces who entered the top', async () => {
    const { client, room } = await create('Ana');
    const guest = await join(client.roomId, 'Ion');
    await send(client, room, 'addBot');
    const records: MatchRecords[] = [];
    client.onMessage(MSG_RECORDS, (msg: MatchRecords) => records.push(msg));
    await send(client, room, 'start');
    await finishMatch(room, client.sessionId);

    expect(board.top().map((e) => [e.name, e.points, e.wins, e.matches])).toEqual([
      ['Ana', 3, 1, 1],
      ['Ion', 0, 0, 1],
    ]);
    await sleep(100);
    expect(records).toEqual([
      {
        records: [
          { playerId: client.sessionId, name: 'Ana', place: 1, kind: 'top' },
          { playerId: guest.sessionId, name: 'Ion', place: 2, kind: 'top' },
        ],
      },
    ]);

    const res = await colyseus.http.get('/leaderboard');
    const body = res.data as LeaderboardResponse;
    expect(body.available).toBe(true);
    expect(body.entries[0]).toMatchObject({ place: 1, name: 'Ana', points: 3, wins: 1, rounds: 1, matches: 1 });
    // The SDK's HTTP client hands headers back as a plain object.
    expect((res.headers as unknown as Record<string, string>)['cache-control']).toBe('public, max-age=30');
  });

  it('announces a beaten record in the next match', async () => {
    const { client, room } = await create('Ana');
    const guest = await join(client.roomId, 'Ion');
    await send(client, room, 'start');
    await finishMatch(room, client.sessionId); // Ana 3, Ion 0
    await send(client, room, 'lobby');
    const records: MatchRecords[] = [];
    client.onMessage(MSG_RECORDS, (msg: MatchRecords) => records.push(msg));
    await send(client, room, 'start');
    await finishMatch(room, guest.sessionId); // Ion 3 beats his 0 (2nd: tied with Ana, who was first); Ana 0 is not her best
    await sleep(100);
    expect(records).toEqual([{ records: [{ playerId: guest.sessionId, name: 'Ion', place: 2, kind: 'record' }] }]);
    expect(board.top().map((e) => [e.name, e.matches])).toEqual([
      ['Ana', 2],
      ['Ion', 2],
    ]);
  });

  it('leaves out a player who left mid-match', async () => {
    const { client, room } = await create('Ana');
    const guest = await join(client.roomId, 'Ion');
    await join(client.roomId, 'Vlad');
    await send(client, room, 'start');
    await guest.leave();
    await room.waitForNextTimestep();
    await finishMatch(room, client.sessionId);
    expect(board.top().map((e) => e.name)).toEqual(['Ana', 'Vlad']);
  });

  it('does not count a match with a single human, however many bots', async () => {
    const { client, room } = await create('Ana');
    await send(client, room, 'addBot');
    await send(client, room, 'addBot');
    const records: MatchRecords[] = [];
    client.onMessage(MSG_RECORDS, (msg: MatchRecords) => records.push(msg));
    await send(client, room, 'start');
    await finishMatch(room, client.sessionId);
    await sleep(100);
    expect(board.top()).toEqual([]);
    expect(records).toEqual([]);
  });

  it('answers without a leaderboard when the server has no database', async () => {
    useLeaderboard(null);
    const res = await colyseus.http.get('/leaderboard');
    expect(res.data).toEqual({ available: false, entries: [] });
  });

  it('finishes the match normally when the database fails', async () => {
    const { client, room } = await create('Ana');
    await join(client.roomId, 'Ion');
    const events: TickEvents[] = [];
    client.onMessage(MSG_EVENTS, (msg: TickEvents) => events.push(msg));
    await send(client, room, 'start');
    board.close(); // every write now throws
    const original = console.error;
    const errors: unknown[] = [];
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      await finishMatch(room, client.sessionId);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
    await sleep(100);
    expect(events.flatMap((m) => m.events).some((e) => e.type === 'matchEnd')).toBe(true);
    // The room carries on: back to the lobby for another match.
    await send(client, room, 'lobby');
    expect(game(room).phase).toBe('lobby');
    expect(Object.values(game(room).players).every((p) => p.connected)).toBe(true);
  });
});
