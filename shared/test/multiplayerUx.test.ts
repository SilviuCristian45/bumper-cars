import { describe, expect, it } from 'vitest';
import {
  COUNTDOWN_TICKS, RING_RADIUS, ROUND_SHRINK, TICK_RATE, markHit, ringRadiusAt, roundPowerups,
  roundVariant, shrinkPreviewRadius, startRound, ticksUntilShrink,
} from '../src';
import { makeRace, px, run } from './helpers';

describe('special rounds and ring warnings', () => {
  it('uses the special rules only in rounds 2 and 3 when enabled', () => {
    const state = makeRace([{ id: 'a' }, { id: 'b' }]);
    state.round = 2;
    state.powerups = false;
    expect(roundVariant(state)).toBe('classic');
    expect(roundPowerups(state)).toBe(false);

    state.specialRounds = true;
    startRound(state);
    expect(roundVariant(state)).toBe('chaos');
    expect(roundPowerups(state)).toBe(true);
    expect(state.puTimer).toBe(3 * TICK_RATE);
    state.roundTick = COUNTDOWN_TICKS + ROUND_SHRINK.chaos.start - 3 * TICK_RATE;
    expect(ticksUntilShrink(state)).toBe(3 * TICK_RATE);
    const preview = shrinkPreviewRadius(state);
    expect(preview).toBeGreaterThan(0);
    expect(preview).toBeLessThan(RING_RADIUS);
    expect(run(state, 3 * TICK_RATE + 1)).toContainEqual({ type: 'shrinkStart' });

    state.round = 3;
    state.powerups = true;
    startRound(state);
    state.roundTick = COUNTDOWN_TICKS;
    state.puTimer = 1;
    expect(roundVariant(state)).toBe('duel');
    expect(run(state, 1).some((event) => event.type === 'powerupSpawn')).toBe(false);
    state.round = 4;
    expect(roundVariant(state)).toBe('classic');
    expect(roundPowerups(state)).toBe(true);
  });
});

describe('elimination details', () => {
  it.each(['hit', 'oil', 'edge'] as const)('reports %s and preserves knockout credit', (reason) => {
    const state = makeRace([{ id: 'a', x: px(-80) }, { id: 'b', x: RING_RADIUS + px(1) }]);
    const a = state.players.a!;
    const b = state.players.b!;
    if (reason !== 'edge') markHit(b, a, state.tick, reason === 'oil');
    run(state, 1);
    expect(b.outReason).toBe(reason);
    expect(b.outBy).toBe(reason === 'edge' ? '' : a.id);
    expect(a.knockouts).toBe(reason === 'edge' ? 0 : 1);
    startRound(state);
    expect(b.outReason).toBe('');
    expect(b.outBy).toBe('');
  });

  it('identifies a stationary car crossed by the shrinking edge', () => {
    const state = makeRace([{ id: 'a', x: px(-80) }, { id: 'b', x: RING_RADIUS }]);
    state.roundTick = COUNTDOWN_TICKS + ROUND_SHRINK.classic.start;
    state.ringRadius = ringRadiusAt(state.roundTick);
    run(state, 1);
    expect(state.players.b!.outReason).toBe('shrink');
    expect(state.players.b!.selfOuts).toBe(1);
  });
});
