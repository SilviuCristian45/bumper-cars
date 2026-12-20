import Phaser from 'phaser';
import { ARENA_RADIUS_PX, WINTER_DECORATIONS, WINTER_FAR_DECORATIONS, WINTER_SCALE_PCT, WINTER_ICE, WINTER_OUTLINE, WINTER_TUNNELS } from '@masinute/shared';
import { reducedEffects } from '../settings';
import { ARENA_CX, ARENA_CY, DEPTH, GAME_H, GAME_W } from './layout';
import { drawGingerbread } from './powerupTextures';

/** The drawings are made on a 360 px design disc; the textures are rendered at the play size. */
const S = WINTER_SCALE_PCT / 100;
const OUTER = ARENA_RADIUS_PX + 78;
const SNOW = '#ecfbff';
const PINE = '#267566';
const RED = '#ec5365';
const GOLD = '#ffe09c';
const FULL_PX = ARENA_RADIUS_PX * S;

function outline(g: CanvasRenderingContext2D): void {
  g.beginPath();
  for (const [x, y] of WINTER_OUTLINE) g.lineTo(x, y);
  g.closePath();
}

function ellipse(g: CanvasRenderingContext2D, color: string, x: number, y: number, rx: number, ry: number): void {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

function snowflake(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.save();
  g.translate(x, y);
  g.strokeStyle = '#d1f6ff';
  g.lineWidth = Math.max(1, r / 7);
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(r, 0);
    g.moveTo(r * 0.46, 0);
    g.lineTo(r * 0.71, -r * 0.22);
    g.moveTo(r * 0.46, 0);
    g.lineTo(r * 0.71, r * 0.22);
    g.stroke();
    g.rotate(Math.PI / 3);
  }
  g.restore();
}

function drawFloor(g: CanvasRenderingContext2D): void {
  outline(g);
  g.save();
  g.clip();
  const frost = g.createRadialGradient(-100, -90, 10, 0, 0, 380);
  frost.addColorStop(0, '#a4dadb');
  frost.addColorStop(0.56, '#6aaab9');
  frost.addColorStop(1, '#376781');
  g.fillStyle = frost;
  g.fillRect(-360, -360, 720, 720);
  g.globalAlpha = 0.27;
  for (let i = 0; i < 75; i++) {
    const x = (137 * i + 37) % 720 - 360;
    const y = (293 * i + 101) % 720 - 360;
    ellipse(g, SNOW, x, y, 4 + i % 16, 1.4);
  }
  snowflake(g, 0, 0, 77);
  g.globalAlpha = 1;
  for (const { x, y, rx, ry } of WINTER_ICE) {
    ellipse(g, '#265d95', x, y, rx, ry);
    ellipse(g, '#4289b5', x, y - 2, rx - 4, ry - 4);
    g.strokeStyle = '#a4eaff';
    g.lineWidth = 2;
    for (let i = -1; i <= 1; i++) {
      g.beginPath();
      g.moveTo(x + i * 18 - 17, y + 7);
      g.lineTo(x + i * 18 + 5, y - 8);
      g.lineTo(x + i * 18 + 12, y - 6);
      g.stroke();
    }
  }
  g.restore();
}

function tree(g: CanvasRenderingContext2D): void {
  ellipse(g, '#192e46', 2, 13, 16, 7);
  g.fillStyle = '#81513c';
  g.fillRect(-3, 5, 6, 12);
  for (let i = 0; i < 3; i++) {
    const y = 10 - 8 * i;
    const w = 17 - 3 * i;
    g.fillStyle = i % 2 ? '#3d9980' : PINE;
    g.beginPath();
    g.moveTo(-w, y);
    g.lineTo(0, y - 24);
    g.lineTo(w, y);
    g.closePath();
    g.fill();
    g.fillStyle = SNOW;
    g.beginPath();
    g.moveTo(-w * 0.5, y - 12);
    g.lineTo(0, y - 24);
    g.lineTo(w * 0.5, y - 12);
    g.lineTo(0, y - 15);
    g.closePath();
    g.fill();
  }
  ellipse(g, GOLD, 0, -31, 3.2, 3.2);
  ellipse(g, RED, 8, 2, 2.6, 2.6);
  ellipse(g, GOLD, -6, -6, 2.6, 2.6);
}

