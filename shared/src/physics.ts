import {
  BOOST_TICKS,
  BUMP_EVENT_MIN,
  CAR_MASS,
  CAR_RADIUS,
  FP,
  GHOST_SEPARATE_STEP,
  HIT_MIN_SPEED,
  INPUT_MAX,
  MAX_REVERSE_SPEED,
  PU_GHOST,
  PU_MICI,
  PU_PROTEIN,
  PU_SODA,
  PU_SPRINGS,
  PU_TUICA,
  PU_WINTER_CHAINS,
  PU_WINTER_COOKIE,
  REVERSE_ACCEL,
  SLIDE_TICKS,
  TURN_FULL_SPEED,
} from './constants';
import { icos, idiv, isin, isqrt, TRIG_ONE, wrapAngle } from './fixed';
import {
  onSalinaVent,
  outsideArena,
  SALINA_PILLAR_RADIUS,
  SALINA_PILLARS,
  salinaPillarActive,
  type ArenaMap,
} from './arenaMap';
import {
  nearestTrackPoint,
  RACE_ACCEL_PCT,
  RACE_BOOST_PADS,
  RACE_BOOST_SPEED_PCT,
  RACE_HALF_WIDTH,
  RACE_SPEED_PCT,
} from './raceTrack';
import { TUNING } from './tuning';
import type { GameEvent, PlayerState } from './types';

// Car physics in integers: cars are discs with a heading. Everything is truncated toward zero
// with idiv, never with bitwise operators.

/** Speed along the heading (negative when rolling backwards). */
export function forwardSpeed(p: PlayerState): number {
  return idiv(p.vx * icos(p.heading) + p.vy * isin(p.heading), TRIG_ONE);
}

/** Moves `v` toward zero by per-mille `k`, at least by 1, never past zero. */
function decay(v: number, k: number): number {
  if (v === 0) return 0;
  const d = Math.max(Math.abs(idiv(v * k, 1000)), 1);
  return v > 0 ? Math.max(v - d, 0) : Math.min(v + d, 0);
}

/** Acceleration in percent: Mici a bit slower, Suc Zero Zahăr quicker, Pudră proteică a bit slower. */
function accelPct(p: PlayerState): number {
  if (p.effect === PU_MICI) return TUNING.miciSpeedPct;
  if (p.effect === PU_SODA) return TUNING.sodaAccelPct;
  if (p.effect === PU_PROTEIN) return TUNING.proteinAccelPct;
  return 100;
}

/** Top speed in percent: Mici slower, Suc Zero Zahăr much faster. */
function topSpeedPct(p: PlayerState): number {
  if (p.effect === PU_MICI) return TUNING.miciSpeedPct;
  if (p.effect === PU_SODA) return TUNING.sodaSpeedPct;
  return 100;
}

/** The car's radius: CAR_RADIUS, bigger while Pudră proteică lasts (exactly CAR_RADIUS at 100%). */
export function carRadius(p: Readonly<PlayerState>): number {
  return p.sizePct === 100 ? CAR_RADIUS : idiv(CAR_RADIUS * p.sizePct, 100);
}

/** Fantomă: nothing touches it and it touches nothing. */
export function isGhost(p: Readonly<PlayerState>): boolean {
  return p.effect === PU_GHOST;
}

/** Scales by a percent, exact when it is 100 (power-ups off: the numbers stay what they were). */
function pct(v: number, percent: number): number {
  return percent === 100 ? v : idiv(v * percent, 100);
}

/**
 * Steering, throttle, boost, friction and grip for one tick, then the move. `oiled`: on someone's
 * oil puddle, the car barely grips sideways.
 */
