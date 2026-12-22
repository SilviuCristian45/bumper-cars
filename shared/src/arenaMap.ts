import { FP, RING_RADIUS } from './constants';
import { ANGLE_STEPS, icos, idiv, isin, isqrt, TRIG_ONE } from './fixed';

export type ArenaMap = 'classic' | 'winter' | 'salina' | 'transfagarasan';
export const ARENA_MAPS = ['classic', 'winter', 'salina', 'transfagarasan'] as const;
export const ARENA_RADIUS_PX = RING_RADIUS / FP;

/** True when the map is a circuit racing mode (laps, checkpoints, guardrails) instead of ring knockout. */
export function isRaceMap(map: ArenaMap): boolean {
  return map === 'transfagarasan';
}

/** Salina Turda: 3 elastic salt crystal pillars arranged around the chamber (px). */
export const SALINA_PILLAR_RADIUS_PX = 24;
export const SALINA_PILLAR_RADIUS = SALINA_PILLAR_RADIUS_PX * FP;
export const SALINA_PILLARS: readonly { readonly x: number; readonly y: number }[] = [
  { x: 0, y: -172 },
  { x: 149, y: 86 },
  { x: -149, y: 86 },
];

/** Salina Turda: 3 glowing brine geyser vents that give cars a speed surge (px). */
export const SALINA_VENT_RADIUS_PX = 30;
export const SALINA_VENT_RADIUS = SALINA_VENT_RADIUS_PX * FP;
export const SALINA_VENTS: readonly { readonly x: number; readonly y: number }[] = [
  { x: 134, y: -77 },
  { x: -134, y: -77 },
  { x: 0, y: 155 },
];

/** A salt pillar stays up while the ring covers it with margin; once the ring shrinks past it, it sinks. */
export function salinaPillarActive(pillar: { readonly x: number; readonly y: number }, ringRadius: number): boolean {
  const dist = isqrt(pillar.x * pillar.x + pillar.y * pillar.y) * FP;
  return dist + SALINA_PILLAR_RADIUS + 8 * FP <= ringRadius;
}

/** True when (x, y) is within `clearance` sub-units of any active salt pillar. */
export function nearSalinaPillar(x: number, y: number, ringRadius: number, clearance: number): boolean {
  const limit = SALINA_PILLAR_RADIUS + clearance;
  const limit2 = limit * limit;
  for (const p of SALINA_PILLARS) {
    if (!salinaPillarActive(p, ringRadius)) continue;
    const dx = x - p.x * FP;
    const dy = y - p.y * FP;
    if (dx * dx + dy * dy < limit2) return true;
  }
  return false;
}

