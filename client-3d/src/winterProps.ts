import * as THREE from 'three';
import { painted, solid } from './paint';

const WHITE = 0xfff9e9;
const SNOW = 0xbfe9f3;
const RED = 0xe94e5f;
const GOLD = 0xffd184;

const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number) =>
  painted(new THREE.BoxGeometry(w, h, d), solid(color)).translate(x, y, z);

const ball = (r: number, color: number, x: number, y: number, z: number) =>
  painted(new THREE.SphereGeometry(r, 10, 7), solid(color)).translate(x, y, z);

export function fir(): THREE.BufferGeometry[] {
  const parts = [box(7, 18, 7, 0x7d574d, 0, 9, 0)];
  for (let i = 0; i < 3; i++) {
    const r = 28 - 6 * i;
    const y = 24 + i * 15;
    const branches = new THREE.ConeGeometry(r, 35, 9);
    parts.push(painted(branches, (x, cy, z) => cy > 2 || (x + z > 7 && cy > -5) ? SNOW : i % 2 ? 0x2d846d : 0x216c60).translate(0, y, 0));
    parts.push(ball(3, i % 2 ? GOLD : RED, r * 0.62, y - 9, r * 0.22));
    parts.push(ball(2.7, i % 2 ? RED : GOLD, -r * 0.48, y - 7, r * 0.35));
  }
  parts.push(painted(new THREE.OctahedronGeometry(5), solid(GOLD)).translate(0, 73, 0));
  parts.push(box(13, 9, 12, RED, 17, 4.5, 15), box(2, 9.4, 12.4, GOLD, 17, 4.5, 15));
  return parts;
}

export function snowman(): THREE.BufferGeometry[] {
  return [
    ball(19, SNOW, 0, 16, 0), ball(15, 0xe1f6fc, 0, 37, 0), ball(11, WHITE, 0, 53, 0),
    painted(new THREE.CylinderGeometry(12, 12, 4, 12), solid(RED)).translate(0, 45, 0),
    box(4, 12, 3, RED, 8, 41, 10),
    painted(new THREE.CylinderGeometry(12, 12, 2.4, 12), solid(0x243b51)).translate(0, 62, 0),
    painted(new THREE.CylinderGeometry(7, 8, 9, 10), solid(0x243b51)).translate(0, 67, 0),
    painted(new THREE.ConeGeometry(2.6, 9, 8).rotateX(Math.PI / 2), solid(0xef9860)).translate(0, 52, 13.5),
    ...[-3.4, 3.4].map((x) => ball(1.7, 0x263344, x, 56, 9.8)),
    ...[34, 39].map((y) => ball(1.7, 0x263344, 0, y, 14)),
  ];
}

export function sleigh(): THREE.BufferGeometry[] {
  const parts = [
    box(35, 5, 21, RED, -3, 10, 0), box(6, 17, 23, RED, -19, 17, 0),
    box(12, 8, 11, 0x62baa3, -6, 16, 4), box(2, 8.3, 11.4, GOLD, -6, 16, 4),
    box(9, 11, 9, GOLD, 9, 17.5, -4), box(9.4, 11.3, 2, RED, 9, 17.5, -4),
  ];
  for (const z of [-11.5, 11.5]) {
    const rail = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-26, 4, z), new THREE.Vector3(11, 4, z),
      new THREE.Vector3(25, 6, z), new THREE.Vector3(27, 15, z),
    ]);
    parts.push(painted(new THREE.TubeGeometry(rail, 13, 1.65, 5, false), solid(GOLD)));
    parts.push(box(3, 7, 3, GOLD, -14, 8, z), box(3, 7, 3, GOLD, 12, 8, z));
  }
  return parts;
}

/** Front-facing iced figure, about 27 units high before scenery scaling. */
export function gingerbread(): THREE.BufferGeometry[] {
  const dough = 0xe4a268;
  const capsule = (len: number, x: number, y: number, angle: number) =>
    painted(new THREE.CapsuleGeometry(2.6, len, 3, 8).scale(1, 1, 0.65).rotateZ(angle), solid(dough)).translate(x, y, 0);
  return [
    painted(new THREE.SphereGeometry(5.1, 12, 8).scale(1, 1, 0.5), solid(dough)).translate(0, 8.5, 0),
    capsule(6.5, 0, 0.5, 0), capsule(7.5, -5, 2.5, -1.2), capsule(7.5, 5, 2.5, 1.2),
    capsule(6, -2.7, -6, -0.37), capsule(6, 2.7, -6, 0.37),
    ball(0.82, WHITE, -1.55, 9.6, 2.4), ball(0.82, WHITE, 1.55, 9.6, 2.4),
    ball(0.7, WHITE, 0, 7, 2.6), ball(1, RED, 0, 2, 1.8), ball(0.96, RED, 0, -1.1, 1.8),
  ];
}