function snowman(g: CanvasRenderingContext2D): void {
  ellipse(g, '#263c57', 1, 15, 17, 7);
  ellipse(g, '#c2dde4', 0, 9, 14, 12);
  ellipse(g, SNOW, 0, -2, 11, 10);
  ellipse(g, '#fffdf3', 0, -13, 8, 8);
  g.fillStyle = RED;
  g.fillRect(-10, -8, 20, 4);
  g.fillRect(6, -5, 5, 9);
  g.fillStyle = '#304760';
  g.fillRect(-10, -22, 20, 4);
  g.fillRect(-5, -28, 10, 7);
  ellipse(g, '#f49b4c', 2, -11, 4, 1.4);
  ellipse(g, '#2b3546', -3, -15, 1.2, 1.2);
  ellipse(g, '#2b3546', 3, -15, 1.2, 1.2);
}

function sleigh(g: CanvasRenderingContext2D): void {
  g.rotate(-0.45);
  g.strokeStyle = GOLD;
  g.lineWidth = 3;
  for (const y of [-10, 10]) {
    g.beginPath();
    g.moveTo(-20, y);
    g.lineTo(15, y);
    g.quadraticCurveTo(23, y, 22, y - 6);
    g.stroke();
  }
  g.fillStyle = RED;
  g.fillRect(-15, -7, 24, 14);
  g.fillStyle = '#9b354d';
  g.fillRect(-17, -8, 7, 16);
  g.fillStyle = '#80bf9e';
  g.fillRect(-6, -5, 10, 10);
  g.fillStyle = GOLD;
  g.fillRect(-2, -5, 2, 10);
}

function drawBanks(g: CanvasRenderingContext2D): void {
  const dusk = g.createRadialGradient(0, 0, 175, 0, 0, 515);
  dusk.addColorStop(0, '#5b7c8e');
  dusk.addColorStop(1, '#10283e');
  g.fillStyle = dusk;
  g.fillRect(-OUTER, -OUTER, OUTER * 2, OUTER * 2);
  for (let i = 0; i < 68; i++) {
    const x = (97 * i + 62) % 785 - 392;
    const y = (179 * i + 73) % 785 - 392;
    ellipse(g, i % 2 ? '#305269' : '#41718b', x, y, 14 + i % 20, 6 + i % 11);
  }
  outline(g);
  g.lineJoin = 'round';
  g.lineWidth = 26 / S;
  g.strokeStyle = '#294960';
  g.stroke();
  g.lineWidth = 16 / S;
  g.strokeStyle = '#c4e5e9';
  g.stroke();
  g.fillStyle = '#264962';
  g.fill();
  for (const [kind, x, y, scale] of [...WINTER_DECORATIONS, ...WINTER_FAR_DECORATIONS]) {
    g.save();
    g.translate(x, y);
    g.scale(scale / S, scale / S);
    if (kind === 'tree') tree(g);
    else if (kind === 'snowman') snowman(g);
    else if (kind === 'sleigh') sleigh(g);
    else drawGingerbread(g, 0, 0, 1.18);
    g.restore();
  }
  for (let i = 0; i < WINTER_OUTLINE.length; i++) {
    const [x, y] = WINTER_OUTLINE[i]!;
    const [nx, ny] = WINTER_OUTLINE[(i + 1) % WINTER_OUTLINE.length]!;
    const color = [GOLD, '#ef7a82', '#9ff2d2', '#b6e9ff'][i % 4]!;
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const px = (x + (nx - x) * f) * 1.02;
      const py = (y + (ny - y) * f) * 1.02;
      ellipse(g, '#ecf7f6', px, py, 5 / S, 5 / S);
      ellipse(g, color, px, py, 3.3 / S, 3.3 / S);
    }
  }
}

