import { describe, expect, it } from 'vitest';
import { addPlayer, createGameState, startMatch } from '@masinute/shared';
import { loadCareer, missionDef, rankForXp, RANKS, recordMatchResult } from '../src/progression';

describe('career progression & mini-missions', () => {
  it('computes rank progression cleanly across thresholds and max rank', () => {
    expect(rankForXp(0).current.level).toBe(1);
    expect(rankForXp(99).current.level).toBe(1);
    expect(rankForXp(100).current.level).toBe(2);
    const max = RANKS[RANKS.length - 1]!;
    expect(rankForXp(max.xp + 500)).toMatchObject({ current: max, next: null, pct: 100 });
  });

  it('starts with 3 active valid missions', () => {
    const profile = loadCareer();
    expect(profile.missions).toHaveLength(3);
    for (const m of profile.missions) {
      expect(missionDef(m.id).target).toBeGreaterThan(0);
    }
  });

  it('awards XP, online bonus, win streak, and completes missions after a match', () => {
    const state = createGameState({ code: 'XP01', seed: 1 });
    addPlayer(state, 'me', 'Silviu');
    addPlayer(state, 'bot1', 'Clovnul', true);
    state.hostId = 'me';
    startMatch(state, 'me');
    const me = state.players.me!;
    me.points = 9;
    me.wins = 3;
    me.knockouts = 4;
    me.pickups = 5;
    me.selfOuts = 0;
    state.phase = 'finished';

    const reward = recordMatchResult(state, 'me', true, 2);
    expect(reward).not.toBeNull();
    expect(reward!.wonMatch).toBe(true);
    expect(reward!.onlineBonus).toBe(true);
    expect(reward!.xpEarned).toBeGreaterThan(150);
    expect(reward!.completedMissions.length).toBeGreaterThanOrEqual(3);
    expect(reward!.leveledUp).toBe(true);
    expect(reward!.profile.missions).toHaveLength(3);
  });
});
