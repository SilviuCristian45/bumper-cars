import { FP, TICK_RATE } from './constants';
import { ANGLE_STEPS, iatan2, icos, idiv, isin, isqrt, TRIG_ONE, wrapAngle } from './fixed';
import { sortedPlayers } from './match';
import type { GameState, PlayerState } from './types';

// Transfăgărășan Nocturn — closed mountain racing circuit in pure integer fixed-point math.
// No float trig, no Math.pow, no bitwise operators (deterministic across client and server).

/** Half-width of the asphalt road (px). Total width = 216 px (~4.9 car diameters). */
export const RACE_HALF_WIDTH_PX = 108;
export const RACE_HALF_WIDTH = RACE_HALF_WIDTH_PX * FP;

/** Racing speed / acceleration / boost-cap multipliers (percent) applied only on race circuits. */
export const RACE_SPEED_PCT = 120;
export const RACE_ACCEL_PCT = 120;
export const RACE_BOOST_SPEED_PCT = 114;

/** Total laps per race round. */
export const RACE_LAPS = 3;
/** Ordered checkpoint sectors around the loop (0..3); must pass 0 -> 1 -> 2 -> 3 -> 0 per lap. */
export const RACE_CHECKPOINTS = 4;
/** Grace period after 1st place crosses the finish line before the round concludes. */
export const RACE_FINISH_GRACE_TICKS = 10 * TICK_RATE;
/** Safety time limit for a race round (2 minutes). */
export const RACE_TIME_LIMIT_TICKS = 120 * TICK_RATE;
/** Mario-Kart-style placement points for places 1..6. */
export const RACE_PLACE_POINTS: readonly number[] = [5, 3, 2, 1, 0, 0];

/** Raw control polyline (px), clockwise on screen (+x East, +y South), starting at Start/Finish (0, 500) going East. */
const RAW_CONTROL_POINTS: readonly (readonly [number, number])[] = [
  [0, 500],       // Start / Finish line
  [200, 500],     // Main straight
  [410, 500],     // Main straight end
  [650, 445],     // Turn 1 entry (East sweeping bend)
  [820, 280],     // Turn 1 apex
  [860, 45],      // East climb straight
  [790, -200],    // North-East curve
  [610, -415],    // North-East summit
  [350, -505],    // High mountain ridge straight
  [105, -455],    // Serpentine entry
  [-25, -215],    // Serpentine dip East (Bâlea Lac overlook)
  [-250, -205],   // Serpentine dip West
  [-395, -445],   // Serpentine exit climb
  [-635, -500],   // West Summit
  [-835, -340],   // West cliff entry
  [-855, -75],    // West cliff descent
  [-675, 115],    // Hairpin inner apex (Ac de păr)
  [-820, 325],    // Lower hairpin outer bend
  [-655, 485],    // Final turn onto main straight
  [-380, 500],    // Start straight approach
  [-180, 500],    // Starting grid straight
];

/** One integer Chaikin corner-cutting pass for smooth, drivable mountain curves while keeping the start straight flat. */
function smoothClosedLoop(pts: readonly (readonly [number, number])[]): readonly (readonly [number, number])[] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[(i + 1) % n]!;
    // Keep the exact start/finish point at index 0 on the straight!
    if (i === 0) {
      out.push([ax, ay]);
      out.push([idiv(ax + 3 * bx, 4), idiv(ay + 3 * by, 4)]);
    } else if (i === n - 1) {
      out.push([idiv(3 * ax + bx, 4), idiv(3 * ay + by, 4)]);
    } else {
      out.push([idiv(3 * ax + bx, 4), idiv(3 * ay + by, 4)]);
      out.push([idiv(ax + 3 * bx, 4), idiv(ay + 3 * by, 4)]);
    }
  }
  return out;
}

/** Smoothed closed-loop centerline points in pixels. Segment 0 starts at Start/Finish (0, 500) heading East. */
export const RACE_TRACK_POINTS: readonly (readonly [number, number])[] = smoothClosedLoop(RAW_CONTROL_POINTS);

interface TrackSegment {
  readonly ax: number; // sub-units
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly dx: number;
  readonly dy: number;
  readonly lenPx: number;
  readonly lenFp: number;
  readonly cumStartPx: number;
  readonly heading: number; // angle steps 0..1023
}

/** Precomputed integer segment data for fast fixed-point track projection. */
const SEGMENTS: readonly TrackSegment[] = (() => {
  const out: TrackSegment[] = [];
  const n = RACE_TRACK_POINTS.length;
  let cum = 0;
  for (let i = 0; i < n; i++) {
    const [axPx, ayPx] = RACE_TRACK_POINTS[i]!;
    const [bxPx, byPx] = RACE_TRACK_POINTS[(i + 1) % n]!;
    const dxPx = bxPx - axPx;
    const dyPx = byPx - ayPx;
    const lenPx = Math.max(1, isqrt(dxPx * dxPx + dyPx * dyPx));
    const ax = axPx * FP;
    const ay = ayPx * FP;
    const bx = bxPx * FP;
    const by = byPx * FP;
    out.push({
      ax,
      ay,
      bx,
      by,
      dx: bx - ax,
      dy: by - ay,
      lenPx,
      lenFp: lenPx * FP,
      cumStartPx: cum,
      heading: iatan2(dyPx, dxPx),
    });
    cum += lenPx;
  }
  return out;
})();

