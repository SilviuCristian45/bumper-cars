import Phaser from 'phaser';
import {
  ANGLE_STEPS,
  FP,
  nearestTrackPoint,
  RACE_BOOST_PADS,
  RACE_HALF_WIDTH_PX,
  RACE_TRACK_POINTS,
} from '@masinute/shared';
import { reducedEffects } from '../settings';
import { ARENA_CX, ARENA_CY, DEPTH, GAME_H, GAME_W } from './layout';

// Transfăgărășan Nocturn (2D): dark Carpathian mountain night circuit with red-white racing curbs,
// dashed centerline, checkered Start/Finish line, glacial Bâlea Lac, alpine pines, and 5 animated turbo pads.

const TRACK_KEY = 'transfagarasan-track';
const TEX_HALF = 1120; // covers [-1120, 1120] px around (0, 0)

function traceLoop(g: CanvasRenderingContext2D, c: number): void {
  g.beginPath();
  RACE_TRACK_POINTS.forEach(([x, y], i) => {
    if (i === 0) g.moveTo(c + x, c + y);
    else g.lineTo(c + x, c + y);
  });
  g.closePath();
}

function ensureTransfagarasanTrack(scene: Phaser.Scene): string {
  if (scene.textures.exists(TRACK_KEY)) return TRACK_KEY;
  const size = TEX_HALF * 2;
  const tex = scene.textures.createCanvas(TRACK_KEY, size, size)!;
  const g = tex.context;
  const c = TEX_HALF;

  // Midnight alpine valley floor
  const bg = g.createRadialGradient(c, c, 120, c, c, TEX_HALF);
  bg.addColorStop(0, '#102432');
  bg.addColorStop(0.65, '#0b1824');
  bg.addColorStop(1, '#070d1f');
  g.fillStyle = bg;
  g.fillRect(0, 0, size, size);

  // Moonlit Bâlea Lac in the central basin
  g.save();
  g.translate(c + 65, c + 80);
  g.scale(1.25, 0.85);
  const lake = g.createRadialGradient(0, 0, 20, 0, 0, 200);
  lake.addColorStop(0, '#1e6e94');
  lake.addColorStop(0.75, '#104966');
  lake.addColorStop(1, 'rgba(16, 73, 102, 0)');
  g.fillStyle = lake;
  g.beginPath();
  g.arc(0, 0, 200, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // Cabana Bâlea roof silhouette + warm light glow
  g.fillStyle = '#5c371e';
  g.fillRect(c - 228, c + 70, 66, 48);
  g.strokeStyle = '#cbd5e1';
  g.lineWidth = 3;
  g.strokeRect(c - 228, c + 70, 66, 48);
  g.fillStyle = 'rgba(255, 210, 125, 0.35)';
  g.beginPath();
  g.arc(c - 195, c + 94, 48, 0, Math.PI * 2);
  g.fill();

  // Alpine pine silhouettes scattered safely outside the road corridor
  for (let i = 0; i < 110; i++) {
    const a = ((i * 137.5) % 360) * (Math.PI / 180);
    const dist = i % 3 === 0 ? 180 + ((i * 47) % 240) : 960 + ((i * 67) % 130);
    const x = Math.round(Math.cos(a) * dist);
    const y = Math.round(Math.sin(a) * dist);
    if (Math.hypot(x - 65, y - 80) < 265) continue;
    const proj = nearestTrackPoint(x * FP, y * FP);
    const safe = (RACE_HALF_WIDTH_PX + 42) * FP;
    if (proj.dist2 < safe * safe) continue;
    const r = 16 + ((i * 11) % 14);
    g.fillStyle = '#0e2d24';
    g.beginPath();
    g.arc(c + x, c + y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1c5240';
    g.beginPath();
    g.arc(c + x - 2, c + y - 2, r * 0.72, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(226, 232, 240, 0.4)';
    g.beginPath();
    g.arc(c + x - 3, c + y - 3, r * 0.28, 0, Math.PI * 2);
    g.fill();
  }

  g.lineJoin = 'round';
  g.lineCap = 'round';

  // Outer guardrail embankment shadow
  traceLoop(g, c);
  g.strokeStyle = '#060a14';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 + 30;
  g.stroke();

  // Metallic guardrail rim (silver-white base + red dashed hazard segments)
  traceLoop(g, c);
  g.strokeStyle = '#cbd5e1';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 + 16;
  g.stroke();

  g.save();
  g.setLineDash([28, 28]);
  traceLoop(g, c);
  g.strokeStyle = '#e63946';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 + 12;
  g.stroke();
  g.restore();

  // Dark mountain asphalt surface
  traceLoop(g, c);
  g.strokeStyle = '#242934';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 - 4;
  g.stroke();

  // Crisp inner white road shoulder lines
  traceLoop(g, c);
  g.strokeStyle = 'rgba(241, 245, 249, 0.35)';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 - 14;
  g.stroke();

  traceLoop(g, c);
  g.strokeStyle = '#242934';
  g.lineWidth = RACE_HALF_WIDTH_PX * 2 - 20;
  g.stroke();

  // Dashed golden-white mountain highway centerline
  g.save();
  g.setLineDash([26, 26]);
  traceLoop(g, c);
  g.strokeStyle = 'rgba(255, 226, 138, 0.65)';
  g.lineWidth = 4;
  g.stroke();
  g.restore();

  // Checkered Start / Finish line at (0, 500)
  const cell = 14;
  const rows = Math.floor((RACE_HALF_WIDTH_PX * 1.9) / cell);
  const startY = c + 500 - (rows * cell) / 2;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < 2; col++) {
      g.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
      g.fillRect(c - cell + col * cell, startY + row * cell, cell, cell);
    }
  }
  // Golden Start/Finish gantry posts flanking the line
  g.fillStyle = '#ffd166';
  g.fillRect(c - 7, c + 500 - RACE_HALF_WIDTH_PX - 14, 14, 14);
  g.fillRect(c - 7, c + 500 + RACE_HALF_WIDTH_PX, 14, 14);

  // Subtle golden streetlamp glow spots around curves
  for (let i = 0; i < RACE_TRACK_POINTS.length; i += 2) {
    const [x, y] = RACE_TRACK_POINTS[i]!;
    const halo = g.createRadialGradient(c + x, c + y, 4, c + x, c + y, 75);
    halo.addColorStop(0, 'rgba(255, 220, 130, 0.14)');
    halo.addColorStop(1, 'rgba(255, 220, 130, 0)');
    g.fillStyle = halo;
    g.beginPath();
    g.arc(c + x, c + y, 75, 0, Math.PI * 2);
    g.fill();
  }

  tex.refresh();
  return TRACK_KEY;
}

/** 2D Lobby backdrop when Transfăgărășan is selected: starry Carpathian mountain peaks & winding night highway. */
export function drawTransfagarasanBackdrop(scene: Phaser.Scene): Phaser.GameObjects.Layer {
  const layer = scene.add.layer();
  const g = scene.add.graphics();
  g.fillStyle(0x070d1f, 1);
  g.fillRect(0, 0, GAME_W, GAME_H);

  // Stars
  for (let i = 0; i < 65; i++) {
    const x = (i * 197) % GAME_W;
    const y = (i * 89) % Math.round(GAME_H * 0.55);
    g.fillStyle(0xe0f2fe, 0.4 + (i % 4) * 0.15);
    g.fillCircle(x, y, i % 5 === 0 ? 2.2 : 1.3);
  }

  // Carpathian silhouette peaks
  const peaks = [
    [0, 540, 260, 210, 520, 540],
    [340, 560, 660, 175, 980, 560],
    [760, 550, 1080, 225, 1360, 550],
  ];
  for (const [x1, y1, x2, y2, x3, y3] of peaks) {
    g.fillStyle(0x16243a, 1);
    g.fillTriangle(x1!, y1!, x2!, y2!, x3!, y3!);
    // Snow cap
    g.fillStyle(0xcbd5e1, 0.7);
    g.fillTriangle(x2!, y2!, x2! - 58, y2! + 72, x2! + 58, y2! + 72);
  }

  // Winding glowing mountain highway switchback silhouette
  g.lineStyle(26, 0x242934, 0.92);
  g.beginPath();
  g.moveTo(0, GAME_H - 60);
  g.lineTo(GAME_W * 0.42, GAME_H - 130);
  g.lineTo(GAME_W * 0.25, GAME_H - 220);
  g.lineTo(GAME_W * 0.72, GAME_H - 290);
  g.lineTo(GAME_W, GAME_H - 190);
  g.strokePath();

  g.lineStyle(3, 0xffd166, 0.55);
  g.beginPath();
  g.moveTo(0, GAME_H - 60);
  g.lineTo(GAME_W * 0.42, GAME_H - 130);
  g.lineTo(GAME_W * 0.25, GAME_H - 220);
  g.lineTo(GAME_W * 0.72, GAME_H - 290);
  g.lineTo(GAME_W, GAME_H - 190);
  g.strokePath();

  layer.add(g);
  return layer;
}

export class TransfagarasanArena {
  private readonly pads: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene) {
    scene.add.image(ARENA_CX, ARENA_CY, ensureTransfagarasanTrack(scene)).setDepth(DEPTH.floor);
    this.pads = scene.add.graphics().setDepth(DEPTH.marks);
  }

  update(time: number, _radiusPx: number, _previewPx = 0): void {
    const reduced = reducedEffects();
    const g = this.pads;
    g.clear();
    const phase = reduced ? 0 : (time * 0.005) % 3;
    for (const pad of RACE_BOOST_PADS) {
      const cx = ARENA_CX + pad.x;
      const cy = ARENA_CY + pad.y;
      const a = (pad.heading / ANGLE_STEPS) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const nx = -sin;
      const ny = cos;

      g.fillStyle(0x0ea5e9, 0.26);
      g.fillCircle(cx, cy, pad.radiusPx);

      // Draw 3 forward-pointing chevrons oriented along pad.heading
      for (let i = -1; i <= 1; i++) {
        const shift = i * 14;
        const lit = reduced || Math.floor(phase) === i + 1;
        g.lineStyle(4, lit ? 0xfde047 : 0x38bdf8, lit ? 0.98 : 0.6);
        const tipX = cx + cos * (shift + 10);
        const tipY = cy + sin * (shift + 10);
        const backX = cx + cos * (shift - 6);
        const backY = cy + sin * (shift - 6);
        g.beginPath();
        g.moveTo(backX + nx * 16, backY + ny * 16);
        g.lineTo(tipX, tipY);
        g.lineTo(backX - nx * 16, backY - ny * 16);
        g.strokePath();
      }
    }
  }
}