export function driveCar(p: PlayerState, oiled = false, onIce = false, raceMode = false): void {
  const fwd0 = forwardSpeed(p);

  // Turning: possible on the spot, quicker when moving; reversed when rolling backwards, like a car.
  const speedFactor = Math.min(Math.abs(fwd0), TURN_FULL_SPEED);
  const turnRate = TUNING.turnStill + idiv((TUNING.turnMoving - TUNING.turnStill) * speedFactor, TURN_FULL_SPEED);
  // Țuică: the steering is reversed for a while.
  const held = p.confusedTicks > 0 ? -p.steer : p.steer;
  const steer = fwd0 < -TURN_FULL_SPEED / 4 ? -held : held;
  p.heading = wrapAngle(p.heading + idiv(steer * turnRate, INPUT_MAX));

  const cos = icos(p.heading);
  const sin = isin(p.heading);
  let fwd = idiv(p.vx * cos + p.vy * sin, TRIG_ONE);
  let side = idiv(-p.vx * sin + p.vy * cos, TRIG_ONE);

  let accel = 0;
  const baseAccel = raceMode ? pct(TUNING.accel, RACE_ACCEL_PCT) : TUNING.accel;
  if (p.throttle > 0) accel = idiv(p.throttle * pct(baseAccel, accelPct(p)), INPUT_MAX);
  else if (p.throttle < 0) accel = idiv(p.throttle * (fwd > 0 ? TUNING.brake : REVERSE_ACCEL), INPUT_MAX);
  if (p.boostTicks > 0) {
    accel += raceMode ? pct(TUNING.boostAccel, RACE_ACCEL_PCT) : TUNING.boostAccel;
    p.boostTicks--;
  }
  // Braking never flips the car into reverse within the same tick.
  if (p.throttle < 0 && fwd > 0 && fwd + accel < 0) fwd = 0;
  else fwd += accel;
  if (p.throttle <= 0 || fwd < 0) fwd = decay(fwd, TUNING.friction);
  else fwd = fwd - idiv(fwd * TUNING.friction, 1000);
  // Suc Zero Zahăr: less grip on top of the speed, hard to keep on the ring.
  const normalGrip = p.slideTicks > 0 ? TUNING.gripHit : TUNING.grip;
  const grip = p.effect === PU_WINTER_CHAINS ? pct(normalGrip, 155) : onIce ? pct(normalGrip, 52) : normalGrip;
  side = decay(side, oiled ? TUNING.oilGrip : p.effect === PU_SODA ? pct(grip, TUNING.sodaGripPct) : grip);
  if (p.slideTicks > 0) p.slideTicks--;
  if (fwd < -MAX_REVERSE_SPEED) fwd = -MAX_REVERSE_SPEED;

  p.vx = idiv(fwd * cos - side * sin, TRIG_ONE);
  p.vy = idiv(fwd * sin + side * cos, TRIG_ONE);
  const boostCap = raceMode ? pct(TUNING.boostMaxSpeed, RACE_BOOST_SPEED_PCT) : TUNING.boostMaxSpeed;
  const topCap = raceMode ? pct(TUNING.maxSpeed, RACE_SPEED_PCT) : TUNING.maxSpeed;
  if (p.boostTicks > 0) limitSpeed(p, boostCap, true);
  else limitSpeed(p, pct(topCap, topSpeedPct(p)), false);

  p.x += p.vx;
  p.y += p.vy;
}

/**
 * Scales the velocity down to `max`: at once (`hard`, the boost cap), or by a twelfth per tick,
 * so after a boost or a big hit the car slows back to MAX_SPEED smoothly.
 */
function limitSpeed(p: PlayerState, max: number, hard: boolean): void {
  const sp = isqrt(p.vx * p.vx + p.vy * p.vy);
  if (sp <= max) return;
  const target = hard ? max : Math.max(max, sp - idiv(sp, 12));
  p.vx = idiv(p.vx * target, sp);
  p.vy = idiv(p.vy * target, sp);
}

/** A boosting car is heavier; Mici double that again; a giant's mass grows with its size. */
export function massOf(p: PlayerState): number {
  const base = p.boostTicks > 0 ? TUNING.boostMass : CAR_MASS;
  if (p.effect === PU_MICI) return pct(base, TUNING.miciMassPct);
  if (p.sizePct !== 100 || p.effect === PU_PROTEIN) return pct(base, giantMassPct(p));
  return base;
}

/** Pudră proteică: full proteinMassPct at full size, in proportion while growing or shrinking. */
function giantMassPct(p: PlayerState): number {
  const span = TUNING.proteinSizePct - 100;
  if (span <= 0) return p.effect === PU_PROTEIN ? TUNING.proteinMassPct : 100;
  const grown = Math.min(Math.max(p.sizePct - 100, 0), span);
  return 100 + idiv((TUNING.proteinMassPct - 100) * grown, span);
}