/** Total circuit centerline length in pixels. */
export const RACE_TOTAL_LENGTH_PX: number = SEGMENTS.reduce((sum, s) => sum + s.lenPx, 0);

/** Number of segments in the smoothed circuit loop. */
export const RACE_SEGMENT_COUNT = SEGMENTS.length;

/** Bounding box radius (px) for minimap and shadow camera sizing. */
export const RACE_BOUNDS_RADIUS_PX = 960;

/** Returns the centerline point & heading at a given fraction (0..999) of the loop. */
export function pointAtProgress(perMille: number): { xPx: number; yPx: number; heading: number; segIdx: number } {
  const target = idiv(((perMille % 1000) + 1000) % 1000 * RACE_TOTAL_LENGTH_PX, 1000);
  for (let i = 0; i < SEGMENTS.length; i++) {
    const s = SEGMENTS[i]!;
    if (target <= s.cumStartPx + s.lenPx || i === SEGMENTS.length - 1) {
      const local = Math.max(0, Math.min(s.lenPx, target - s.cumStartPx));
      const xPx = idiv(s.ax + idiv(s.dx * local, s.lenPx), FP);
      const yPx = idiv(s.ay + idiv(s.dy * local, s.lenPx), FP);
      return { xPx, yPx, heading: s.heading, segIdx: i };
    }
  }
  const s = SEGMENTS[0]!;
  return { xPx: idiv(s.ax, FP), yPx: idiv(s.ay, FP), heading: s.heading, segIdx: 0 };
}

export interface RaceBoostPad {
  readonly x: number; // px
  readonly y: number; // px
  readonly heading: number; // angle steps
  readonly radiusPx: number;
}

export const RACE_BOOST_PAD_RADIUS_PX = 34;

/** 5 glowing turbo chevron pads placed on key straights & corner exits around Transfăgărășan. */
export const RACE_BOOST_PADS: readonly RaceBoostPad[] = [55, 225, 405, 685, 895].map((pm) => {
  const pt = pointAtProgress(pm);
  return { x: pt.xPx, y: pt.yPx, heading: pt.heading, radiusPx: RACE_BOOST_PAD_RADIUS_PX };
});

/** 10 Mario-Kart-style power-up spawn locations distributed around the circuit (px). */
export const RACE_POWERUP_SPOTS: readonly { readonly x: number; readonly y: number }[] = [
  115, 195, 295, 375, 485, 565, 650, 745, 835, 935,
].map((pm, idx) => {
  const pt = pointAtProgress(pm);
  // Alternate slightly left/right of the centerline so players can pick racing lines for items.
  const lateral = idx % 2 === 0 ? 28 : -28;
  const nx = -isin(pt.heading);
  const ny = icos(pt.heading);
  return {
    x: pt.xPx + idiv(nx * lateral, TRIG_ONE),
    y: pt.yPx + idiv(ny * lateral, TRIG_ONE),
  };
});

/** Staggered 2x3 F1-style starting grid right behind Start/Finish (0, 500), all facing East (heading 0). */
export const RACE_GRID_SPOTS: readonly { readonly x: number; readonly y: number; readonly heading: number }[] = [
  { x: -64, y: 462, heading: 0 },
  { x: -96, y: 538, heading: 0 },
  { x: -144, y: 462, heading: 0 },
  { x: -176, y: 538, heading: 0 },
  { x: -224, y: 462, heading: 0 },
  { x: -256, y: 538, heading: 0 },
];

export interface TrackProjection {
  /** Closest segment index in RACE_TRACK_POINTS. */
  segIdx: number;
  /** Closest point on centerline in sub-units. */
  cx: number;
  cy: number;
  /** Squared distance from (x, y) to (cx, cy) in sub-units^2. */
  dist2: number;
  /** Progress along loop in [0, 999] where 0 = Start/Finish line. */
  rawProgress: number;
  /** Checkpoint sector 0..3. */
  sector: number;
  /** Forward heading of the closest segment (angle steps). */
  heading: number;
}

