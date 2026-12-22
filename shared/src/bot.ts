import {
  BOT_EASY,
  BOT_HARD,
  BOT_MEDIUM,
  CAR_RADIUS,
  FP,
  INPUT_MAX,
  PU_LIFEBUOY,
  PU_MICI,
  PU_OIL,
  PU_PROTEIN,
  PU_SODA,
  PU_SPRINGS,
  PU_TUICA,
} from './constants';
import { angleDiff, clamp, hash32, iatan2, icos, idiv, isin, isqrt, percent, TRIG_ONE } from './fixed';
import { sortedPlayers } from './match';
import { carRadius, forwardSpeed, isGhost } from './physics';
import { livePowerups, type PowerupSlot } from './powerups';
import { arenaLimit, isRaceMap } from './arenaMap';
import { nearestTrackPoint, RACE_BOOST_PADS, segmentHeading, trackLookahead } from './raceTrack';
import { countdownSeconds } from './sim';
import { TUNING } from './tuning';
import type { CarInput, GameState, PlayerState } from './types';

// Bots: one decision procedure for every level; the levels only differ in the numbers below.
// Decisions are pure functions of the state: random choices are hashes of the state (RNG word,
// round, tick, slot) and never advance the RNG, so the client's prediction replays them exactly.

export interface BotParams {
  /** Ticks between decisions (reaction time); the last input is held in between. */
  interval: number;
  /** Percent of decisions spent hunting someone instead of cruising near the center. */
  aggression: number;
  /** Retreat toward the center when closer than this to the edge (sub-units), plus a speed term. */
  edgeMargin: number;
  /** Ticks of outward speed added to the edge margin (how far ahead the bot looks). */
  edgeLookahead: number;
  /** Boost toward the center when about to slide out. */
  escapeBoost: boolean;
  /** Boost when the victim is within this distance and roughly in front. */
  boostRange: number;
  /** Max heading error for a boost, in angle steps. */
  boostAlign: number;
  /** Percent of decisions that go wrong (steer the other way, coast, waste the boost). */
  mistake: number;
  /** Random aim error, +- angle steps. */
  aimNoise: number;
  /** Percent of decisions that go for a power-up within reach (the rest ignore it). */
  pickupChance: number;
  /** Power-ups further than this are ignored. */
  pickupRange: number;
  /** Chooses well: skips a power-up another car will reach first, steers right while confused, rams
   *  rivals near the edge with Suc Zero Zahăr, keeps away from giants. */
  smart: boolean;
  /** Looks further ahead at the edge while Suc Zero Zahăr makes it fast (without it, the speed surprises it). */
  sodaCareful: boolean;
}

export const BOT_PARAMS: Record<number, BotParams> = {
  [BOT_EASY]: {
    interval: 8,
    aggression: 40,
    edgeMargin: 40 * FP,
    edgeLookahead: 6,
    escapeBoost: false,
    boostRange: 70 * FP,
    boostAlign: 120,
    mistake: 22,
    aimNoise: 90,
    pickupChance: 30,
    pickupRange: 110 * FP,
    smart: false,
    sodaCareful: false,
  },
  [BOT_MEDIUM]: {
    interval: 4,
    aggression: 65,
    edgeMargin: 55 * FP,
    edgeLookahead: 12,
    escapeBoost: false,
    boostRange: 110 * FP,
    boostAlign: 60,
    mistake: 8,
    aimNoise: 40,
    pickupChance: 65,
    pickupRange: 180 * FP,
    smart: false,
    sodaCareful: true,
  },
  [BOT_HARD]: {
    interval: 4,
    aggression: 85,
    edgeMargin: 45 * FP,
    edgeLookahead: 10,
    escapeBoost: true,
    boostRange: 150 * FP,
    boostAlign: 30,
    mistake: 1,
    aimNoise: 8,
    pickupChance: 90,
    pickupRange: 260 * FP,
    smart: true,
    sodaCareful: true,
  },
};

export type BotIntent = 'wait' | 'retreat' | 'flee' | 'fetch' | 'hunt' | 'cruise';

export interface BotThought {
  input: CarInput;
  intent: BotIntent;
  targetX: number;
  targetY: number;
  victimId: string;
}

/** Steering gain: angle error (steps) to full steer. */
const FULL_STEER_ERROR = 40;
/** A smart bot keeps this far (plus the giant's radius) from a car grown by Pudră proteică. */
const GIANT_FLEE_DISTANCE = 120 * FP;
/** With Suc Zero Zahăr a smart bot hunts the rival closest to the edge among those this near. */
const SODA_HUNT_RANGE = 260 * FP;

