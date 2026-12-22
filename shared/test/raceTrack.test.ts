import { describe, expect, it } from 'vitest';
import {
  addPlayer,
  BOT_EASY,
  BOT_HARD,
  BOT_MEDIUM,
  CAR_RADIUS,
  COUNTDOWN_TICKS,
  createGameState,
  FP,
  livePowerups,
  nearestTrackPoint,
  pointAtProgress,
  RACE_BOOST_PADS,
  RACE_HALF_WIDTH,
  RACE_HALF_WIDTH_PX,
  RACE_LAPS,
  RACE_PLACE_POINTS,
  RACE_POWERUP_SPOTS,
  RACE_TRACK_POINTS,
  runTick,
  setArenaMap,
  setRounds,
  startMatch,
  type GameEvent,
} from '../src';
import { makeRace, px, run } from './helpers';

describe('Transfăgărășan racing circuit', () => {
  it('has clean non-overlapping geometry with start grid, boost pads, and power-up spots on the road', () => {
    // Every non-adjacent pair of track vertices stays well clear of 2 * RACE_HALF_WIDTH_PX
    const n = RACE_TRACK_POINTS.length;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = RACE_TRACK_POINTS[i]!;
      for (let j = i + 4; j < n; j++) {
        if (i === 0 && j >= n - 3) continue;
        if (i <= 2 && j >= n - (3 - i)) continue;
        const [bx, by] = RACE_TRACK_POINTS[j]!;
        const dist = Math.hypot(bx - ax, by - ay);
        expect(dist, `segments ${i} and ${j} too close`).toBeGreaterThan(RACE_HALF_WIDTH_PX * 2);
      }
    }

    for (const pad of RACE_BOOST_PADS) {
      const proj = nearestTrackPoint(pad.x * FP, pad.y * FP);
      expect(Math.sqrt(proj.dist2) / FP).toBeLessThan(12);
    }

    for (const spot of RACE_POWERUP_SPOTS) {
      const proj = nearestTrackPoint(spot.x * FP, spot.y * FP);
      expect(Math.sqrt(proj.dist2) / FP).toBeLessThan(RACE_HALF_WIDTH_PX - 28);
    }
  });

  it('spawns 6 cars on the starting grid inside the road and never shrinks the arena', () => {
    const state = createGameState({ code: 'RACE01', seed: 101 });
    addPlayer(state, 'h', 'Host');
    for (let i = 1; i < 6; i++) addPlayer(state, `b${i}`, `Bot${i}`, true, BOT_HARD);
    state.hostId = 'h';
    expect(setArenaMap(state, 'h', 'transfagarasan')).toBe(true);
    startMatch(state, 'h');

    const startRadius = state.ringRadius;
    for (const p of Object.values(state.players)) {
      expect(p.alive).toBe(true);
      expect(p.raceLap).toBe(1);
      expect(p.raceCheck).toBe(0);
      expect(p.racePlace).toBe(0);
      const proj = nearestTrackPoint(p.x, p.y);
      expect(proj.dist2).toBeLessThanOrEqual((RACE_HALF_WIDTH - CAR_RADIUS) ** 2);
    }

    // Even after 60 seconds, the race map never shrinks
    for (let t = 0; t < COUNTDOWN_TICKS + 60 * 30; t++) {
      if (state.phase !== 'playing') break;
      runTick(state, []);
    }
    expect(state.ringRadius).toBe(startRadius);
  });

  it('keeps cars contained inside elastic mountain guardrails and emits wallBump on hard hits', () => {
    const state = makeRace([
      { id: 'a', x: px(100), y: px(500 + RACE_HALF_WIDTH_PX - 26), vy: 1500, heading: 256 },
      { id: 'b', x: px(-100), y: px(500) },
    ]);
    state.arenaMap = 'transfagarasan';
    state.players.a!.raceLap = 1;
    state.players.b!.raceLap = 1;

    const events = run(state, 3);
    const a = state.players.a!;
    expect(a.alive).toBe(true);
    const proj = nearestTrackPoint(a.x, a.y);
    expect(proj.dist2).toBeLessThanOrEqual((RACE_HALF_WIDTH - CAR_RADIUS + FP) ** 2);
    expect(events.some((e) => e.type === 'wallBump' && e.playerId === 'a')).toBe(true);
    expect(a.vy).toBeLessThan(0); // bounced inward
  });

  it('surges cars forward on turbo boost pads', () => {
    const pad = RACE_BOOST_PADS[0]!;
    const state = makeRace([
      { id: 'a', x: px(pad.x), y: px(pad.y), vx: 0, vy: 0, heading: pad.heading },
      { id: 'b', x: px(-150), y: px(500) },
    ]);
    state.arenaMap = 'transfagarasan';
    state.players.a!.raceLap = 1;
    state.players.b!.raceLap = 1;

    const events = run(state, 1);
    const a = state.players.a!;
    expect(Math.hypot(a.vx, a.vy)).toBeGreaterThan(250);
    expect(a.boostTicks).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'boost' && e.playerId === 'a')).toBe(true);
  });

  it('enforces ordered checkpoints (reversing across start does not count a lap) and awards placement points on finish', () => {
    const state = makeRace([
      { id: 'a', x: px(20), y: px(500) },
      { id: 'b', x: px(-120), y: px(500) },
    ]);
    state.arenaMap = 'transfagarasan';
    state.players.a!.raceLap = 1;
    state.players.b!.raceLap = 1;

    // Teleporting backward across start line from sector 0 -> sector 3 -> sector 0 must NOT advance lap
    const back = pointAtProgress(920);
    state.players.a!.x = px(back.xPx);
    state.players.a!.y = px(back.yPx);
    run(state, 1);
    expect(state.players.a!.raceCheck).toBe(0);
    state.players.a!.x = px(30);
    state.players.a!.y = px(500);
    run(state, 1);
    expect(state.players.a!.raceLap).toBe(1);

    // Passing sectors 1 -> 2 -> 3 -> 0 legitimately advances laps 1 -> 2 -> 3 -> finish!
    const allEvents: GameEvent[] = [];
    for (let lap = 1; lap <= RACE_LAPS; lap++) {
      for (const pm of [300, 560, 820, 20]) {
        const pt = pointAtProgress(pm);
        state.players.a!.x = px(pt.xPx);
        state.players.a!.y = px(pt.yPx);
        state.players.a!.vx = 0;
        state.players.a!.vy = 0;
        allEvents.push(...run(state, 1));
      }
    }
    expect(allEvents.some((e) => e.type === 'lap' && e.playerId === 'a' && e.lap === 2)).toBe(true);
    expect(allEvents.some((e) => e.type === 'lap' && e.playerId === 'a' && e.lap === 3)).toBe(true);
    expect(allEvents.some((e) => e.type === 'finish' && e.playerId === 'a' && e.place === 1)).toBe(true);
    expect(state.players.a!.racePlace).toBe(1);
    expect(state.players.a!.alive).toBe(true); // stays on track after finishing!
  });

  it('spawns racing power-ups on track spots and bots deterministically finish a full 3-lap race', () => {
    const runFullBotRace = (seed: string) => {
      const state = createGameState({ code: 'BOTRC1', seed });
      addPlayer(state, 'b0', 'Bot0', true, BOT_HARD);
      addPlayer(state, 'b1', 'Bot1', true, BOT_HARD);
      addPlayer(state, 'b2', 'Bot2', true, BOT_MEDIUM);
      addPlayer(state, 'b3', 'Bot3', true, BOT_EASY);
      state.hostId = 'b0';
      setArenaMap(state, 'b0', 'transfagarasan');
      setRounds(state, 'b0', 3);
      startMatch(state, 'b0');

      let sawPowerup = false;
      let finishEvents = 0;
      for (let t = 0; t < 30 * 110 && state.phase === 'playing'; t++) {
        const ev = runTick(state, []);
        for (const e of ev) if (e.type === 'finish') finishEvents++;
        if (livePowerups(state).length > 0) sawPowerup = true;
      }
      return { state, sawPowerup, finishEvents };
    };

    const r1 = runFullBotRace('trans-seed-7');
    const r2 = runFullBotRace('trans-seed-7');

    // Byte-identical determinism
    expect(JSON.stringify(r1.state)).toBe(JSON.stringify(r2.state));
    // Race finishes cleanly before the 120s timeout with bots crossing the finish line
    expect(r1.state.phase).toBe('intermission');
    expect(r1.state.roundOutcome).toBe('win');
    expect(r1.finishEvents).toBeGreaterThanOrEqual(1);
    expect(r1.sawPowerup).toBe(true);

    // Winner receives +5 placement points and 1 round win
    const winner = r1.state.players[r1.state.roundWinner]!;
    expect(winner.wins).toBe(1);
    expect(winner.points).toBe(RACE_PLACE_POINTS[0]);
  });
});