/**
 * Elastic collision between two discs, with mass (a boosting car is heavier) and restitution,
 * plus positional separation. Marks hits for knockout credit. Callers go through pairs in slot
 * order so the result is deterministic.
 */
export function collide(a: PlayerState, b: PlayerState, tick: number, events: GameEvent[]): void {
  // Fantomă or a car that has already finished the race: passes through everyone, both ways.
  if (isGhost(a) || isGhost(b) || a.racePlace > 0 || b.racePlace > 0) return;
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const ra = carRadius(a);
  const minDist = ra + carRadius(b);
  const d2 = dx * dx + dy * dy;
  if (d2 >= minDist * minDist) return;
  let dist = isqrt(d2);
  if (dist === 0) {
    // Exactly on top of each other: push apart along x, lower slot to the left.
    dx = 1;
    dy = 0;
    dist = 1;
  }
  // Unit normal from a to b, scaled by TRIG_ONE.
  const nx = idiv(dx * TRIG_ONE, dist);
  const ny = idiv(dy * TRIG_ONE, dist);
  const ma = massOf(a);
  const mb = massOf(b);
  const overlap = minDist - dist;

  // A ghost that just reappeared on top of a car: they drift apart a little every tick, no impulse, no credit.
  if (a.ghostFade > 0 || b.ghostFade > 0) {
    const half = idiv(overlap, 2);
    const stepA = Math.min(overlap - half, GHOST_SEPARATE_STEP);
    const stepB = Math.min(half, GHOST_SEPARATE_STEP);
    a.x -= idiv(stepA * nx, TRIG_ONE);
    a.y -= idiv(stepA * ny, TRIG_ONE);
    b.x += idiv(stepB * nx, TRIG_ONE);
    b.y += idiv(stepB * ny, TRIG_ONE);
    return;
  }

  // Separate them in proportion to the other's mass.
  const pushA = idiv(overlap * mb, ma + mb);
  const pushB = overlap - pushA;
  a.x -= idiv(pushA * nx, TRIG_ONE);
  a.y -= idiv(pushA * ny, TRIG_ONE);
  b.x += idiv(pushB * nx, TRIG_ONE);
  b.y += idiv(pushB * ny, TRIG_ONE);

  // Approach speeds along the normal: how fast each one drives into the other.
  const approachA = idiv(a.vx * nx + a.vy * ny, TRIG_ONE);
  const approachB = -idiv(b.vx * nx + b.vy * ny, TRIG_ONE);
  const closing = approachA + approachB;
  if (closing <= 0) return; // already moving apart

  // Knockout credit: whoever drove into the other hard enough hit them; if neither did,
  // the faster of the two counts as the hitter.
  const aHits = approachA >= HIT_MIN_SPEED || (approachB < HIT_MIN_SPEED && approachA > approachB);
  const bHits = approachB >= HIT_MIN_SPEED || (approachA < HIT_MIN_SPEED && approachB > approachA);

  // Impulse J = (1 + e) * closing * ma * mb / (ma + mb); a loses J/ma along n, b gains J/mb.
  // Bară cu arcuri: the hitter's springs shove the other car harder (the hitter's own share stays).
  const impulse = idiv((100 + TUNING.restitution) * closing * ma * mb, 100 * (ma + mb));
  const toA = impactOn(a, b, bHits, impulse);
  const toB = impactOn(b, a, aHits, impulse);
  a.vx -= idiv(toA * nx, ma * TRIG_ONE);
  a.vy -= idiv(toA * ny, ma * TRIG_ONE);
  b.vx += idiv(toB * nx, mb * TRIG_ONE);
  b.vy += idiv(toB * ny, mb * TRIG_ONE);

  if (aHits) markHit(b, a, tick);
  if (bHits) markHit(a, b, tick);
  if (impulse >= BUMP_EVENT_MIN) {
    if (aHits) b.slideTicks = SLIDE_TICKS;
    if (bHits) a.slideTicks = SLIDE_TICKS;
  }

  if (impulse >= BUMP_EVENT_MIN) {
    if (aHits) a.bumps++;
    if (bHits) b.bumps++;
    const cx = a.x + idiv(ra * nx, TRIG_ONE);
    const cy = a.y + idiv(ra * ny, TRIG_ONE);
    if (aHits) powerHit(a, b, cx, cy, events);
    if (bHits) powerHit(b, a, cx, cy, events);
    events.push({
      type: 'bump',
      a: a.id,
      b: b.id,
      x: cx,
      y: cy,
      force: impulse,
    });
  }
}

