import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WINTER_DECORATIONS, WINTER_FAR_DECORATIONS, WINTER_ICE, WINTER_OUTLINE, WINTER_SCALE_PCT, WINTER_TUNNELS, mapRadius } from '@masinute/shared';
import { reducedEffects } from '@client/settings';
import { LOST_DROP, toWorld } from './coords';
import { painted, solid } from './paint';
import type { Quality } from './settings3d';
import { fir, gingerbread, sleigh, snowman } from './winterProps';

/** The clearing is designed on a 360 px disc and played this much larger. */
const S = WINTER_SCALE_PCT / 100;
const FULL = mapRadius('winter');
const R = toWorld(FULL);
const ICE = 0x367aa9;
const SNOW = 0xd7f2fa;
const GOLD = 0xffdc99;
const LIGHTS = [GOLD, 0xff7b81, 0xaaf2cf, 0x94dff8];

function shape(scale = 1): THREE.Shape {
  const points = WINTER_OUTLINE.map(([x, y]) => new THREE.Vector2(x * scale * S, -y * scale * S));
  return new THREE.Shape(points);
}

function bank(scale: number, height: number, bottom: number, color: number): THREE.Mesh {
  const geom = new THREE.ExtrudeGeometry(shape(scale), { depth: height, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2).translate(0, bottom, 0);
  return new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color }));
}

/** Strip following the same polygon used by the physics, including its concave corners. */
function boundary(inset: number, color: number, y: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const vertices: number[] = [];
  for (let i = 0; i < WINTER_OUTLINE.length; i++) {
    const [ax, az] = WINTER_OUTLINE[i]!;
    const [bx, bz] = WINTER_OUTLINE[(i + 1) % WINTER_OUTLINE.length]!;
    vertices.push(ax * S, y, az * S, bx * S, y, bz * S, bx * S * inset, y, bz * S * inset, ax * S, y, az * S, bx * S * inset, y, bz * S * inset, ax * S * inset, y, az * S * inset);
  }
  const geom = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  return new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
}

function frostTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const s = 512;
  canvas.width = canvas.height = s;
  const g = canvas.getContext('2d')!;
  const frost = g.createRadialGradient(220, 180, 15, 256, 256, 348);
  frost.addColorStop(0, '#a3d8df');
  frost.addColorStop(0.7, '#6dabbc');
  frost.addColorStop(1, '#41748f');
  g.fillStyle = frost;
  g.fillRect(0, 0, s, s);
  g.fillStyle = '#e0fbff55';
  for (let i = 0; i < 160; i++) {
    const x = (137 * i + 37) % s;
    const y = (293 * i + 101) % s;
    g.fillRect(x, y, 4 + i % 12, 1 + i % 2);
  }
  g.save();
  g.translate(256, 256);
  g.strokeStyle = '#e3feff8c';
  g.lineWidth = 2.8;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(56, 0);
    g.moveTo(44, -15);
    g.lineTo(28, 0);
    g.lineTo(44, 15);
    g.stroke();
    g.rotate(Math.PI / 3);
  }
  g.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function iceSurface(high: boolean): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.ShapeGeometry(shape());
  const uv = geometry.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + uv.getX(i) / (2 * R), 0.5 + uv.getY(i) / (2 * R));
  geometry.rotateX(-Math.PI / 2).translate(0, 0.3, 0);
  const floor = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map: frostTexture() }));
  floor.receiveShadow = high;
  group.add(floor);
  const ice = new THREE.MeshBasicMaterial({ color: ICE, transparent: true, opacity: 0.78, depthWrite: false });
  const line = new THREE.LineBasicMaterial({ color: 0xa9efff, transparent: true, opacity: 0.75 });
  for (const { x, y, rx, ry } of WINTER_ICE) {
    const geom = new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2).scale(rx * S, 1, ry * S).translate(x * S, 0.52, y * S);
    group.add(new THREE.Mesh(geom, ice));
    const streaks: THREE.Vector3[] = [];
    for (const x0 of [-30, -15, 0, 15, 30]) {
      streaks.push(new THREE.Vector3((x + x0 - 14) * S, 0.65, (y + 7) * S), new THREE.Vector3((x + x0 + 8) * S, 0.65, (y - 9) * S));
    }
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(streaks), line));
  }
  return group;
}

function decoratedBanks(high: boolean): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const builders = { tree: fir, snowman, sleigh, cookie: gingerbread };
  for (const [kind, dx, dz, s] of [...WINTER_DECORATIONS, ...WINTER_FAR_DECORATIONS]) {
    const x = dx * S;
    const z = dz * S;
    parts.push(painted(new THREE.SphereGeometry(kind === 'tree' ? 25 : 21, 12, 6).scale(s, 0.21, 0.76 * s), solid(0xa6cbdc)).translate(x, -3.5, z));
    for (const part of builders[kind]()) {
      const scale = kind === 'cookie' ? s * 1.45 : s;
      part.scale(scale, scale, scale).rotateY(-0.2 + (x % 18) / 30).translate(x, kind === 'cookie' ? 16 : 0, z);
      parts.push(part);
    }
  }
  for (let i = 0; i < WINTER_OUTLINE.length; i++) {
    const [x, z] = WINTER_OUTLINE[i]!;
    const [nextX, nextZ] = WINTER_OUTLINE[(i + 1) % WINTER_OUTLINE.length]!;
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const px = (x + (nextX - x) * f) * 1.02 * S;
      const pz = (z + (nextZ - z) * f) * 1.02 * S;
      parts.push(painted(new THREE.SphereGeometry(3.2, 7, 5), solid(LIGHTS[i % LIGHTS.length]!)).translate(px, 5, pz));
    }
  }
  const deco = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x1d1521, emissiveIntensity: 0.34 }));
  for (const part of parts) part.dispose();
  deco.castShadow = high;
  return deco;
}

