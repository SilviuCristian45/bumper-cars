import Phaser from 'phaser';
import {
  FP,
  SALINA_PILLAR_RADIUS_PX,
  SALINA_PILLARS,
  SALINA_VENT_RADIUS_PX,
  SALINA_VENTS,
  salinaPillarActive,
} from '@masinute/shared';
import { reducedEffects } from '../settings';
import { ARENA_CX, ARENA_CY, ARENA_R, DEPTH, GAME_H, GAME_W, RIM_W } from './layout';

// Salina Turda (2D): marbled stratified salt cavern floor over the glowing Terezia subterranean lake,
// warm amber mine chandelier lights around the timber-salt rim, 3 turquoise brine boost vents,
// and 3 faceted glowing salt crystal bumper pillars that retract as the ring shrinks.

const LAMP_COUNT = 36;
const LAMP_COLORS = [0xffcf70, 0x45e8dc, 0xffa94d, 0x9ef8ee];
const FLOOR_KEY = 'salina-floor';

function ensureSalinaFloor(scene: Phaser.Scene): string {
  if (scene.textures.exists(FLOOR_KEY)) return FLOOR_KEY;
  const size = Math.ceil((ARENA_R + RIM_W + 44) * 2);
  const tex = scene.textures.createCanvas(FLOOR_KEY, size, size)!;
  const g = tex.context;
  const c = size / 2;

  // Subterranean Terezia brine lake halo outside the timber deck.
  const lake = g.createRadialGradient(c, c, ARENA_R * 0.85, c, c, c);
  lake.addColorStop(0, '#0f3f4a');
  lake.addColorStop(0.75, '#0a222b');
  lake.addColorStop(1, '#081018');
  g.fillStyle = lake;
  g.fillRect(0, 0, size, size);

  // Subtle wooden walkway planks sticking out from the mine rim (Salina Turda's signature timber piers).
  g.save();
  g.translate(c, c);
  g.fillStyle = '#4e3523';
  g.strokeStyle = '#291a10';
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    g.save();
    g.rotate((i * Math.PI) / 3 + Math.PI / 6);
    g.fillRect(ARENA_R + RIM_W - 6, -18, 38, 36);
    g.strokeRect(ARENA_R + RIM_W - 6, -18, 38, 36);
    g.restore();
  }
  g.restore();

  // Outer carved salt & timber rim.
  g.beginPath();
  g.arc(c, c, ARENA_R + RIM_W, 0, Math.PI * 2);
  g.fillStyle = '#36271e';
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#6c4d35';
  g.stroke();

  // Marbled stratified salt cavern floor inside the ring.
  g.save();
  g.beginPath();
  g.arc(c, c, ARENA_R, 0, Math.PI * 2);
  g.clip();

  const floorGrad = g.createRadialGradient(c, c, 20, c, c, ARENA_R);
  floorGrad.addColorStop(0, '#46525e');
  floorGrad.addColorStop(0.55, '#2b333e');
  floorGrad.addColorStop(1, '#191f28');
  g.fillStyle = floorGrad;
  g.fillRect(c - ARENA_R, c - ARENA_R, ARENA_R * 2, ARENA_R * 2);

  // Iconic wavy salt strata bands (grey, crystalline white, warm salt amber).
  for (let row = -ARENA_R; row <= ARENA_R; row += 16) {
    g.beginPath();
    for (let x = -ARENA_R; x <= ARENA_R; x += 20) {
      const wave = Math.sin(x * 0.018 + row * 0.04) * 9 + Math.cos(x * 0.009 - row * 0.02) * 5;
      if (x === -ARENA_R) g.moveTo(c + x, c + row + wave);
      else g.lineTo(c + x, c + row + wave);
    }
    g.strokeStyle = Math.abs(row) % 48 < 16 ? 'rgba(218, 232, 240, 0.14)' : 'rgba(255, 206, 130, 0.08)';
    g.lineWidth = Math.abs(row) % 32 < 16 ? 5 : 2.5;
    g.stroke();
  }

  // Subtle central rosette engraved in the salt floor.
  g.strokeStyle = 'rgba(130, 230, 224, 0.2)';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(c, c, 64, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(c, c, 172, 0, Math.PI * 2);
  g.strokeStyle = 'rgba(255, 207, 112, 0.14)';
  g.stroke();
  g.restore();

  // Inner crystalline edge.
  g.beginPath();
  g.arc(c, c, ARENA_R, 0, Math.PI * 2);
  g.lineWidth = 3;
  g.strokeStyle = '#6fe6dc';
  g.stroke();

  tex.refresh();
  return FLOOR_KEY;
}

