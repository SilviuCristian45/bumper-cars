import * as THREE from 'three';
import {
  ANGLE_STEPS,
  ARENA_RADIUS_PX,
  FP,
  PLAYER_COLORS,
  POWERUP_BLINK_TICKS,
  PU_GHOST,
  RACE_BOOST_PADS,
  RACE_HALF_WIDTH,
  RACE_HALF_WIDTH_PX,
  RACE_TRACK_POINTS,
  SALINA_PILLAR_RADIUS,
  SALINA_PILLARS,
  SALINA_VENT_RADIUS,
  SALINA_VENTS,
  salinaPillarActive,
  isRaceMap,
  mapRadius,
  TICK_RATE,
  TUNING,
  WINTER_ICE,
  WINTER_OUTLINE,
  carRadius,
  livePowerups,
  sortedPlayers,
  type GameState,
  type ArenaMap,
} from '@masinute/shared';
import { isTouch } from '@client/device';
import type { RenderView } from '@client/net/view';
import { POWERUP_INFO, hexColor } from '@client/render/powerupInfo';
import { el } from '@client/ui/el';
import { powerupIcon } from './textures';

/** CSS size of the map: smaller on phones, where it shares the top corner with the buttons. */
const SIZE = isTouch ? 108 : 160;
/** Room between the ring's full radius and the map's edge, CSS pixels. */
const PAD = 5;
/** Power-up icons on the map, CSS pixels across. */
const ICON = isTouch ? 15 : 20;
/** Cars are drawn at least this big (CSS pixels, radius) so they read at a glance. */
const MIN_CAR = isTouch ? 3.5 : 4.5;

function traceArena(g: CanvasRenderingContext2D, radius: number, map: ArenaMap): void {
  g.beginPath();
  if (map === 'winter') {
    const s = radius / ARENA_RADIUS_PX;
    for (const [x, y] of WINTER_OUTLINE) g.lineTo(x * s, y * s);
    g.closePath();
  } else g.arc(0, 0, radius, 0, Math.PI * 2);
}