function paramsFor(p: PlayerState): BotParams {
  return BOT_PARAMS[p.botLevel] ?? BOT_PARAMS[BOT_MEDIUM]!;
}

/** Distance of a point from the ring's center. */
function radiusOf(x: number, y: number): number {
  return isqrt(x * x + y * y);
}

function distance(a: PlayerState, b: PlayerState): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return isqrt(dx * dx + dy * dy);
}

/** The full decision, plus what the bot is trying to do (for the debug overlay). Pure. */
export function botThink(state: GameState, id: string): BotThought | null {
  const me = state.players[id];
  if (!me || !me.alive || state.phase !== 'playing') return null;
  const params = paramsFor(me);
  const decision = Math.trunc(state.tick / params.interval);
  const roll = (salt: number) => percent(state.rng, state.round, decision, me.slot, salt);

  const idle: CarInput = { seq: 0, steer: 0, throttle: 0, boost: false };
  if (countdownSeconds(state.roundTick) > 0) {
    return { input: idle, intent: 'wait', targetX: me.x, targetY: me.y, victimId: '' };
  }
  if (isRaceMap(state.arenaMap)) {
    return botThinkRace(state, me, params, decision, roll);
  }

  const ring = arenaLimit(me.x, me.y, state.ringRadius, state.arenaMap);
  const myR = radiusOf(me.x, me.y);
  // Outward speed: velocity along the direction from the center to the car.
  const outward = myR > 0 ? idiv(me.vx * me.x + me.vy * me.y, myR) : 0;
  // Colac de salvare: a fall would be forgiven, so it dares to fight much closer to the edge.
  const brave = me.effect === PU_LIFEBUOY ? 2 : 1;
  // Suc Zero Zahăr: a careful bot looks as much further ahead as it is faster.
  const lookahead = me.effect === PU_SODA && params.sodaCareful ? idiv(params.edgeLookahead * TUNING.sodaSpeedPct, 100) : params.edgeLookahead;
  const danger = idiv(params.edgeMargin + Math.max(0, outward) * lookahead, brave);
  // Mici, springs, Țuică or a giant: built for hitting, so it always goes hunting and rams from further
  // away. A smart bot also counts the soda (aimed at someone near the edge).
  const sodaHunt = me.effect === PU_SODA && params.smart;
  const armed = me.effect === PU_MICI || me.effect === PU_SPRINGS || me.effect === PU_TUICA || me.effect === PU_PROTEIN || sodaHunt;
  // A smart ghost cannot hit anyone: it fetches or cruises.
  const aggression = isGhost(me) && params.smart ? 0 : armed ? 100 : params.aggression;
  const boostRange = armed ? idiv(params.boostRange * 3, 2) : params.boostRange;

  let intent: BotIntent;
  let tx = 0;
  let ty = 0;
  let victim: PlayerState | undefined;
  let item: PowerupSlot | undefined;
  let giant: PlayerState | undefined;

  if (ring - myR < danger) {
    intent = 'retreat';
  } else if (params.smart && me.sizePct <= 100 && me.effect !== PU_MICI && (giant = nearGiant(state, me))) {
    intent = 'flee';
    // Away from the giant, pulled toward the middle so the flight never ends over the edge.
    const dx = me.x - giant.x;
    const dy = me.y - giant.y;
    const d = Math.max(1, isqrt(dx * dx + dy * dy));
    const away = idiv(ring, 2);
    tx = idiv(me.x + idiv(dx * away, d), 2);
    ty = idiv(me.y + idiv(dy * away, d), 2);
  } else if (roll(4) < params.pickupChance && (item = pickPowerup(state, me, params, danger))) {
    intent = 'fetch';
    tx = item.x;
    ty = item.y;
  } else if (roll(1) < aggression && (victim = sodaHunt ? pickEdgeVictim(state, me) : pickVictim(state, me))) {
    intent = 'hunt';
    tx = victim.x;
    ty = victim.y;
  } else {
    intent = 'cruise';
    // A slow wander on a small circle around the center.
    const a = (state.round * 211 + me.slot * 171 + Math.trunc(state.tick / 45) * 37) % 1024;
    const r = idiv(ring, 4);
    tx = idiv(r * icos(a), TRIG_ONE);
    ty = idiv(r * isin(a), TRIG_ONE);
  }

  const noise = params.aimNoise > 0 ? (hash32(state.rng, decision, me.slot, 7) % (2 * params.aimNoise + 1)) - params.aimNoise : 0;
  const desired = iatan2(ty - me.y, tx - me.x) + noise;
  const err = angleDiff(me.heading, desired);
  let steer = clamp(idiv(err * INPUT_MAX, FULL_STEER_ERROR), -INPUT_MAX, INPUT_MAX);
  const absErr = Math.abs(err);
  let throttle: number;
  if (intent === 'retreat' || intent === 'flee') {
    // Facing away from the center while sliding out: brake hard (backs toward the center).
    throttle = absErr > 300 ? -INPUT_MAX : absErr > 200 ? 0 : INPUT_MAX;
    if (throttle < 0) steer = 0;
  } else if (intent === 'cruise') {
    throttle = absErr > 256 ? 20 : 55;
  } else if (intent === 'fetch') {
    throttle = absErr > 256 ? 30 : 80;
  } else {
    throttle = absErr > 256 ? 30 : INPUT_MAX;
  }

  let boost = false;
  if (me.boostCooldown === 0 && absErr <= params.boostAlign) {
    if (victim && intent === 'hunt') boost = distance(me, victim) <= boostRange;
    else if (intent === 'retreat' && forwardSpeed(me) >= 0) boost = params.escapeBoost;
  }

  if (roll(2) < params.mistake) {
    const kind = roll(3) % 3;
    if (kind === 0) steer = -steer;
    else if (kind === 1) throttle = 0;
    else boost = me.boostCooldown === 0;
  }

  // Țuică turned its steering around: a smart bot steers the other way to make up for it.
  if (me.confusedTicks > 0 && params.smart) steer = -steer;

  return { input: { seq: 0, steer, throttle, boost }, intent, targetX: tx, targetY: ty, victimId: victim?.id ?? '' };
}

