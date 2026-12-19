import { FP, RING_RADIUS } from './constants';
import { idiv, isqrt } from './fixed';

export type ArenaMap = 'classic' | 'winter';
export const ARENA_MAPS = ['classic', 'winter'] as const;
export const ARENA_RADIUS_PX = RING_RADIUS / FP;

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