/** True when (x, y) is over an active brine boost vent inside Salina Turda. */
export function onSalinaVent(x: number, y: number, ringRadius: number): boolean {
  const r2 = SALINA_VENT_RADIUS * SALINA_VENT_RADIUS;
  for (const v of SALINA_VENTS) {
    const dist = isqrt(v.x * v.x + v.y * v.y) * FP;
    if (dist + SALINA_VENT_RADIUS > ringRadius) continue;
    const dx = x - v.x * FP;
    const dy = y - v.y * FP;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}
/** The winter outline is drawn on a 360 px design disc and played this much larger (percent). */
export const WINTER_SCALE_PCT = 180;

/** Ring radius at the start of a round, in simulation sub-units. */
export function mapRadius(map: ArenaMap): number {
  if (map === 'transfagarasan') return 960 * FP;
  return map === 'winter' ? idiv(RING_RADIUS * WINTER_SCALE_PCT, 100) : RING_RADIUS;
}

/** How much the map's design coordinates are scaled up in play and in drawings. */
export function mapScale(map: ArenaMap): number {
  return map === 'winter' ? WINTER_SCALE_PCT / 100 : 1;
}

/** Full-size outline, clockwise in simulation coordinates. Each edge is visible from the center. */
export const WINTER_OUTLINE: readonly (readonly [number, number])[] = [
  [337, 0], [339, 67], [320, 126], [280, 175], [214, 185], [170, 204], [143, 263], [86, 314],
  [10, 332], [-54, 308], [-105, 245], [-165, 220], [-222, 235], [-285, 200], [-327, 134], [-347, 59],
  [-343, -14], [-319, -78], [-275, -116], [-222, -130], [-193, -171], [-184, -235], [-150, -292], [-91, -326],
  [-18, -336], [55, -315], [99, -267], [148, -240], [216, -244], [276, -214], [323, -153], [344, -79],
];

export const WINTER_TUNNELS = [
  { x: -145, y: 80, turn: -18, length: 112, width: 96 },
  { x: 148, y: -108, turn: 66, length: 118, width: 96 },
] as const;

export const WINTER_ICE = [
  { x: -88, y: -146, rx: 65, ry: 28 },
  { x: 66, y: 132, rx: 72, ry: 35 },
  { x: 182, y: 38, rx: 48, ry: 28 },
] as const;

export const WINTER_DECORATIONS = [
  ['tree', -275, -198, 1.15], ['tree', -329, -167, 0.8], ['tree', -229, -267, 1.03],
  ['tree', -379, 71, 0.75], ['tree', -325, 228, 0.86], ['tree', -268, 283, 1.12],
  ['tree', -197, 308, 0.84], ['tree', 231, 278, 1.25], ['tree', 294, 230, 0.83],
  ['tree', 375, 131, 0.9], ['tree', 273, -285, 0.96], ['tree', 208, -304, 0.74],
  ['tree', 124, -331, 1.02], ['tree', 90, 352, 0.68], ['tree', -74, 361, 0.72],
  ['snowman', -220, -201, 0.92], ['snowman', 281, 191, 1.08], ['snowman', 339, -204, 0.93],
  ['sleigh', -301, -238, 1.05], ['sleigh', 224, 222, 1], ['sleigh', 103, -289, 0.8],
  ['cookie', -246, 245, 1], ['cookie', 173, -272, 1.12], ['cookie', 174, 309, 0.9],
] as const;

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function winterEdge(x: number, y: number): readonly [number, number] {
  for (let i = 0; i < WINTER_OUTLINE.length; i++) {
    const [ax, ay] = WINTER_OUTLINE[i]!;
    const [bx, by] = WINTER_OUTLINE[(i + 1) % WINTER_OUTLINE.length]!;
    const left = cross(ax, ay, x, y);
    const right = cross(x, y, bx, by);
    if (left >= 0 && right >= 0) return [cross(ax, ay, bx, by), left + right];
  }
  return [0, 0];
}

/** Distance to the playable boundary along the ray through (x, y), in simulation sub-units. */
export function arenaLimit(x: number, y: number, radius: number, map: ArenaMap): number {
  if (map !== 'winter' || (x === 0 && y === 0)) return radius;
  const [area, direction] = winterEdge(x, y);
  return direction > 0 ? idiv(radius * area * isqrt(x * x + y * y), ARENA_RADIUS_PX * direction) : radius;
}

/** Exact edge check for the scaled polygon without an angle approximation. */
export function outsideArena(x: number, y: number, radius: number, map: ArenaMap): boolean {
  if (map === 'transfagarasan') return false;
  if (map !== 'winter') return x * x + y * y > radius * radius;
  const [area, direction] = winterEdge(x, y);
  return ARENA_RADIUS_PX * direction > radius * area;
}

/** The ice patches shrink with the play surface so their visible outlines stay playable. */
export function onWinterIce(x: number, y: number, radius: number): boolean {
  if (radius <= 0) return false;
  const fullX = idiv(x * RING_RADIUS, radius);
  const fullY = idiv(y * RING_RADIUS, radius);
  return WINTER_ICE.some(({ x: cx, y: cy, rx, ry }) => {
    const dx = (fullX - cx * FP) * ry;
    const dy = (fullY - cy * FP) * rx;
    const extent = rx * ry * FP;
    return dx * dx + dy * dy <= extent * extent;
  });
}

type Decoration = readonly [kind: 'tree' | 'snowman' | 'sleigh' | 'cookie', x: number, y: number, scale: number];

/** More props on the banks of the big clearing, spread around the outline (design coordinates). */
export const WINTER_FAR_DECORATIONS: readonly Decoration[] = (() => {
  const kinds = ['tree', 'tree', 'tree', 'snowman', 'tree', 'sleigh', 'tree', 'cookie'] as const;
  const out: Decoration[] = [];
  const count = 64;
  for (let i = 0; i < count; i++) {
    const angle = idiv((i * 5 + ((i * 7) % 5)) * ANGLE_STEPS, count * 5);
    const dx = idiv(icos(angle) * 1000, TRIG_ONE);
    const dy = idiv(isin(angle) * 1000, TRIG_ONE);
    const edge = arenaLimit(dx, dy, RING_RADIUS, 'winter') / FP;
    const dist = edge + 38 + ((i * 37) % 64);
    const kind = kinds[i % kinds.length]!;
    out.push([kind, Math.round((dx / 1000) * dist), Math.round((dy / 1000) * dist), 0.7 + ((i * 13) % 6) / 10]);
  }
  return out;
})();