/**
 * The ring seen from above in a corner: the live floor (shrinking with the ring), oil puddles, the power-ups
 * as their 2D icons, every car still on the ring as an arrow in its color (the own one outlined). Turned with
 * the camera, so the map's up is where the camera looks. Others' ghosts are not on it (they are invisible).
 */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly dir = new THREE.Vector3();
  private clock = 0;
  private dpr = 0;

  constructor(private readonly meId: string) {
    this.canvas = el('canvas', { class: 'minimap' });
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    this.g = this.canvas.getContext('2d');
    document.body.append(this.canvas);
  }

  update(state: Readonly<GameState>, view: RenderView, camera: THREE.Camera, shown: boolean, dt: number): void {
    const visible = shown && (state.phase === 'playing' || state.phase === 'intermission');
    this.canvas.hidden = !visible;
    if (!visible || !this.g) return;
    this.clock += dt;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.canvas.width = this.canvas.height = Math.round(SIZE * dpr);
    }

    const g = this.g;
    const half = SIZE / 2;
    const scale = (half - PAD) / mapRadius(state.arenaMap); // CSS pixels per sub-unit
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, SIZE, SIZE);

    // Backing disc and the platform at its full size (the floor lost to the ring stays dark).
    g.fillStyle = 'rgba(18, 10, 36, 0.72)';
    g.beginPath();
    g.arc(half, half, half, 0, Math.PI * 2);
    g.fill();

    // Map up = the camera's direction on the floor (world x, z = sim x, y; canvas y grows down like sim y).
    camera.getWorldDirection(this.dir);
    const turn = -Math.PI / 2 - Math.atan2(this.dir.z, this.dir.x);
    g.translate(half, half);
    g.rotate(turn);
    g.scale(scale, scale);

    const full = mapRadius(state.arenaMap);
    const race = isRaceMap(state.arenaMap);
    if (race) {
      // Draw the Transfăgărășan mountain circuit ribbon, Start/Finish bar, and turbo pads.
      g.beginPath();
      RACE_TRACK_POINTS.forEach(([x, y], i) => {
        if (i === 0) g.moveTo(x * FP, y * FP);
        else g.lineTo(x * FP, y * FP);
      });
      g.closePath();
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.lineWidth = RACE_HALF_WIDTH * 2.1;
      g.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      g.stroke();
      g.lineWidth = RACE_HALF_WIDTH * 1.75;
      g.strokeStyle = '#2a3444';
      g.stroke();

      // Start/Finish bar at (0, 500)
      g.strokeStyle = '#ffd166';
      g.lineWidth = 18 * FP;
      g.beginPath();
      g.moveTo(0, (500 - (RACE_HALF_WIDTH_PX - 4)) * FP);
      g.lineTo(0, (500 + (RACE_HALF_WIDTH_PX - 4)) * FP);
      g.stroke();

      // Turbo boost pads
      g.fillStyle = '#38bdf8';
      for (const pad of RACE_BOOST_PADS) {
        g.beginPath();
        g.arc(pad.x * FP, pad.y * FP, 30 * FP, 0, Math.PI * 2);
        g.fill();
      }
    } else {
      g.fillStyle = 'rgba(70, 52, 96, 0.55)';
      traceArena(g, full, state.arenaMap);
      g.fill();
      const ring = view.ringRadius;
      const shrunk = ring < full - 1;
      const winter = state.arenaMap === 'winter';
      const salina = state.arenaMap === 'salina';
      g.fillStyle = winter ? 'rgba(140, 213, 227, 0.64)' : salina ? 'rgba(72, 102, 118, 0.72)' : 'rgba(150, 140, 175, 0.5)';
      traceArena(g, ring, state.arenaMap);
      g.fill();
      g.lineWidth = (shrunk ? 2 : 1.5) / scale;
      g.strokeStyle = shrunk ? '#ff4d5e' : salina ? 'rgba(111, 230, 220, 0.85)' : 'rgba(255, 209, 102, 0.8)';
      g.stroke();
      if (winter) {
        const s = ring / ARENA_RADIUS_PX;
        g.fillStyle = '#427bb8';
        for (const { x, y, rx, ry } of WINTER_ICE) {
          g.beginPath();
          g.ellipse(x * s, y * s, rx * s, ry * s, 0, 0, Math.PI * 2);
          g.fill();
        }
      } else if (salina) {
        g.fillStyle = 'rgba(22, 201, 189, 0.45)';
        for (const v of SALINA_VENTS) {
          if (Math.hypot(v.x * FP, v.y * FP) + SALINA_VENT_RADIUS > ring) continue;
          g.beginPath();
          g.arc(v.x * FP, v.y * FP, SALINA_VENT_RADIUS, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = '#b4fff8';
        for (const p of SALINA_PILLARS) {
          if (!salinaPillarActive(p, ring)) continue;
          g.beginPath();
          g.arc(p.x * FP, p.y * FP, SALINA_PILLAR_RADIUS, 0, Math.PI * 2);
          g.fill();
        }
      }
    }

    const players = sortedPlayers(state as GameState);
    g.fillStyle = 'rgba(20, 8, 34, 0.85)';
    for (const p of players) {
      if (p.oilTicks <= 0) continue;
      g.beginPath();
      g.arc(p.oilX, p.oilY, TUNING.oilRadius, 0, Math.PI * 2);
      g.fill();
    }

    // Icons stay upright whatever the map's turn.
    const iconSize = ICON / scale;
    for (const pu of livePowerups(state)) {
      if (pu.ticks < POWERUP_BLINK_TICKS && Math.floor(this.clock * 8) % 2 === 0) continue;
      const icon = powerupIcon(pu.kind);
      g.save();
      g.translate(pu.x, pu.y);
      g.rotate(-turn);
      const s = iconSize * (1 + Math.sin(this.clock * 6) * 0.06);
      if (icon) g.drawImage(icon, -s / 2, -s / 2, s, s);
      else {
        g.fillStyle = hexColor(POWERUP_INFO[pu.kind]?.color ?? 0xffffff);
        g.beginPath();
        g.arc(0, 0, s / 3, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    // The own car last, on top of the rest.
    const order = [...players.filter((p) => p.id !== this.meId), ...players.filter((p) => p.id === this.meId)];
    for (const p of order) {
      if (!p.alive || p.left) continue;
      const pose = view.poses.get(p.id);
      if (!pose) continue;
      const me = p.id === this.meId;
      g.globalAlpha = 1;
      if (p.effect === PU_GHOST) {
        const flicker = p.effectTicks < TICK_RATE && Math.floor(this.clock * 12) % 2 === 0;
        if (!me && !flicker) continue;
        g.globalAlpha = me && !flicker ? 0.45 : 0.8;
      }
      const r = Math.max(carRadius(p), MIN_CAR / scale) * (me ? 1.25 : 1);
      const a = (pose.heading / ANGLE_STEPS) * Math.PI * 2;
      g.save();
      g.translate(pose.x, pose.y);
      g.rotate(a);
      g.beginPath();
      g.moveTo(r * 1.35, 0);
      g.lineTo(-r * 0.9, r * 0.95);
      g.lineTo(-r * 0.5, 0);
      g.lineTo(-r * 0.9, -r * 0.95);
      g.closePath();
      g.fillStyle = hexColor(PLAYER_COLORS[p.slot % PLAYER_COLORS.length]!);
      g.fill();
      g.lineJoin = 'round';
      g.lineWidth = (me ? 2 : 1) / scale;
      g.strokeStyle = me ? '#ffffff' : 'rgba(0, 0, 0, 0.6)';
      g.stroke();
      g.restore();
    }
    g.globalAlpha = 1;
  }

  dispose(): void {
    this.canvas.remove();
  }
}
