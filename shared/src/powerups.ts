import {
  BOOST_TICKS,
  CAR_MASS,
  CAR_RADIUS,
  GHOST_SEPARATE_TICKS,
  POWERUP_CAR_CLEARANCE,
  POWERUP_EDGE_MARGIN,
  POWERUP_KINDS,
  POWERUP_LIFETIME_TICKS,
  POWERUP_RADIUS,
  POWERUP_RETRY_TICKS,
  POWERUP_SLOTS,
  CLASSIC_POWERUP_SLOTS,
  POWERUP_SPACING,
  POWERUP_SPAWN_TRIES,
  POWERUP_TIMINGS,
  DEFAULT_POWERUP_FREQ,
  type PowerupTiming,
  PROTEIN_GROW_TICKS,
  PU_GHOST,
  PU_HORN,
  PU_LIFEBUOY,
  PU_MICI,
  PU_NONE,
  PU_OIL,
  PU_PROTEIN,
  PU_SODA,
  PU_SPRINGS,
  PU_TUICA,
  PU_WINTER_BELL,
  PU_WINTER_CHAINS,
  PU_WINTER_COOKIE,
  RACE_POWERUP_KINDS,
  SLIDE_TICKS,
  TICK_RATE,
  WINTER_POWERUP_KINDS,
} from './constants';
import { arenaLimit, isRaceMap, nearSalinaPillar, outsideArena } from './arenaMap';
import { ANGLE_STEPS, icos, idiv, isin, isqrt, TRIG_ONE } from './fixed';
import { carRadius, isGhost, markHit, massOf } from './physics';
import { RACE_POWERUP_SPOTS } from './raceTrack';
import { roundPowerupFrequency, roundPowerups } from './roundRules';
import { nextInt } from './rng';
import { TUNING } from './tuning';
import type { GameEvent, GameState, PlayerState } from './types';

// Power-ups, all inside the deterministic simulation: positions and kinds come from the seeded
// RNG in the state, every number is an integer, so the browser, the server and the client's
// prediction see the same power-ups at the same ticks. When the current round has power-ups off, nothing here
// runs (and the RNG is never drawn from), so the simulation is exactly the one without them.

/** One power-up slot of the state (kind PU_NONE = empty). */
export interface PowerupSlot {
  kind: number;
  x: number;
  y: number;
  ticks: number;
}

/** The state's flat slots (pu0*, pu1*, ...), read as objects. */
export function powerupAt(state: Readonly<GameState>, i: number): PowerupSlot {
  const s = state as unknown as Record<string, number>;
  return { kind: s[`pu${i}Kind`]!, x: s[`pu${i}X`]!, y: s[`pu${i}Y`]!, ticks: s[`pu${i}Ticks`]! };
}

function setPowerup(state: GameState, i: number, slot: PowerupSlot): void {
  const s = state as unknown as Record<string, number>;
  s[`pu${i}Kind`] = slot.kind;
  s[`pu${i}X`] = slot.x;
  s[`pu${i}Y`] = slot.y;
  s[`pu${i}Ticks`] = slot.ticks;
}

/** Power-ups allowed on the ring at once: the big winter clearing and race circuit hold more. */
export function powerupSlots(state: Readonly<GameState>): number {
  return state.arenaMap === 'winter' || isRaceMap(state.arenaMap) ? POWERUP_SLOTS : CLASSIC_POWERUP_SLOTS;
}

const EMPTY: PowerupSlot = { kind: PU_NONE, x: 0, y: 0, ticks: 0 };

/** Every power-up lying on the ring (for rendering, bots, tests). */
export function livePowerups(state: Readonly<GameState>): (PowerupSlot & { slot: number })[] {
  const out: (PowerupSlot & { slot: number })[] = [];
  for (let i = 0; i < POWERUP_SLOTS; i++) {
    const p = powerupAt(state, i);
    if (p.kind !== PU_NONE) out.push({ ...p, slot: i });
  }
  return out;
}