/** Lobby background when Salina Turda is selected: cavern strata, hanging light bars, subterranean wheel & lake. */
export function drawSalinaBackdrop(scene: Phaser.Scene): Phaser.GameObjects.Layer {
  const layer = scene.add.layer();
  const g = scene.add.graphics();
  // Deep cavern background
  g.fillStyle(0x0a131c, 1);
  g.fillRect(0, 0, GAME_W, GAME_H);

  // Stratified salt cavern walls on left and right
  for (let y = 0; y < GAME_H; y += 22) {
    g.lineStyle(y % 44 === 0 ? 5 : 2, y % 66 === 0 ? 0x627788 : 0x3b4856, 0.25);
    g.beginPath();
    for (let x = 0; x <= GAME_W; x += 40) {
      const wy = y + Math.sin(x * 0.01 + y * 0.03) * 14;
      if (x === 0) g.moveTo(x, wy);
      else g.lineTo(x, wy);
    }
    g.strokePath();
  }

  // Iconic Salina Turda hanging vertical light columns
  for (let i = 0; i < 9; i++) {
    const x = (GAME_W / 10) * (i + 1);
    const len = 140 + (i % 3) * 55;
    g.lineStyle(8, 0xffd27d, 0.12);
    g.lineBetween(x, 0, x, len);
    g.lineStyle(2.5, 0xfff0c2, 0.65);
    g.lineBetween(x, 0, x, len);
  }

  // Subtle silhouette of Salina Turda's underground Ferris wheel in the background
  const wx = GAME_W * 0.8;
  const wy = GAME_H * 0.56;
  const wr = 155;
  g.lineStyle(3, 0x45e8dc, 0.24);
  g.strokeCircle(wx, wy, wr);
  g.strokeCircle(wx, wy, wr * 0.72);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.lineBetween(wx, wy, wx + Math.cos(a) * wr, wy + Math.sin(a) * wr);
    g.fillStyle(0xffcf70, 0.55);
    g.fillCircle(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr, 4.5);
  }

  // Glowing turquoise subterranean Terezia salt lake at the bottom
  g.fillStyle(0x0d3a46, 0.7);
  g.fillRect(0, GAME_H - 120, GAME_W, 120);
  g.lineStyle(2, 0x45e8dc, 0.35);
  g.lineBetween(0, GAME_H - 120, GAME_W, GAME_H - 120);

  layer.add(g);
  return layer;
}