/**
 * The power-up worth driving to: within reach and not near the edge (never worth a fall). A smart
 * bot also skips the ones another car is closer to, and oil it would have to drive through later.
 */
function pickPowerup(state: GameState, me: PlayerState, params: BotParams, danger: number): PowerupSlot | undefined {
  let best: PowerupSlot | undefined;
  let bestDist = params.pickupRange + 1;
  for (const item of livePowerups(state)) {
    if (radiusOf(item.x, item.y) > arenaLimit(item.x, item.y, state.ringRadius, state.arenaMap) - danger - 2 * CAR_RADIUS) continue;
    const dx = item.x - me.x;
    const dy = item.y - me.y;
    const d = isqrt(dx * dx + dy * dy);
    if (d >= bestDist) continue;
    if (params.smart) {
      if (item.kind === PU_OIL && me.effect !== 0) continue; // it already has something better going
      const beaten = sortedPlayers(state).some((p) => {
        if (!p.alive || p.id === me.id || isGhost(p)) return false;
        const ox = item.x - p.x;
        const oy = item.y - p.y;
        return isqrt(ox * ox + oy * oy) + CAR_RADIUS < d;
      });
      if (beaten) continue;
    }
    best = item;
    bestDist = d;
  }
  return best;
}

/** A car still on the ring that a bot can see and hit (not a ghost). */
function huntable(p: PlayerState, me: PlayerState): boolean {
  return p.alive && p.id !== me.id && !isGhost(p);
}

/** Whom to hunt: the nearest car still on the ring. */
function pickVictim(state: GameState, me: PlayerState): PlayerState | undefined {
  let best: PlayerState | undefined;
  let bestDist = Infinity;
  for (const p of sortedPlayers(state)) {
    if (!huntable(p, me)) continue;
    const dist = distance(me, p);
    if (dist < bestDist) {
      bestDist = dist;
      best = p;
    }
  }
  return best;
}