/** When power-ups appear at the state's frequency level (the default level for anything out of range). */
export function powerupTiming(state: Readonly<GameState>): PowerupTiming {
  const base = POWERUP_TIMINGS[roundPowerupFrequency(state)] ?? POWERUP_TIMINGS[DEFAULT_POWERUP_FREQ]!;
  if (state.arenaMap !== 'winter' && !isRaceMap(state.arenaMap)) return base;
  // A bigger floor or race track: items show up sooner and more often.
  return { first: idiv(base.first * 3, 5), minGap: idiv(base.minGap * 3, 5), maxGap: idiv(base.maxGap * 3, 5) };
}

/** A fresh round (or the lobby): nothing on the ring, the first one due a little after START. */
export function clearPowerups(state: GameState): void {
  for (let i = 0; i < POWERUP_SLOTS; i++) setPowerup(state, i, EMPTY);
  state.puTimer = powerupTiming(state).first;
}

/** Ticks of an effect that lasts (instant ones, horn and oil, have none). */
export function effectDuration(kind: number): number {
  if (kind === PU_MICI) return TUNING.miciTicks;
  if (kind === PU_LIFEBUOY) return TUNING.lifebuoyTicks;
  if (kind === PU_TUICA) return TUNING.tuicaTicks;
  if (kind === PU_SPRINGS) return TUNING.springsTicks;
  if (kind === PU_SODA) return TUNING.sodaTicks;
  if (kind === PU_PROTEIN) return TUNING.proteinTicks;
  if (kind === PU_GHOST) return TUNING.ghostTicks;
  if (kind === PU_WINTER_CHAINS) return 6 * TICK_RATE;
  if (kind === PU_WINTER_COOKIE) return 5 * TICK_RATE;
  return 0;
}

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

/** The lasting effect ends (ran out or replaced): a ghost reappearing may have to drift apart from someone. */
function endEffect(p: PlayerState): void {
  if (p.effect === PU_GHOST) p.ghostFade = GHOST_SEPARATE_TICKS;
  p.effect = PU_NONE;
  p.effectTicks = 0;
}

/** Pudră proteică: the size moves toward its target (big while it lasts) over PROTEIN_GROW_TICKS. */
function grow(p: PlayerState): void {
  const target = p.effect === PU_PROTEIN ? TUNING.proteinSizePct : 100;
  if (p.sizePct === target) return;
  const step = Math.max(1, idiv(Math.abs(TUNING.proteinSizePct - 100) + PROTEIN_GROW_TICKS - 1, PROTEIN_GROW_TICKS));
  p.sizePct = p.sizePct < target ? Math.min(target, p.sizePct + step) : Math.max(target, p.sizePct - step);
}

/** Whether a car overlaps any other (non-ghost) car still on the ring. */
function overlapsSomeone(p: PlayerState, players: PlayerState[]): boolean {
  const rp = carRadius(p);
  return players.some((q) => {
    if (q.id === p.id || !q.alive || isGhost(q)) return false;
    const r = rp + carRadius(q);
    return dist2(p.x, p.y, q.x, q.y) < r * r;
  });
}

/**
 * Start of a fighting tick, before the cars move: timers run down, giants grow or shrink and the
 * oil puddles grip. Returns the cars standing on someone else's puddle (driveCar gives them almost
 * no grip; a ghost too, it drives on the floor).
 */
export function powerupsBeforeDrive(state: GameState, players: PlayerState[], events: GameEvent[]): Set<string> {
  const oiled = new Set<string>();
  if (!roundPowerups(state)) return oiled;
  for (const p of players) {
    if (p.oilTicks > 0) p.oilTicks--;
    if (p.confusedTicks > 0) p.confusedTicks--;
    if (p.effectTicks > 0) {
      p.effectTicks--;
      if (p.effectTicks === 0) {
        events.push({ type: 'effectEnd', playerId: p.id, kind: p.effect });
        endEffect(p);
      }
    }
    grow(p);
  }
  const r2 = TUNING.oilRadius * TUNING.oilRadius;
  for (const p of players) {
    if (!p.alive) continue;
    for (const owner of players) {
      if (owner.id === p.id || owner.oilTicks <= 0) continue;
      if (dist2(p.x, p.y, owner.oilX, owner.oilY) > r2) continue;
      oiled.add(p.id);
      // Sliding off the ring from someone's puddle is their knockout (within the usual window).
      markHit(p, owner, state.tick, true);
      break;
    }
  }
  return oiled;
}