function snowTunnel(tunnel: (typeof WINTER_TUNNELS)[number]): THREE.Group {
  const group = new THREE.Group();
  const length = tunnel.length * S;
  const r = (tunnel.width * S) / 2;
  const h = 43;
  const arch = 0.6; // flattened so the vault stays low next to the cars
  const roof = new THREE.CylinderGeometry(r, r, length, 20, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, arch, 1).translate(0, h, 0);
  group.add(new THREE.Mesh(roof, new THREE.MeshBasicMaterial({ color: 0xc6f4ff, side: THREE.DoubleSide, transparent: true, opacity: 0.24, depthWrite: false })));
  const ribs: THREE.BufferGeometry[] = [];
  for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) {
    const x = f * length;
    const points = [new THREE.Vector3(x, 8, r)];
    for (let i = 0; i <= 12; i++) {
      const a = i * Math.PI / 12;
      points.push(new THREE.Vector3(x, h + Math.sin(a) * r * arch, Math.cos(a) * r));
    }
    points.push(new THREE.Vector3(x, 8, -r));
    const curve = new THREE.CatmullRomCurve3(points);
    const mouth = Math.abs(f) === 0.5;
    ribs.push(painted(new THREE.TubeGeometry(curve, 22, mouth ? 5 : 2.1, 7, false), solid(mouth ? 0xeffbff : SNOW)));
    if (mouth) {
      for (const side of [-1, 1]) {
        ribs.push(painted(new THREE.SphereGeometry(5, 9, 6), solid(GOLD)).translate(x, h - 9, r * side));
        ribs.push(painted(new THREE.DodecahedronGeometry(9), solid(0xa6d8e6)).translate(x, 3, r * side));
      }
    }
  }
  group.add(new THREE.Mesh(mergeGeometries(ribs)!, new THREE.MeshLambertMaterial({ vertexColors: true })));
  for (const rib of ribs) rib.dispose();
  group.rotation.y = -tunnel.turn * Math.PI / 180;
  group.position.set(tunnel.x * S, 0, tunnel.y * S);
  return group;
}

function flakes(count: number): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[3 * i] = (i * 181 + 61) % 1500 - 750;
    positions[3 * i + 1] = (i * 97 + 24) % 160;
    positions[3 * i + 2] = (i * 311 + 45) % 1500 - 750;
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const snow = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 2, color: 0xe7fbff, transparent: true, opacity: 0.7, depthWrite: false }));
  snow.frustumCulled = false;
  return snow;
}

export class WinterArena {
  readonly group = new THREE.Group();
  private readonly floor: THREE.Group;
  private readonly edge = boundary(0.983, 0xff6881, 0.68);
  private readonly preview = boundary(0.984, GOLD, 0.7);
  private readonly snow: ReturnType<typeof flakes>;
  private clock = 0;

  constructor(quality: Quality) {
    const high = quality === 'high';
    const ground = new THREE.Mesh(new THREE.CircleGeometry(2800, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1d3b51 }));
    ground.position.y = -150;
    const base = bank(1, 19, -LOST_DROP - 19, 0x315e80);
    const lip = boundary(0.973, 0xc0e7eb, -7.5);
    lip.scale.setScalar(1.034);
    this.floor = iceSurface(high);
    this.snow = flakes(high ? 260 : 110);
    this.group.add(
      ground, bank(1.19, 15, -33, 0x86b3ce), bank(1.038, 18, -LOST_DROP - 19, 0x739bb1),
      base, lip, this.floor, this.preview, this.edge, this.snow, decoratedBanks(high),
    );
    for (const tunnel of WINTER_TUNNELS) this.group.add(snowTunnel(tunnel));
  }

  update(dt: number, radius: number, previewRadius: number): void {
    const scale = radius / FULL;
    this.floor.scale.set(scale, 1, scale);
    this.edge.visible = radius < FULL - 1;
    this.edge.scale.set(scale, 1, scale);
    this.preview.visible = previewRadius > 0;
    const previewScale = previewRadius / FULL;
    this.preview.scale.set(previewScale, 1, previewScale);
    const still = reducedEffects();
    this.clock += dt;
    this.preview.material.opacity = still ? 0.85 : 0.63 + 0.24 * Math.sin(this.clock * 6);
    this.snow.visible = !still;
    if (!this.snow.visible) return;
    const positions = this.snow.geometry.attributes.position!;
    for (let i = 0; i < positions.count; i++) {
      const y = positions.getY(i) - (15 + i % 9) * dt;
      positions.setY(i, y < 0 ? y + 160 : y);
    }
    positions.needsUpdate = true;
  }
}
