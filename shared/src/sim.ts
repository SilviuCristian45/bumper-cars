import {
  COUNTDOWN_TICKS,
  HIT_CREDIT_TICKS,
  INPUT_MAX,
  INTERMISSION_TICKS,
  POINTS_KNOCKOUT,
  POINTS_ROUND_WIN,
  POINTS_SELF_OUT,
  RING_MIN_RADIUS,
  ROUND_TIME_LIMIT_TICKS,
  TICK_RATE,
  BOOST_COOLDOWN_TICKS,
  BOOST_TICKS,
} from './constants';
import { angleDiff, clamp, idiv } from './fixed';
import { computeStandings, sortedPlayers, startRound } from './match';
import { applyRaceBoostPad, applySalinaVent, collide, collideRaceGuardrails, collideSalinaPillars, driveCar, isOutside } from './physics';
import { isRaceMap, mapRadius, onWinterIce, type ArenaMap } from './arenaMap';
import {
  computeLapProgress,
  nearestTrackPoint,
  RACE_CHECKPOINTS,
  RACE_LAPS,
  RACE_PLACE_POINTS,
  RACE_TIME_LIMIT_TICKS,
  raceFinishDeadline,
  raceOrder,
  trackLookahead,
} from './raceTrack';
import { powerupsAfterCollide, powerupsBeforeDrive, rescue } from './powerups';
import { ROUND_SHRINK, roundVariant, type RoundVariant } from './roundRules';
import type { GameEvent, GameState, PlayerInput, PlayerState, RoundOutcome } from './types';

/** Whole seconds left in the "3, 2, 1" countdown (0 once START has been shown). */
export function countdownSeconds(roundTick: number): number {
  return Math.max(0, Math.ceil((COUNTDOWN_TICKS - roundTick) / TICK_RATE));
}

/** Ticks of actual fighting so far this round (the countdown excluded). */
export function fightTicks(roundTick: number): number {
  return Math.max(0, roundTick - COUNTDOWN_TICKS);
}

/** Ring radius at a given round tick: full for 45 s of fighting, then linear down to the minimum. Race maps never shrink. */
export function ringRadiusAt(roundTick: number, variant: RoundVariant = 'classic', map: ArenaMap = 'classic'): number {
  const full = mapRadius(map);
  if (isRaceMap(map)) return full;
  const { start, duration } = ROUND_SHRINK[variant];
  const shrinking = clamp(fightTicks(roundTick) - start, 0, duration);
  return full - idiv((full - RING_MIN_RADIUS) * shrinking, duration);
}

export function ticksUntilShrink(state: Readonly<GameState>): number {
  if (isRaceMap(state.arenaMap)) return 999_999;
  return ROUND_SHRINK[roundVariant(state)].start - fightTicks(state.roundTick);
}

/** Preview the inner boundary three seconds after the ring starts closing. */
export function shrinkPreviewRadius(state: Readonly<GameState>): number {
  if (isRaceMap(state.arenaMap)) return 0;
  const remaining = ticksUntilShrink(state);
  return state.phase === 'playing' && remaining > 0 && remaining <= 3 * TICK_RATE
    ? ringRadiusAt(state.roundTick + remaining + 3 * TICK_RATE, roundVariant(state), state.arenaMap)
    : 0;
}

/** Seconds of fighting left before the round's time limit, for the HUD. */
export function secondsLeft(roundTick: number, map: ArenaMap = 'classic'): number {
  const limit = isRaceMap(map) ? RACE_TIME_LIMIT_TICKS : ROUND_TIME_LIMIT_TICKS;
  return Math.max(0, Math.ceil((limit - fightTicks(roundTick)) / TICK_RATE));
}

/** Normalizes one untrusted axis value to an integer in [-INPUT_MAX, INPUT_MAX]. */
function axis(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(Math.trunc(v), -INPUT_MAX, INPUT_MAX) : 0;
}

/**
 * The only way players affect the game: steer and throttle are held until the next input,
 * a boost press is latched and consumed on the next tick. Inputs of cars off the ring still
 * advance lastSeq so the client can drop them from its prediction buffer.
 */
export function applyInput(state: GameState, input: PlayerInput): void {
  const p = state.players[input.playerId];
  if (!p) return;
  if (typeof input.seq === 'number' && Number.isInteger(input.seq)) p.lastSeq = input.seq;
  if (!p.alive || p.racePlace > 0) return;
  p.steer = axis(input.steer);
  p.throttle = axis(input.throttle);
  if (input.boost === true) p.boostPressed = true;
}

