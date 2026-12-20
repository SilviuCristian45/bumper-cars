import { describe, expect, it } from 'vitest';
import {
  BOOST_TICKS, COUNTDOWN_TICKS, PU_WINTER_BELL, PU_WINTER_CHAINS, PU_WINTER_COOKIE, RING_RADIUS,
  WINTER_ICE, WINTER_OUTLINE, WINTER_POWERUP_KINDS, arenaLimit, cloneState, livePowerups, mapRadius, outsideArena,
} from '../src';
import { makeRace, px, run } from './helpers';

describe('winter arena boundary', () => {
  it('uses the exact polygon at both the start and at smaller radii', () => {
    for (const [x, y] of WINTER_OUTLINE) {
      expect(outsideArena(px(x), px(y), RING_RADIUS, 'winter')).toBe(false);
      expect(outsideArena(px(x) * 2, px(y) * 2, RING_RADIUS, 'winter')).toBe(true);
      expect(outsideArena(px(x) / 2, px(y) / 2, RING_RADIUS / 2, 'winter')).toBe(false);
    }
    const [x, y] = [px(-270), px(-180)];
    expect(outsideArena(x, y, RING_RADIUS, 'classic')).toBe(false);
    expect(outsideArena(x, y, RING_RADIUS, 'winter')).toBe(true);
    expect(arenaLimit(px(1), 0, RING_RADIUS, 'winter')).toBe(px(337));
  });

  it('eliminates a car already inside the old circle but outside a winter inlet', () => {
    const state = makeRace([{ id: 'a', x: px(100) }, { id: 'b', x: px(-486), y: px(-324) }]);
    state.arenaMap = 'winter';
    state.ringRadius = mapRadius('winter');
    expect(run(state, 1)).toContainEqual({ type: 'out', playerId: 'b', byId: '' });
    expect(state.players.b!.outReason).toBe('edge');
  });
});

describe('winter power-ups and ice', () => {
  it('spawns only the winter pool in the playable part of the arena', () => {
    const state = makeRace([{ id: 'a', x: px(-145) }, { id: 'b', x: px(150) }]);
    state.arenaMap = 'winter';
    const seen = new Set<number>();
    for (let i = 0; i < 100; i++) {
      state.pu0Kind = state.pu1Kind = state.pu2Kind = state.pu3Kind = 0;
      state.puTimer = 1;
      run(state, 1);
      for (const item of livePowerups(state)) {
        expect(WINTER_POWERUP_KINDS).toContain(item.kind);
        expect(outsideArena(item.x, item.y, state.ringRadius, 'winter')).toBe(false);
        seen.add(item.kind);
      }
    }
    expect(seen).toEqual(new Set(WINTER_POWERUP_KINDS));
  });

  it('makes the patches slippery and rewards chains with better grip', () => {
    const patch = WINTER_ICE[0];
    const base = makeRace([{ id: 'a', x: px(patch.x * 1.8), y: px(patch.y * 1.8), vy: 1500 }, { id: 'b', x: px(180) }]);
    const winter = cloneState(base);
    winter.arenaMap = 'winter';
    winter.ringRadius = mapRadius('winter');
    const chains = cloneState(winter);
    Object.assign(chains.players.a!, { effect: PU_WINTER_CHAINS, effectTicks: 150 });
    for (const state of [base, winter, chains]) run(state, 1);
    expect(winter.players.a!.vy).toBeGreaterThan(base.players.a!.vy);
    expect(chains.players.a!.vy).toBeLessThan(base.players.a!.vy);
  });

  it('launches a free boost on pickup and reduces impacts with the cookie effect', () => {
    const bell = makeRace([{ id: 'a', boostCooldown: 24 }, { id: 'b', x: px(180) }]);
    Object.assign(bell, { arenaMap: 'winter', pu0Kind: PU_WINTER_BELL, pu0Ticks: 60, roundTick: COUNTDOWN_TICKS });
    expect(run(bell, 1)).toContainEqual({ type: 'pickup', playerId: 'a', kind: PU_WINTER_BELL });
    expect(bell.players.a).toMatchObject({ boostTicks: BOOST_TICKS, boostCooldown: 23, effect: 0 });

    const base = makeRace([{ id: 'a', vx: 1600 }, { id: 'b', x: px(43) }]);
    const cookie = cloneState(base);
    Object.assign(cookie.players.b!, { effect: PU_WINTER_COOKIE, effectTicks: 60 });
    run(base, 1);
    run(cookie, 1);
    expect(cookie.players.b!.vx).toBeGreaterThan(0);
    expect(cookie.players.b!.vx).toBeLessThan(base.players.b!.vx);
    expect(cookie.players.a!.vx).toBe(base.players.a!.vx);
  });
});