/**
 * After the collisions, before the eliminations: cars pick up what they drive over (lower slot
 * first when two reach it on the same tick), then power-ups age, vanish, or appear.
 */
export function powerupsAfterCollide(state: GameState, players: PlayerState[], events: GameEvent[]): void {
  if (!roundPowerups(state)) return;
  // A reappeared ghost is an ordinary car again once it is clear of everyone (or after a second).
  for (const p of players) {
    if (p.ghostFade <= 0) continue;
    p.ghostFade--;
    if (!p.alive || !overlapsSomeone(p, players)) p.ghostFade = 0;
  }
  for (let i = 0; i < POWERUP_SLOTS; i++) {
    const item = powerupAt(state, i);
    if (item.kind === PU_NONE) continue;
    const taker = players.find((p) => {
      const reach = carRadius(p) + POWERUP_RADIUS;
      return p.alive && dist2(p.x, p.y, item.x, item.y) <= reach * reach;
    });
    if (taker) {
      setPowerup(state, i, EMPTY);
      pickUp(state, taker, item.kind, players, events);
      continue;
    }
    // Gone when its time is up or when the shrinking ring passes over it.
    item.ticks--;
    const outside = outsideArena(item.x, item.y, state.ringRadius, state.arenaMap);
    setPowerup(state, i, item.ticks <= 0 || outside ? EMPTY : item);
  }

  state.puTimer--;
  if (state.puTimer > 0) return;
  if (spawn(state, players, events)) {
    const { minGap, maxGap } = powerupTiming(state);
    state.puTimer = minGap + nextInt(state, maxGap - minGap + 1);
  } else {
    state.puTimer = POWERUP_RETRY_TICKS;
  }
}

/** A random free spot inside the current ring, away from the edge, the cars and the other power-up. */
function spawn(state: GameState, players: PlayerState[], events: GameEvent[]): boolean {
  let free = -1;
  for (let i = 0; i < powerupSlots(state) && free < 0; i++) if (powerupAt(state, i).kind === PU_NONE) free = i;
  if (free < 0) return false;
  const others = livePowerups(state);
  if (isRaceMap(state.arenaMap)) {
    const startIdx = nextInt(state, RACE_POWERUP_SPOTS.length);
    for (let attempt = 0; attempt < RACE_POWERUP_SPOTS.length; attempt++) {
      const spot = RACE_POWERUP_SPOTS[(startIdx + attempt) % RACE_POWERUP_SPOTS.length]!;
      const x = spot.x * 256;
      const y = spot.y * 256;
      const nearCar = players.some((p) => p.alive && dist2(p.x, p.y, x, y) < POWERUP_CAR_CLEARANCE * POWERUP_CAR_CLEARANCE);
      const nearItem = others.some((o) => dist2(o.x, o.y, x, y) < POWERUP_SPACING * POWERUP_SPACING);
      if (nearCar || nearItem) continue;
      const kind = RACE_POWERUP_KINDS[nextInt(state, RACE_POWERUP_KINDS.length)]!;
      setPowerup(state, free, { kind, x, y, ticks: POWERUP_LIFETIME_TICKS * 2 });
      events.push({ type: 'powerupSpawn', kind, x, y });
      return true;
    }
    return false;
  }
  const maxR = state.ringRadius - POWERUP_EDGE_MARGIN;
  if (maxR <= 0) return false;
  for (let attempt = 0; attempt < POWERUP_SPAWN_TRIES; attempt++) {
    const angle = nextInt(state, ANGLE_STEPS);
    // The square root of a uniform draw spreads them evenly over the disc's area.
    const r = isqrt(nextInt(state, maxR * maxR));
    const x = idiv(r * icos(angle), TRIG_ONE);
    const y = idiv(r * isin(angle), TRIG_ONE);
    if (state.arenaMap === 'winter' && arenaLimit(x, y, state.ringRadius, state.arenaMap) - r < POWERUP_EDGE_MARGIN) continue;
    if (state.arenaMap === 'salina' && nearSalinaPillar(x, y, state.ringRadius, POWERUP_RADIUS + CAR_RADIUS)) continue;
    const nearCar = players.some((p) => p.alive && dist2(p.x, p.y, x, y) < POWERUP_CAR_CLEARANCE * POWERUP_CAR_CLEARANCE);
    const nearItem = others.some((o) => dist2(o.x, o.y, x, y) < POWERUP_SPACING * POWERUP_SPACING);
    if (nearCar || nearItem) continue;
    const kinds = state.arenaMap === 'winter' ? WINTER_POWERUP_KINDS : POWERUP_KINDS;
    const kind = kinds[nextInt(state, kinds.length)]!;
    setPowerup(state, free, { kind, x, y, ticks: POWERUP_LIFETIME_TICKS });
    events.push({ type: 'powerupSpawn', kind, x, y });
    return true;
  }
  return false;
}