function drawTunnels(g: CanvasRenderingContext2D): void {
  for (const { x, y, length, width, turn } of WINTER_TUNNELS) {
    g.save();
    g.translate(x, y);
    g.rotate(turn * Math.PI / 180);
    g.fillStyle = '#20768b42';
    g.fillRect(-length / 2, -width / 2, length, width);
    g.strokeStyle = '#e8ffffa8';
    g.lineWidth = 6 / S;
    g.lineCap = 'round';
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(-length / 2, side * width / 2);
      g.lineTo(length / 2, side * width / 2);
      g.stroke();
    }
    for (const x of [-length / 2, 0, length / 2]) {
      g.strokeStyle = x === 0 ? '#d2f6ff58' : '#f2fcffce';
      g.beginPath();
      g.moveTo(x, -width / 2);
      g.quadraticCurveTo(x + 24, 0, x, width / 2);
      g.stroke();
      ellipse(g, GOLD, x, -width / 2, 4, 4);
      ellipse(g, GOLD, x, width / 2, 4, 4);
    }
    g.restore();
  }
}

function texture(scene: Phaser.Scene, key: string, radius: number, draw: (g: CanvasRenderingContext2D) => void): string {
  if (!scene.textures.exists(key)) {
    const tex = scene.textures.createCanvas(key, Math.ceil(2 * radius * S), Math.ceil(2 * radius * S))!;
    tex.context.translate(tex.width / 2, tex.height / 2);
    tex.context.scale(S, S);
    draw(tex.context);
    tex.refresh();
  }
  return key;
}

export function drawWinterBackdrop(scene: Phaser.Scene): Phaser.GameObjects.Layer {
  const layer = scene.add.layer();
  const x = GAME_W / 2;
  const y = GAME_H / 2;
  const banks = scene.add.image(x, y, texture(scene, 'winter-banks', OUTER, drawBanks));
  const scale = Math.max(GAME_W, GAME_H) / banks.width;
  layer.add([
    banks.setScale(scale),
    scene.add.image(x, y, texture(scene, 'winter-floor', ARENA_RADIUS_PX, drawFloor)).setScale(scale),
    scene.add.image(x, y, texture(scene, 'winter-tunnels', ARENA_RADIUS_PX, drawTunnels)).setScale(scale),
    scene.add.rectangle(x, y, GAME_W, GAME_H, 0x09172d, 0.53),
  ]);
  return layer;
}

export class WinterArena {
  private readonly floor: Phaser.GameObjects.Image;
  private readonly edge: Phaser.GameObjects.Graphics;

  constructor(scene: Phaser.Scene) {
    scene.add.image(ARENA_CX, ARENA_CY, texture(scene, 'winter-banks', OUTER, drawBanks)).setDepth(DEPTH.floor);
    this.floor = scene.add.image(ARENA_CX, ARENA_CY, texture(scene, 'winter-floor', ARENA_RADIUS_PX, drawFloor)).setDepth(DEPTH.floor);
    scene.add.image(ARENA_CX, ARENA_CY, texture(scene, 'winter-tunnels', ARENA_RADIUS_PX, drawTunnels)).setDepth(DEPTH.carTop);
    this.edge = scene.add.graphics().setDepth(DEPTH.shrink);
  }

  update(time: number, radius: number, preview = 0): void {
    this.floor.setScale(radius / FULL_PX);
    this.edge.clear();
    const shrink = radius < FULL_PX - 0.5;
    if (!preview && !shrink) return;
    const pulse = reducedEffects() ? 0.85 : 0.63 + 0.23 * Math.sin(time / 155);
    const color = preview ? 0xffd681 : 0xff637c;
    const s = (preview || radius) / FULL_PX * S;
    this.edge.lineStyle(5, color, pulse);
    this.edge.beginPath();
    WINTER_OUTLINE.forEach(([x, y], i) => {
      if (i === 0) this.edge.moveTo(ARENA_CX + x * s, ARENA_CY + y * s);
      else this.edge.lineTo(ARENA_CX + x * s, ARENA_CY + y * s);
    });
    this.edge.closePath();
    this.edge.strokePath();
  }
}