function impactOn(victim: PlayerState, hitter: PlayerState, hit: boolean, impulse: number): number {
  const push = hit && hitter.effect === PU_SPRINGS ? pct(impulse, TUNING.springsPct) : impulse;
  return victim.effect === PU_WINTER_COOKIE ? pct(push, 56) : push;
}

/** What a real hit by `hitter` does with its power-up: Țuică passes on (reversed steering), springs go boing. */
function powerHit(hitter: PlayerState, victim: PlayerState, x: number, y: number, events: GameEvent[]): void {
  if (hitter.effect === PU_TUICA) {
    victim.confusedTicks = TUNING.tuicaConfuseTicks;
    hitter.effect = 0;
    hitter.effectTicks = 0;
    events.push({ type: 'confused', playerId: victim.id, byId: hitter.id });
  } else if (hitter.effect === PU_SPRINGS) {
    events.push({ type: 'spring', playerId: hitter.id, x, y });
  }
}

/** Credit for a knockout within HIT_CREDIT_TICKS (a collision, the horn, someone's oil). */
export function markHit(victim: PlayerState, hitter: PlayerState, tick: number, oil = false): void {
  victim.lastHitBy = hitter.id;
  victim.lastHitTick = tick;
  victim.lastHitOil = oil;
}

/** True once the car's center is beyond the playable boundary. */
export function isOutside(p: PlayerState, ringRadius: number, map: ArenaMap = 'classic'): boolean {
  return outsideArena(p.x, p.y, ringRadius, map);
}

/** Salina Turda: brine geyser vent surges the car forward along its heading (capped at boost speed). */
export function applySalinaVent(p: PlayerState, ringRadius: number): void {
  if (!onSalinaVent(p.x, p.y, ringRadius)) return;
  const fx = icos(p.heading);
  const fy = isin(p.heading);
  const surge = 220;
  p.vx += idiv(fx * surge, TRIG_ONE);
  p.vy += idiv(fy * surge, TRIG_ONE);
  const speed = isqrt(p.vx * p.vx + p.vy * p.vy);
  const cap = TUNING.boostMaxSpeed;
  if (speed > cap) {
    p.vx = idiv(p.vx * cap, speed);
    p.vy = idiv(p.vy * cap, speed);
  }
}

/**
 * Salina Turda: elastic pinball bounce off active salt crystal pillars.
 * Preserves lastHitBy so players can bank-shot rivals off a pillar straight out of the ring!
 */
export function collideSalinaPillars(p: PlayerState, ringRadius: number, events: GameEvent[]): void {
  if (isGhost(p)) return;
  const r = carRadius(p);
  const minDist = r + SALINA_PILLAR_RADIUS;
  const minDist2 = minDist * minDist;

  for (const pillar of SALINA_PILLARS) {
    if (!salinaPillarActive(pillar, ringRadius)) continue;
    const px = pillar.x * FP;
    const py = pillar.y * FP;
    const dx = p.x - px;
    const dy = p.y - py;
    const d2 = dx * dx + dy * dy;
    if (d2 >= minDist2) continue;

    let nx: number;
    let ny: number;
    let dist: number;
    if (d2 === 0) {
      nx = TRIG_ONE;
      ny = 0;
      dist = 0;
    } else {
      dist = isqrt(d2);
      nx = idiv(dx * TRIG_ONE, dist);
      ny = idiv(dy * TRIG_ONE, dist);
    }

    // Push car cleanly outside the pillar.
    const overlap = minDist - dist;
    p.x += idiv(overlap * nx, TRIG_ONE);
    p.y += idiv(overlap * ny, TRIG_ONE);

    // Velocity along outward normal; only bounce if approaching the pillar.
    const vn = idiv(p.vx * nx + p.vy * ny, TRIG_ONE);
    if (vn < 0) {
      // Pinball bounce: reflect with 1.35x restitution plus a minimum kick for crisp feel.
      const rebound = Math.max(950, idiv(-vn * 235, 100));
      p.vx += idiv(rebound * nx, TRIG_ONE);
      p.vy += idiv(rebound * ny, TRIG_ONE);
      const speed = isqrt(p.vx * p.vx + p.vy * p.vy);
      const cap = TUNING.boostMaxSpeed;
      if (speed > cap) {
        p.vx = idiv(p.vx * cap, speed);
        p.vy = idiv(p.vy * cap, speed);
      }
      p.slideTicks = Math.max(p.slideTicks, idiv(SLIDE_TICKS, 2));
      const cx = px + idiv(SALINA_PILLAR_RADIUS * nx, TRIG_ONE);
      const cy = py + idiv(SALINA_PILLAR_RADIUS * ny, TRIG_ONE);
      events.push({ type: 'spring', playerId: p.id, x: cx, y: cy });
    }
  }
}

