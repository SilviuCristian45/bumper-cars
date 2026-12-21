import { describe, expect, it } from 'vitest';
import {
  addPlayer,
  CAR_RADIUS,
  createGameState,
  livePowerups,
  nearSalinaPillar,
  PU_GHOST,
  RING_RADIUS,
  SALINA_PILLAR_RADIUS,
  SALINA_PILLARS,
  SALINA_VENTS,
  salinaPillarActive,
  setArenaMap,
  startMatch,
} from '../src';
import { makeRace, px, run } from './helpers';

describe('Salina Turda arena', () => {
  it('bounces cars elastically off salt pillars while preserving knockout credit', () => {
    const pillar = SALINA_PILLARS[0]!;
    const state = makeRace([
      { id: 'a', x: px(pillar.x), y: px(pillar.y + 44), vy: -1200, lastHitBy: 'b', lastHitTick: 1 },
      { id: 'b', x: px(200), y: px(0) },
    ]);
    state.arenaMap = 'salina';
    state.tick = 10;

    const events = run(state, 1);
    expect(events.some((e) => e.type === 'spring' && e.playerId === 'a')).toBe(true);
    expect(state.players.a!.vy).toBeGreaterThan(800); // pinball rebound downward
    expect(state.players.a!.lastHitBy).toBe('b'); // bank-shot credit preserved
  });

  it('retracts pillars once the ring shrinks past them and lets ghosts pass through', () => {
    const pillar = SALINA_PILLARS[0]!;
    expect(salinaPillarActive(pillar, RING_RADIUS)).toBe(true);
    expect(salinaPillarActive(pillar, px(150))).toBe(false);

    const ghostState = makeRace([
      { id: 'a', x: px(pillar.x), y: px(pillar.y + 30), vy: -1000, effect: PU_GHOST, effectTicks: 60 },
      { id: 'b', x: px(200), y: px(0) },
    ]);
    ghostState.arenaMap = 'salina';
    const events = run(ghostState, 1);
    expect(events.some((e) => e.type === 'spring')).toBe(false);
    expect(ghostState.players.a!.vy).toBeLessThan(0);
  });

  it('surges cars forward when driving over a glowing brine boost vent', () => {
    const vent = SALINA_VENTS[0]!;
    const state = makeRace([
      { id: 'a', x: px(vent.x), y: px(vent.y), vx: 0, vy: 0, heading: 0 },
      { id: 'b', x: px(-220), y: px(0) },
    ]);
    state.arenaMap = 'salina';
    run(state, 1);
    expect(state.players.a!.vx).toBeGreaterThan(150);
  });

  it('spawns all 6 cars and power-ups clear of salt pillars', () => {
    const state = createGameState({ code: 'SALT01', seed: 42 });
    addPlayer(state, 'p0', 'Host');
    for (let i = 1; i < 6; i++) addPlayer(state, `p${i}`, `P${i}`, true);
    state.hostId = 'p0';
    expect(setArenaMap(state, 'p0', 'salina')).toBe(true);
    startMatch(state, 'p0');

    for (const p of Object.values(state.players)) {
      expect(nearSalinaPillar(p.x, p.y, state.ringRadius, CAR_RADIUS)).toBe(false);
    }

    const race = makeRace([{ id: 'a', x: px(240), y: 0 }, { id: 'b', x: px(-240), y: 0 }]);
    race.arenaMap = 'salina';
    for (let i = 0; i < 40; i++) {
      race.pu0Kind = race.pu1Kind = 0;
      race.puTimer = 1;
      run(race, 1);
      for (const item of livePowerups(race)) {
        expect(nearSalinaPillar(item.x, item.y, race.ringRadius, SALINA_PILLAR_RADIUS)).toBe(false);
      }
    }
  });
});