export class SalinaArena {
  private readonly shrink: Phaser.GameObjects.Graphics;
  private readonly vents: Phaser.GameObjects.Graphics;
  private readonly pillars: Phaser.GameObjects.Graphics;
  private readonly lamps: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene) {
    scene.add.image(ARENA_CX, ARENA_CY, ensureSalinaFloor(scene)).setDepth(DEPTH.floor);
    this.shrink = scene.add.graphics().setDepth(DEPTH.shrink);
    this.vents = scene.add.graphics().setDepth(DEPTH.marks);
    this.pillars = scene.add.graphics().setDepth(DEPTH.carTop);
    this.lamps = scene.add.graphics().setDepth(DEPTH.lights);
  }

  update(time: number, radiusPx: number, previewPx = 0): void {
    const reduced = reducedEffects();
    const radiusFp = Math.round(radiusPx * FP);

    // Lost floor darkening + glowing shrink edge
    this.shrink.clear();
    if (radiusPx < ARENA_R - 0.5) {
      this.shrink.fillStyle(0x071a22, 0.76);
      this.shrink.beginPath();
      this.shrink.arc(ARENA_CX, ARENA_CY, ARENA_R + 2, 0, Math.PI * 2);
      this.shrink.arc(ARENA_CX, ARENA_CY, Math.max(0, radiusPx), 0, Math.PI * 2, true);
      this.shrink.fillPath();

      const pulse = reduced ? 0.85 : 0.65 + 0.25 * Math.sin(time / 140);
      this.shrink.lineStyle(5, 0xff5a70, pulse);
      this.shrink.strokeCircle(ARENA_CX, ARENA_CY, radiusPx);
    } else if (previewPx > 0) {
      const pulse = reduced ? 0.8 : 0.55 + 0.3 * Math.sin(time / 150);
      this.shrink.lineStyle(4, 0xffcf70, pulse);
      this.shrink.strokeCircle(ARENA_CX, ARENA_CY, previewPx);
    }

    // Glowing turquoise brine boost vents
    this.vents.clear();
    const ventPulse = reduced ? 0.75 : 0.6 + 0.3 * Math.sin(time / 180);
    for (const v of SALINA_VENTS) {
      if (Math.hypot(v.x, v.y) + SALINA_VENT_RADIUS_PX > radiusPx) continue;
      const vx = ARENA_CX + v.x;
      const vy = ARENA_CY + v.y;
      this.vents.fillStyle(0x16c9bd, 0.24);
      this.vents.fillCircle(vx, vy, SALINA_VENT_RADIUS_PX);
      this.vents.lineStyle(3, 0x5df7ec, ventPulse);
      this.vents.strokeCircle(vx, vy, SALINA_VENT_RADIUS_PX);
      const innerR = reduced ? SALINA_VENT_RADIUS_PX * 0.52 : ((time * 0.03) % SALINA_VENT_RADIUS_PX);
      this.vents.lineStyle(2, 0xb8fff9, Math.max(0.15, 1 - innerR / SALINA_VENT_RADIUS_PX));
      this.vents.strokeCircle(vx, vy, innerR);
    }

    // Faceted glowing salt crystal bumper pillars
    this.pillars.clear();
    const glow = reduced ? 0.85 : 0.72 + 0.22 * Math.sin(time / 220);
    for (const p of SALINA_PILLARS) {
      if (!salinaPillarActive(p, radiusFp)) continue;
      const px = ARENA_CX + p.x;
      const py = ARENA_CY + p.y;
      const r = SALINA_PILLAR_RADIUS_PX;

      // Ground halo
      this.pillars.fillStyle(0x45e8dc, 0.2 * glow);
      this.pillars.fillCircle(px, py, r + 9);

      // Crystal hexagonal base
      this.drawHex(this.pillars, px, py, r, 0x26414f, 0x9ef8ee, 3);
      // Inner salt crystal facets
      this.drawHex(this.pillars, px, py, r * 0.65, 0x7ce6e2, 0xffffff, 2);
      // Warm subterranean amber core glint
      this.pillars.fillStyle(0xfff1c9, glow);
      this.pillars.fillCircle(px, py, r * 0.26);
    }

    // Chasing amber & turquoise mine rim lamps
    this.lamps.clear();
    const step = reduced ? 0 : Math.floor(time / 180);
    for (let i = 0; i < LAMP_COUNT; i++) {
      const a = (i / LAMP_COUNT) * Math.PI * 2;
      const lx = ARENA_CX + Math.cos(a) * (ARENA_R + RIM_W * 0.55);
      const ly = ARENA_CY + Math.sin(a) * (ARENA_R + RIM_W * 0.55);
      const lit = reduced || (i + step) % 3 === 0;
      const col = LAMP_COLORS[i % LAMP_COLORS.length]!;
      if (lit) {
        this.lamps.fillStyle(col, 0.26);
        this.lamps.fillCircle(lx, ly, 10);
      }
      this.lamps.fillStyle(col, lit ? 1 : 0.32);
      this.lamps.fillCircle(lx, ly, 4.2);
    }
  }

  private drawHex(g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number, fill: number, stroke: number, lineW: number): void {
    g.fillStyle(fill, 0.96);
    g.lineStyle(lineW, stroke, 0.95);
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fillPath();
    g.strokePath();
  }
}