/**
 * Transfăgărășan racing mode: glowing turbo chevron pads surge the car forward along the pad's heading.
 * Triggers the standard boost state briefly so flame FX & speed cap engage cleanly.
 */
export function applyRaceBoostPad(p: PlayerState, events: GameEvent[]): void {
  if (p.racePlace > 0) return;
  for (const pad of RACE_BOOST_PADS) {
    const px = pad.x * FP;
    const py = pad.y * FP;
    const r = (pad.radiusPx + 14) * FP;
    const dx = p.x - px;
    const dy = p.y - py;
    if (dx * dx + dy * dy > r * r) continue;
    const wasBoosting = p.boostTicks > 0;
    p.boostTicks = Math.max(p.boostTicks, Math.min(BOOST_TICKS, 6));
    const fx = icos(pad.heading);
    const fy = isin(pad.heading);
    const surge = 440;
    p.vx += idiv(fx * surge, TRIG_ONE);
    p.vy += idiv(fy * surge, TRIG_ONE);
    const speed = isqrt(p.vx * p.vx + p.vy * p.vy);
    const cap = pct(TUNING.boostMaxSpeed, RACE_BOOST_SPEED_PCT);
    if (speed > cap) {
      p.vx = idiv(p.vx * cap, speed);
      p.vy = idiv(p.vy * cap, speed);
    }
    if (!wasBoosting) events.push({ type: 'boost', playerId: p.id });
    return;
  }
}

/**
 * Transfăgărășan racing mode: elastic mountain guardrails keep cars inside the road corridor.
 * Reflects outward velocity softly and trims a little tangential speed so clean driving beats wall-riding.
 */
export function collideRaceGuardrails(p: PlayerState, events: GameEvent[]): void {
  const proj = nearestTrackPoint(p.x, p.y);
  const maxOffset = Math.max(FP, RACE_HALF_WIDTH - carRadius(p));
  if (proj.dist2 <= maxOffset * maxOffset) return;

  const dist = Math.max(1, isqrt(proj.dist2));
  // Unit normal pointing INWARD from the car toward the centerline.
  const nx = idiv((proj.cx - p.x) * TRIG_ONE, dist);
  const ny = idiv((proj.cy - p.y) * TRIG_ONE, dist);
  const excess = dist - maxOffset;
  p.x += idiv(excess * nx, TRIG_ONE);
  p.y += idiv(excess * ny, TRIG_ONE);

  // Velocity along inward normal; negative means driving into the barrier.
  const vn = idiv(p.vx * nx + p.vy * ny, TRIG_ONE);
  if (vn < 0) {
    // Bounce softly (0.45 restitution -> total normal change 1.45 * |vn|) + slight tangential friction (92%).
    const bounce = idiv(-vn * 145, 100);
    p.vx = idiv(p.vx * 92, 100) + idiv(bounce * nx, TRIG_ONE);
    p.vy = idiv(p.vy * 92, 100) + idiv(bounce * ny, TRIG_ONE);
    const impact = -vn;
    if (impact >= 520 && p.racePlace === 0) {
      const wx = p.x - idiv(carRadius(p) * nx, TRIG_ONE);
      const wy = p.y - idiv(carRadius(p) * ny, TRIG_ONE);
      events.push({ type: 'wallBump', playerId: p.id, x: wx, y: wy, force: impact });
    }
  }
}