/** Advances the simulation by one fixed tick. Returns what happened, for sound/effects. */
export function step(state: GameState): GameEvent[] {
  const events: GameEvent[] = [];
  state.tick++;

  if (state.phase === 'intermission') {
    state.phaseTimer--;
    if (state.phaseTimer <= 0) {
      state.round++;
      startRound(state);
      events.push({ type: 'roundStart', round: state.round });
    }
    return events;
  }
  if (state.phase !== 'playing') return events;

  state.roundTick++;
  const players = sortedPlayers(state);
  // During the countdown held steering is kept for START, but nobody moves and boosts are dropped.
  if (state.roundTick <= COUNTDOWN_TICKS) {
    for (const p of players) p.boostPressed = false;
    checkRoundEnd(state, events);
    return events;
  }
  const fight = fightTicks(state.roundTick);
  if (fight === 1) events.push({ type: 'go', round: state.round });
  const race = isRaceMap(state.arenaMap);
  const variant = roundVariant(state);
  if (!race && fight === ROUND_SHRINK[variant].start + 1) events.push({ type: 'shrinkStart' });
  const previousRadius = state.ringRadius;
  state.ringRadius = ringRadiusAt(state.roundTick, variant, state.arenaMap);

  const racing = players.filter((p) => p.alive);
  const oiled = powerupsBeforeDrive(state, players, events);
  for (const p of racing) {
    if (race && p.racePlace > 0) {
      // Victory cruise autopilot past the finish line so finished cars clear the grid smoothly.
      const proj = nearestTrackPoint(p.x, p.y);
      const ahead = trackLookahead(proj.segIdx, 2);
      const err = angleDiff(p.heading, ahead.heading);
      p.steer = clamp(idiv(err * INPUT_MAX, 40), -INPUT_MAX, INPUT_MAX);
      p.throttle = 40;
      p.boostPressed = false;
    }
    if (p.boostCooldown > 0) p.boostCooldown--;
    if (p.boostPressed) {
      p.boostPressed = false;
      if (p.boostCooldown === 0) {
        p.boostTicks = BOOST_TICKS;
        p.boostCooldown = BOOST_COOLDOWN_TICKS;
        events.push({ type: 'boost', playerId: p.id });
      }
    }
    driveCar(p, oiled.has(p.id), state.arenaMap === 'winter' && onWinterIce(p.x, p.y, state.ringRadius), race);
    if (state.arenaMap === 'salina') applySalinaVent(p, state.ringRadius);
    else if (race) applyRaceBoostPad(p, events);
  }
  for (let i = 0; i < racing.length; i++) {
    for (let j = i + 1; j < racing.length; j++) collide(racing[i]!, racing[j]!, state.tick, events);
  }
  if (state.arenaMap === 'salina') {
    for (const p of racing) collideSalinaPillars(p, state.ringRadius, events);
  } else if (race) {
    for (const p of racing) collideRaceGuardrails(p, events);
  }
  powerupsAfterCollide(state, players, events);
  if (race) {
    updateRaceProgress(state, racing, fight, events);
    checkRaceRoundEnd(state, fight, events);
    return events;
  }
  for (const p of racing) {
    if (isOutside(p, state.ringRadius, state.arenaMap) && !rescue(state, p, events)) {
      eliminate(state, p, state.ringRadius < previousRadius && !isOutside(p, previousRadius, state.arenaMap), events);
    }
  }

  if (fight >= ROUND_TIME_LIMIT_TICKS && state.phase === 'playing') endRound(state, 'timeout', events);
  else checkRoundEnd(state, events);
  return events;
}

/** Updates checkpoints, laps, progress and finish places for every active car on Transfăgărășan. */
function updateRaceProgress(state: GameState, racing: PlayerState[], fight: number, events: GameEvent[]): void {
  let nextPlace = 1;
  for (const p of Object.values(state.players)) {
    if (p.racePlace >= nextPlace) nextPlace = p.racePlace + 1;
  }
  for (const p of racing) {
    if (p.racePlace > 0) continue;
    const proj = nearestTrackPoint(p.x, p.y);
    // Advance ordered checkpoints one sector at a time (0 -> 1 -> 2 -> 3).
    if (proj.sector === p.raceCheck + 1) {
      p.raceCheck = proj.sector;
    } else if (p.raceCheck === RACE_CHECKPOINTS - 1 && proj.sector === 0) {
      // Completed a full legal lap!
      if (p.raceLap < RACE_LAPS) {
        p.raceLap++;
        p.raceCheck = 0;
        events.push({ type: 'lap', playerId: p.id, lap: p.raceLap, totalLaps: RACE_LAPS });
      } else {
        p.racePlace = nextPlace++;
        p.raceFinishTick = fight;
        p.raceCheck = RACE_CHECKPOINTS;
        p.raceProgress = 1200;
        events.push({ type: 'finish', playerId: p.id, place: p.racePlace, ticks: fight });
        continue;
      }
    }
    p.raceProgress = computeLapProgress(p.raceCheck, proj.rawProgress);
  }
}