/** Takes effect at once. Lasting effects replace the car's current one; horn and oil are instant. */
function pickUp(state: GameState, p: PlayerState, kind: number, players: PlayerState[], events: GameEvent[]): void {
  events.push({ type: 'pickup', playerId: p.id, kind });
  p.pickups++;
  if (kind === PU_HORN) {
    honk(state, p, players, events);
  } else if (kind === PU_WINTER_BELL) {
    p.boostTicks = Math.max(p.boostTicks, BOOST_TICKS);
  } else if (kind === PU_OIL) {
    // Dropped right behind the car, so the owner drives away from it.
    const back = carRadius(p) + TUNING.oilRadius;
    p.oilX = p.x - idiv(back * icos(p.heading), TRIG_ONE);
    p.oilY = p.y - idiv(back * isin(p.heading), TRIG_ONE);
    p.oilTicks = TUNING.oilTicks;
  } else {
    endEffect(p);
    if (kind === PU_GHOST) p.ghostFade = 0; // still a ghost: nothing to drift apart from yet
    p.effect = kind;
    p.effectTicks = effectDuration(kind);
  }
}

/** Claxon de TIR: every car within reach is shoved away, harder the closer it is; counts as a hit. A ghost feels nothing. */
function honk(state: GameState, p: PlayerState, players: PlayerState[], events: GameEvent[]): void {
  events.push({ type: 'horn', playerId: p.id, x: p.x, y: p.y });
  const radius = TUNING.hornRadius;
  for (const q of players) {
    if (q.id === p.id || !q.alive || isGhost(q)) continue;
    let dx = q.x - p.x;
    let dy = q.y - p.y;
    let d = isqrt(dx * dx + dy * dy);
    if (d >= radius) continue;
    if (d === 0) {
      dx = 1;
      dy = 0;
      d = 1;
    }
    // Linear falloff with distance; heavier cars (boost, Mici) move less.
    const push = idiv(idiv(TUNING.hornPush * (radius - d), radius) * CAR_MASS, massOf(q));
    q.vx += idiv(push * dx, d);
    q.vy += idiv(push * dy, d);
    q.slideTicks = SLIDE_TICKS;
    markHit(q, p, state.tick);
  }
}

/**
 * Colac de salvare, instead of an elimination: the car is put back just inside the ring and
 * bounced toward the center; the lifebuoy is used up. Returns whether it saved the car.
 */
export function rescue(state: GameState, p: PlayerState, events: GameEvent[]): boolean {
  if (!roundPowerups(state) || p.effect !== PU_LIFEBUOY) return false;
  const r = Math.max(1, isqrt(p.x * p.x + p.y * p.y));
  const back = Math.max(0, arenaLimit(p.x, p.y, state.ringRadius, state.arenaMap) - 2 * CAR_RADIUS);
  p.x = idiv(p.x * back, r);
  p.y = idiv(p.y * back, r);
  p.vx = -idiv(p.x * TUNING.lifebuoyBounce, Math.max(1, back));
  p.vy = -idiv(p.y * TUNING.lifebuoyBounce, Math.max(1, back));
  if (back === 0) {
    p.vx = 0;
    p.vy = 0;
  }
  p.slideTicks = 0;
  p.effect = PU_NONE;
  p.effectTicks = 0;
  events.push({ type: 'saved', playerId: p.id });
  return true;
}