/** Suc Zero Zahăr: the rival nearest the edge within SODA_HUNT_RANGE (else the nearest one). */
function pickEdgeVictim(state: GameState, me: PlayerState): PlayerState | undefined {
  let best: PlayerState | undefined;
  let bestGap = Infinity;
  for (const p of sortedPlayers(state)) {
    if (!huntable(p, me) || distance(me, p) > SODA_HUNT_RANGE) continue;
    const gap = arenaLimit(p.x, p.y, state.ringRadius, state.arenaMap) - radiusOf(p.x, p.y);
    if (gap < bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  return best ?? pickVictim(state, me);
}

/** The nearest car grown by Pudră proteică that is too close for comfort. */
function nearGiant(state: GameState, me: PlayerState): PlayerState | undefined {
  let best: PlayerState | undefined;
  let bestGap = Infinity;
  for (const p of sortedPlayers(state)) {
    if (!huntable(p, me) || p.sizePct <= 100) continue;
    const gap = distance(me, p) - carRadius(p);
    if (gap < GIANT_FLEE_DISTANCE && gap < bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  return best;
}

/** Racing bot AI for Transfăgărășan: follows circuit lookahead, grabs items/turbo pads, modulates speed in hairpins. */
function botThinkRace(
  state: GameState,
  me: PlayerState,
  params: BotParams,
  decision: number,
  roll: (salt: number) => number,
): BotThought {
  const proj = nearestTrackPoint(me.x, me.y);
  // Already finished: cruise peacefully along the road.
  if (me.racePlace > 0) {
    const wp = trackLookahead(proj.segIdx, 2);
    const err = angleDiff(me.heading, wp.heading);
    return {
      input: { seq: 0, steer: clamp(idiv(err * INPUT_MAX, FULL_STEER_ERROR), -INPUT_MAX, INPUT_MAX), throttle: 40, boost: false },
      intent: 'cruise',
      targetX: wp.x,
      targetY: wp.y,
      victimId: '',
    };
  }

  // Spread bots across subtle lanes (-22..+22 px) so they battle side by side instead of single-file.
  const lanePx = ((me.slot % 3) - 1) * 20;
  const lookAheadSegs = params.smart ? 2 : 2;
  const wp = trackLookahead(proj.segIdx, lookAheadSegs, lanePx);
  let tx = wp.x;
  let ty = wp.y;
  let intent: BotIntent = 'cruise';

  // Opportunistic power-up grab if it lies closely ahead on the road.
  if (roll(4) < params.pickupChance) {
    let bestD = Math.min(params.pickupRange, 220 * FP);
    for (const item of livePowerups(state)) {
      const dx = item.x - me.x;
      const dy = item.y - me.y;
      const d = isqrt(dx * dx + dy * dy);
      if (d >= bestD) continue;
      const dir = iatan2(dy, dx);
      if (Math.abs(angleDiff(proj.heading, dir)) > 110) continue;
      bestD = d;
      tx = item.x;
      ty = item.y;
      intent = 'fetch';
    }
  }

  // Medium & Hard bots aim for nearby upcoming turbo boost pads.
  if (intent === 'cruise' && (params.smart || params.sodaCareful)) {
    let bestD = 210 * FP;
    for (const pad of RACE_BOOST_PADS) {
      const px = pad.x * FP;
      const py = pad.y * FP;
      const dx = px - me.x;
      const dy = py - me.y;
      const d = isqrt(dx * dx + dy * dy);
      if (d >= bestD) continue;
      const dir = iatan2(dy, dx);
      if (Math.abs(angleDiff(proj.heading, dir)) > 95) continue;
      bestD = d;
      tx = px;
      ty = py;
    }
  }

  const noise = params.aimNoise > 0 ? (hash32(state.rng, decision, me.slot, 7) % (2 * params.aimNoise + 1)) - params.aimNoise : 0;
  const desired = iatan2(ty - me.y, tx - me.x) + noise;
  const err = angleDiff(me.heading, desired);
  let steer = clamp(idiv(err * INPUT_MAX, FULL_STEER_ERROR), -INPUT_MAX, INPUT_MAX);
  const absErr = Math.abs(err);

  // Look 3 segments ahead for sharp hairpins so better bots carry clean cornering speed.
  const futureHeading = segmentHeading(proj.segIdx + 3);
  const turnSharpness = Math.abs(angleDiff(proj.heading, futureHeading));
  let throttle = INPUT_MAX;
  if (absErr > 220) throttle = 45;
  else if (absErr > 130) throttle = 75;
  else if (turnSharpness > 150 && (params.smart || params.sodaCareful)) throttle = 78;
  // Easy bots drive slightly less aggressively overall so Greu > Mediu > Ușor holds in racing too.
  if (!params.sodaCareful && !params.smart) throttle = idiv(throttle * 82, 100);
  else if (!params.smart) throttle = idiv(throttle * 92, 100);

  // Boost on straights when well aligned!
  let boost = false;
  if (me.boostCooldown === 0 && absErr <= params.boostAlign && turnSharpness < 95) {
    boost = params.smart || roll(5) < params.aggression;
  }

  if (roll(2) < params.mistake) {
    const kind = roll(3) % 3;
    if (kind === 0) steer = idiv(steer, 2);
    else if (kind === 1) throttle = 50;
    else boost = false;
  }

  if (me.confusedTicks > 0 && params.smart) steer = -steer;

  return { input: { seq: 0, steer, throttle, boost }, intent, targetX: tx, targetY: ty, victimId: '' };
}

/** What the game loop applies for a bot this tick: a new input on decision ticks, null in between. */
export function botAct(state: GameState, id: string): CarInput | null {
  const me = state.players[id];
  if (!me) return null;
  if (state.tick % paramsFor(me).interval !== 0) return null;
  return botThink(state, id)?.input ?? null;
}