/** Ends a racing round once all racers finish, the post-1st-place grace period expires, or the race time limit hits. */
function checkRaceRoundEnd(state: GameState, fight: number, events: GameEvent[]): void {
  if (state.phase !== 'playing') return;
  const active = Object.values(state.players).filter((p) => !p.left && p.alive);
  if (active.length === 0) {
    endRound(state, 'draw', events);
    return;
  }
  const allFinished = active.every((p) => p.racePlace > 0);
  const deadline = raceFinishDeadline(state);
  const graceOver = deadline > 0 && fight >= deadline;
  const timedOut = fight >= RACE_TIME_LIMIT_TICKS;
  if (!allFinished && !graceOver && !timedOut) return;

  const ranked = raceOrder(state);
  ranked.forEach((p, idx) => {
    const pts = RACE_PLACE_POINTS[idx] ?? 0;
    p.points += pts;
    if (p.racePlace === 0) p.racePlace = idx + 1;
  });
  const winner = ranked[0];
  endRaceRound(state, winner ? 'win' : 'timeout', events, winner);
}

/** Race round finale: placement points were already distributed, so only record the 1st-place round win. */
function endRaceRound(state: GameState, outcome: RoundOutcome, events: GameEvent[], winner?: PlayerState): void {
  state.roundOutcome = outcome;
  state.roundWinner = winner ? winner.id : '';
  if (winner) winner.wins++;
  for (const p of Object.values(state.players)) {
    p.steer = 0;
    p.throttle = 0;
    p.boostPressed = false;
    p.boostTicks = 0;
  }
  events.push({ type: 'roundEnd', round: state.round, winnerId: state.roundWinner, outcome });

  if (state.round >= state.roundsTotal) {
    state.phase = 'finished';
    events.push({ type: 'matchEnd', standings: computeStandings(state) });
  } else {
    state.phase = 'intermission';
    state.phaseTimer = INTERMISSION_TICKS;
  }
}

/** Off the ring: +1 to the last car that hit them within 3 s, otherwise -1 to themselves. */
function eliminate(state: GameState, p: PlayerState, shrinkingEdge: boolean, events: GameEvent[]): void {
  p.alive = false;
  p.outs++;
  p.boostTicks = 0;
  p.boostPressed = false;
  const hitter =
    p.lastHitBy && state.tick - p.lastHitTick <= HIT_CREDIT_TICKS ? state.players[p.lastHitBy] : undefined;
  const credited = hitter && hitter.id !== p.id ? hitter : undefined;
  p.outBy = credited?.id ?? '';
  p.outReason = shrinkingEdge ? 'shrink' : credited ? (p.lastHitOil ? 'oil' : 'hit') : 'edge';
  if (credited) {
    credited.knockouts++;
    // Pudră proteică: counted for the "Uriașul" award.
    if (credited.sizePct > 100) credited.giantKnockouts++;
    credited.points += POINTS_KNOCKOUT;
    events.push({ type: 'out', playerId: p.id, byId: credited.id });
  } else {
    p.selfOuts++;
    p.points += POINTS_SELF_OUT;
    events.push({ type: 'out', playerId: p.id, byId: '' });
  }
}

/** One car left wins (+3); nobody left (the last ones went out on the same tick) is a draw. */
function checkRoundEnd(state: GameState, events: GameEvent[]): void {
  const alive = Object.values(state.players).filter((p) => p.alive);
  if (alive.length > 1) return;
  if (alive.length === 1) endRound(state, 'win', events, alive[0]);
  else endRound(state, 'draw', events);
}

function endRound(state: GameState, outcome: RoundOutcome, events: GameEvent[], winner?: PlayerState): void {
  state.roundOutcome = outcome;
  state.roundWinner = winner ? winner.id : '';
  if (winner) {
    winner.wins++;
    winner.points += POINTS_ROUND_WIN;
  }
  for (const p of Object.values(state.players)) {
    p.steer = 0;
    p.throttle = 0;
    p.boostPressed = false;
    p.boostTicks = 0;
  }
  events.push({ type: 'roundEnd', round: state.round, winnerId: state.roundWinner, outcome });

  if (state.round >= state.roundsTotal) {
    state.phase = 'finished';
    events.push({ type: 'matchEnd', standings: computeStandings(state) });
  } else {
    state.phase = 'intermission';
    state.phaseTimer = INTERMISSION_TICKS;
  }
}