/** Projects a simulation position (x, y in sub-units) onto the nearest point on the Transfăgărășan centerline. */
export function nearestTrackPoint(x: number, y: number): TrackProjection {
  let bestSeg = 0;
  let bestCx = SEGMENTS[0]!.ax;
  let bestCy = SEGMENTS[0]!.ay;
  let bestDist2 = Number.MAX_SAFE_INTEGER;
  let bestLocalT = 0; // 0..1024 along the winning segment

  for (let i = 0; i < SEGMENTS.length; i++) {
    const s = SEGMENTS[i]!;
    // Scale down to pixel-ish precision before squaring so dot products stay well under 2^53.
    const rx = idiv(x - s.ax, 16);
    const ry = idiv(y - s.ay, 16);
    const dx = idiv(s.dx, 16);
    const dy = idiv(s.dy, 16);
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 0) {
      const dot = rx * dx + ry * dy;
      if (dot <= 0) t = 0;
      else if (dot >= len2) t = 1024;
      else t = idiv(dot * 1024, len2);
    }
    const cx = s.ax + idiv(s.dx * t, 1024);
    const cy = s.ay + idiv(s.dy * t, 1024);
    const ex = x - cx;
    const ey = y - cy;
    const d2 = ex * ex + ey * ey;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestSeg = i;
      bestCx = cx;
      bestCy = cy;
      bestLocalT = t;
    }
  }

  const seg = SEGMENTS[bestSeg]!;
  const distAlongPx = seg.cumStartPx + idiv(seg.lenPx * bestLocalT, 1024);
  const rawProgress = Math.min(999, Math.max(0, idiv(distAlongPx * 1000, RACE_TOTAL_LENGTH_PX)));
  const sector = Math.min(RACE_CHECKPOINTS - 1, idiv(rawProgress * RACE_CHECKPOINTS, 1000));

  return {
    segIdx: bestSeg,
    cx: bestCx,
    cy: bestCy,
    dist2: bestDist2,
    rawProgress,
    sector,
    heading: seg.heading,
  };
}

/** Segment centerline waypoint (in sub-units) `ahead` segments forward from `segIdx`, with optional lateral offset (px). */
export function trackLookahead(segIdx: number, ahead: number, lateralPx = 0): { x: number; y: number; heading: number } {
  const idx = ((segIdx + ahead) % SEGMENTS.length + SEGMENTS.length) % SEGMENTS.length;
  const s = SEGMENTS[idx]!;
  if (lateralPx === 0) return { x: s.bx, y: s.by, heading: s.heading };
  const nx = -isin(s.heading);
  const ny = icos(s.heading);
  return {
    x: s.bx + idiv(nx * lateralPx * FP, TRIG_ONE),
    y: s.by + idiv(ny * lateralPx * FP, TRIG_ONE),
    heading: s.heading,
  };
}

/** Heading of segment `segIdx` (angle steps 0..1023). */
export function segmentHeading(segIdx: number): number {
  const idx = ((segIdx % SEGMENTS.length) + SEGMENTS.length) % SEGMENTS.length;
  return SEGMENTS[idx]!.heading;
}

/**
 * Continuous progress score for a player on the current lap (0..1149), monotonic from the starting
 * grid through the finish line and immune to reversing across the start line.
 */
export function computeLapProgress(raceCheck: number, rawProgress: number): number {
  const GRID_START = 850;
  const GRID_BAND = 1000 - GRID_START; // 150
  if (raceCheck === 0) {
    // Still behind the start/finish line on the starting grid (rawProgress 850..999 -> 0..149)
    if (rawProgress >= GRID_START) return rawProgress - GRID_START;
    // Normal progress in sector 0 (0..299 -> 150..449); reversing further back clamps to 0.
    if (rawProgress < 320) return GRID_BAND + rawProgress;
    return 0;
  }
  // Once past CP1, clamp within a generous window around the expected sector so skips never inflate rank.
  const minRaw = Math.max(0, idiv((raceCheck - 1) * 1000, RACE_CHECKPOINTS));
  const maxRaw = Math.min(999, idiv((raceCheck + 1) * 1000, RACE_CHECKPOINTS) + 60);
  const clamped = rawProgress < minRaw ? minRaw : rawProgress > maxRaw ? maxRaw : rawProgress;
  return GRID_BAND + clamped;
}

/** Sortable race rank score (higher = further ahead). Finished cars outrank active cars. */
export function raceRankScore(p: Readonly<PlayerState>): number {
  if (p.left) return -1;
  if (p.racePlace > 0) return 1_000_000 - p.racePlace * 1000;
  return p.raceLap * 10_000 + p.raceCheck * 1500 + p.raceProgress;
}

/** Live race positions (1st..Nth) of all non-left players. */
export function raceOrder(state: Readonly<GameState>): PlayerState[] {
  return sortedPlayers(state as GameState)
    .filter((p) => !p.left)
    .sort((a, b) => raceRankScore(b) - raceRankScore(a) || a.slot - b.slot);
}

/** 1-indexed live position of a player in the current race (0 if not found or left). */
export function racePositionOf(state: Readonly<GameState>, playerId: string): number {
  const idx = raceOrder(state).findIndex((p) => p.id === playerId);
  return idx >= 0 ? idx + 1 : 0;
}

/** Once 1st place finishes, returns the fightTick at which the grace period ends (0 if nobody finished yet). */
export function raceFinishDeadline(state: Readonly<GameState>): number {
  let first = 0;
  for (const p of Object.values(state.players)) {
    if (p.racePlace === 1 && p.raceFinishTick > 0) {
      first = p.raceFinishTick;
      break;
    }
  }
  return first > 0 ? first + RACE_FINISH_GRACE_TICKS : 0;
}

/** Wrap angle difference helper exposed for race geometry callers. */
export function wrapRaceHeading(h: number): number {
  return wrapAngle(h);
}

/** Road angle steps constant for convenience. */
export const RACE_ANGLE_STEPS = ANGLE_STEPS;
