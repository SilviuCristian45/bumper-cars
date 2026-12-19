import { POWERUP_FREQ_MAX, SHRINK_DURATION_TICKS, SHRINK_START_TICKS, TICK_RATE } from './constants';
import type { GameState } from './types';

export type RoundVariant = 'classic' | 'chaos' | 'duel';

export function roundVariant(state: Pick<GameState, 'specialRounds' | 'round'>): RoundVariant {
  if (!state.specialRounds) return 'classic';
  return state.round === 2 ? 'chaos' : state.round === 3 ? 'duel' : 'classic';
}

export const ROUND_SHRINK = {
  classic: { start: SHRINK_START_TICKS, duration: SHRINK_DURATION_TICKS },
  chaos: { start: 15 * TICK_RATE, duration: 22 * TICK_RATE },
  duel: { start: 12 * TICK_RATE, duration: 15 * TICK_RATE },
} satisfies Record<RoundVariant, { start: number; duration: number }>;

export function roundPowerups(state: Readonly<GameState>): boolean {
  const variant = roundVariant(state);
  return variant === 'chaos' || (variant === 'classic' && state.powerups);
}

export function roundPowerupFrequency(state: Readonly<GameState>): number {
  return roundVariant(state) === 'chaos' ? POWERUP_FREQ_MAX : state.puFreq;
}
