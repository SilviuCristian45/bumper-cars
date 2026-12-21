import * as THREE from 'three';
import {
  FP,
  RING_RADIUS,
  SALINA_PILLAR_RADIUS_PX,
  SALINA_PILLARS,
  SALINA_VENT_RADIUS_PX,
  SALINA_VENTS,
  salinaPillarActive,
} from '@masinute/shared';
import { reducedEffects } from '@client/settings';
import { LOST_DROP, PLATFORM_DEPTH, toWorld } from './coords';
import { painted, solid, type Paint } from './paint';
import type { Quality } from './settings3d';
import { hazardStripes } from './textures';

// Salina Turda (3D): subterranean Rudolf & Terezia salt mine chamber.
// Marbled stratified salt floor over a glowing turquoise underground brine lake, timber rim with chasing
// amber/cyan mine lamps, 3 glowing crystal bumper pillars (sink smoothly when the ring passes),
// 3 pulsing brine boost vents, striped salt cavern walls, iconic hanging light columns, and the
// underground Salina Turda Ferris wheel turning inside the cavern.

const R = toWorld(RING_RADIUS);
const RIM_TUBE = 10;
const LAMP_COLORS = [0xffcf70, 0x45e8dc, 0xffa94d, 0x9ef8ee];

function saltFloorTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size * 0.55);
  grad.addColorStop(0, '#5a6875');
  grad.addColorStop(0.55, '#37414d');
  grad.addColorStop(1, '#222a34');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  // Iconic wavy marbled salt strata bands
  const step = Math.max(8, Math.round(size / 20));
  for (let y = 0; y <= size; y += step) {
    g.beginPath();
    for (let x = 0; x <= size; x += 12) {
      const wave = Math.sin((x / size) * Math.PI * 4 + y * 0.06) * (size * 0.03) + Math.cos((x / size) * Math.PI * 2 - y * 0.04) * (size * 0.015);
      if (x === 0) g.moveTo(x, y + wave);
      else g.lineTo(x, y + wave);
    }
    g.strokeStyle = y % (step * 3) === 0 ? 'rgba(225, 240, 248, 0.22)' : 'rgba(255, 208, 138, 0.12)';
    g.lineWidth = y % (step * 2) === 0 ? 4 : 2;
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SalinaArena {
  readonly group = new THREE.Group();
  private readonly liveFloor: THREE.Mesh;
  private readonly wallMat: THREE.MeshBasicMaterial;
  private readonly edge: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly pillars: { group: THREE.Group; x: number; y: number }[] = [];
  private readonly ventRings: { mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; x: number; y: number }[] = [];
  private readonly lamps: THREE.InstancedMesh;
  private readonly lampCount: number;
  private readonly wheel: THREE.Group;
  private readonly color = new THREE.Color();
  private lastRadius = -1;
  private clock = 0;
  private lastLampStep = -1;

  constructor(quality: Quality) {
    const high = quality === 'high';
    const segments = high ? 84 : 48;

    // Platform base (lost floor = dark brine-striped slate, a step below the live floor)
    const hazard = hazardStripes(high ? 128 : 64);
    hazard.repeat.set(R / 22, R / 22);
    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(R + RIM_TUBE, R + RIM_TUBE + 6, PLATFORM_DEPTH, segments, 1),
      [
        new THREE.MeshLambertMaterial({ color: 0x2a211b }), // timber-salt side
        new THREE.MeshLambertMaterial({ map: hazard, color: 0x3b6c7a }), // lost floor
        new THREE.MeshLambertMaterial({ color: 0x101820 }),
      ],
    );
    platform.position.y = -LOST_DROP - PLATFORM_DEPTH / 2;
    platform.receiveShadow = high;
    this.group.add(platform);

    // Live stratified salt floor slab
    const floorTex = saltFloorTexture(high ? 512 : 256);
    const floorMat = high
      ? new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.62, metalness: 0.18 })
      : new THREE.MeshLambertMaterial({ map: floorTex });
    this.wallMat = new THREE.MeshBasicMaterial({ color: 0x1e6068 });
    this.liveFloor = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, LOST_DROP + 0.2, segments, 1), [this.wallMat, floorMat, this.wallMat]);
    this.liveFloor.position.y = 0.2 - (LOST_DROP + 0.2) / 2;
    this.liveFloor.scale.set(R, 1, R);
    this.liveFloor.receiveShadow = high;
    this.group.add(this.liveFloor);

    // Shrinking ring warning edge
    this.edge = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, segments),
      new THREE.MeshBasicMaterial({ color: 0xff4d6d, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.edge.rotation.x = -Math.PI / 2;
    this.edge.position.y = 0.6;
    this.edge.visible = false;
    this.group.add(this.edge);

    // Timber-and-salt mine rim
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(R + RIM_TUBE, RIM_TUBE, high ? 10 : 6, segments),
      new THREE.MeshLambertMaterial({ color: 0x4c3525 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = RIM_TUBE * 0.55;
    rim.castShadow = high;
    this.group.add(rim);

    // Chasing amber & turquoise mine lamps on the rim
    this.lampCount = high ? 54 : 28;
    this.lamps = new THREE.InstancedMesh(
      new THREE.SphereGeometry(high ? 3.5 : 4.2, high ? 8 : 5, high ? 6 : 4),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      this.lampCount,
    );
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.lampCount; i++) {
      const a = (i / this.lampCount) * Math.PI * 2;
      m.makeTranslation(Math.cos(a) * (R + RIM_TUBE), RIM_TUBE * 1.55 + 2, Math.sin(a) * (R + RIM_TUBE));
      this.lamps.setMatrixAt(i, m);
      this.lamps.setColorAt(i, this.color.setHex(LAMP_COLORS[i % LAMP_COLORS.length]!));
    }
    this.group.add(this.lamps);

    // 3 Glowing Turquoise Brine Boost Vents inlaid into the floor
    for (const v of SALINA_VENTS) {
      const base = new THREE.Mesh(
        new THREE.CircleGeometry(SALINA_VENT_RADIUS_PX, 24),
        new THREE.MeshBasicMaterial({ color: 0x16c9bd, transparent: true, opacity: 0.32, depthWrite: false }),
      );
      base.rotation.x = -Math.PI / 2;
      base.position.set(v.x, 0.55, v.y);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(SALINA_VENT_RADIUS_PX * 0.72, SALINA_VENT_RADIUS_PX, 24),
        new THREE.MeshBasicMaterial({ color: 0x7efcf2, transparent: true, opacity: 0.85, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(v.x, 0.7, v.y);
      this.group.add(base, ring);
      this.ventRings.push({ mesh: ring, x: v.x, y: v.y });
    }

    // 3 Faceted Glowing Salt Crystal Bumper Pillars
    for (const p of SALINA_PILLARS) {
      const crystal = buildSaltPillar(high);
      crystal.position.set(p.x, 0, p.y);
      this.group.add(crystal);
      this.pillars.push({ group: crystal, x: p.x, y: p.y });
    }

    // Subterranean Salina Turda Cavern Scenery: lake, pier, striped cavern walls, hanging light bars, underground Ferris wheel
    this.wheel = buildCavernScenery(this.group, high);
  }

  update(dt: number, ringRadius: number, previewRadius = 0): void {
    this.clock += dt;
    const reduced = reducedEffects();
    const r = toWorld(ringRadius);

    if (r !== this.lastRadius) {
      this.lastRadius = r;
      this.liveFloor.scale.set(r, 1, r);
    }

    // Shrink ring edge & wall pulse
    const preview = previewRadius > 0;
    this.edge.visible = preview || r < R - 0.5;
    if (this.edge.visible) {
      this.edge.scale.setScalar(preview ? toWorld(previewRadius) : r);
      this.edge.material.color.setHex(preview ? 0xffcf70 : 0xff4d6d);
      this.edge.material.opacity = preview && !reduced ? 0.58 + 0.3 * Math.sin(this.clock * 6) : 0.86;
    }
    if (r < R - 0.5) this.wallMat.color.setRGB(0.35 + 0.25 * Math.sin(this.clock * 6), 0.14, 0.2);

    // Smoothly sink pillars once the ring shrinks past them
    const radiusFp = Math.round(r * FP);
    for (const p of this.pillars) {
      const active = salinaPillarActive(p, radiusFp);
      const targetY = active ? 0 : -85;
      p.group.position.y += (targetY - p.group.position.y) * Math.min(1, dt * 6);
      p.group.visible = p.group.position.y > -78;
    }

    // Pulse brine boost vents (hide if ring shrank past them)
    for (const v of this.ventRings) {
      const active = Math.hypot(v.x, v.y) + SALINA_VENT_RADIUS_PX <= r;
      v.mesh.visible = active;
      if (active && !reduced) {
        const s = 0.88 + 0.14 * Math.sin(this.clock * 5 + v.x);
        v.mesh.scale.setScalar(s);
      }
    }

    // Rotate the underground Salina Turda Ferris wheel slowly
    if (!reduced) this.wheel.rotation.z += dt * 0.22;

    // Chasing rim lamps
    const step = reduced ? 0 : Math.floor(this.clock * 5);
    if (step !== this.lastLampStep) {
      this.lastLampStep = step;
      for (let i = 0; i < this.lampCount; i++) {
        const on = reduced || (i + step) % 3 === 0;
        this.color.setHex(LAMP_COLORS[i % LAMP_COLORS.length]!);
        if (!on) this.color.multiplyScalar(0.3);
        this.lamps.setColorAt(i, this.color);
      }
      this.lamps.instanceColor!.needsUpdate = true;
    }
  }
}

/** One faceted salt crystal bumper pillar: glowing base ring + main hexagonal crystal + side shards. */
function buildSaltPillar(high: boolean): THREE.Group {
  const g = new THREE.Group();
  const r = SALINA_PILLAR_RADIUS_PX;
  const crystalPaint: Paint = (_x, y) => (y > 38 ? 0xe0fffd : y > 20 ? 0x7ce6e2 : 0x3b6e7c);

  const mainShaft = new THREE.Mesh(
    painted(new THREE.CylinderGeometry(r * 0.72, r * 0.96, 52, 6), crystalPaint),
    new THREE.MeshLambertMaterial({ vertexColors: true }),
  );
  mainShaft.position.y = 26;
  mainShaft.castShadow = high;

  const tip = new THREE.Mesh(
    painted(new THREE.ConeGeometry(r * 0.72, 18, 6), solid(0xc8fff9)),
    new THREE.MeshBasicMaterial({ vertexColors: true }),
  );
  tip.position.y = 61;

  // Two smaller angled salt shards around the base
  const shardA = new THREE.Mesh(
    painted(new THREE.ConeGeometry(r * 0.44, 30, 5), solid(0x52c7c2)),
    new THREE.MeshLambertMaterial({ vertexColors: true }),
  );
  shardA.position.set(r * 0.55, 14, r * 0.25);
  shardA.rotation.z = -0.25;

  const shardB = new THREE.Mesh(
    painted(new THREE.ConeGeometry(r * 0.38, 24, 5), solid(0xffcf70)),
    new THREE.MeshLambertMaterial({ vertexColors: true }),
  );
  shardB.position.set(-r * 0.5, 11, -r * 0.3);
  shardB.rotation.z = 0.28;

  const halo = new THREE.Mesh(
    new THREE.RingGeometry(r * 0.95, r * 1.25, 18),
    new THREE.MeshBasicMaterial({ color: 0x6fe6dc, transparent: true, opacity: 0.7, depthWrite: false }),
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.8;

  g.add(mainShaft, tip, shardA, shardB, halo);
  return g;
}

/** Builds Salina Turda's iconic subterranean cavern scenery around the arena, returning the turning underground Ferris wheel. */
function buildCavernScenery(parent: THREE.Group, high: boolean): THREE.Group {
  // Glowing Terezia subterranean salt lake below the deck
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(1800, 32),
    new THREE.MeshBasicMaterial({ color: 0x0b3540 }),
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.y = -115;
  parent.add(lake);

  // Inner bioluminescent lake glow under the arena
  const lakeGlow = new THREE.Mesh(
    new THREE.RingGeometry(R + 40, R + 320, 36),
    new THREE.MeshBasicMaterial({ color: 0x168d96, transparent: true, opacity: 0.32, depthWrite: false }),
  );
  lakeGlow.rotation.x = -Math.PI / 2;
  lakeGlow.position.y = -113;
  parent.add(lakeGlow);

  // Towering stratified salt cavern walls encircling the chamber (open cylinder seen from inside)
  const wallPaint: Paint = (x, y, z) => {
    const wave = Math.sin(x * 0.008 + z * 0.008 + y * 0.025) * 28;
    const band = Math.floor((y + wave + 800) / 34) % 4;
    return [0x1c2530, 0x2f3b48, 0x4b5866, 0x262f3b][band]!;
  };
  const cavernWall = new THREE.Mesh(
    painted(new THREE.CylinderGeometry(1180, 1060, 820, high ? 32 : 20, 8, true), wallPaint),
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.BackSide }),
  );
  cavernWall.position.y = 220;
  parent.add(cavernWall);

  // Signature Salina Turda elevated wooden mine galleries & hanging vertical white-amber light bars
  const galleryMat = new THREE.MeshLambertMaterial({ color: 0x5c3e28 });
  const lightBarMat = new THREE.MeshBasicMaterial({ color: 0xfff0c2 });
  const galleryCount = high ? 10 : 6;
  for (let i = 0; i < galleryCount; i++) {
    const a = (i / galleryCount) * Math.PI * 2;
    const dist = 760;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;

    // Hanging vertical chandelier light bar (Rudolf Mine's iconic look!)
    const bar = new THREE.Mesh(new THREE.BoxGeometry(8, 240, 8), lightBarMat);
    bar.position.set(x * 0.82, 240 + (i % 2) * 45, z * 0.82);
    parent.add(bar);

    // Timber balcony segment on the cavern wall
    const balcony = new THREE.Mesh(new THREE.BoxGeometry(190, 14, 48), galleryMat);
    balcony.position.set(x, 120 + (i % 3) * 55, z);
    balcony.rotation.y = -a + Math.PI / 2;
    parent.add(balcony);
  }

  // Iconic wooden pier & pavilion on the Terezia subterranean lake
  const pier = new THREE.Mesh(new THREE.BoxGeometry(240, 12, 70), galleryMat);
  pier.position.set(-460, -106, -340);
  pier.rotation.y = 0.6;
  parent.add(pier);

  // Iconic Salina Turda Underground Ferris Wheel (glowing amber & turquoise)
  const wheelRoot = new THREE.Group();
  wheelRoot.position.set(540, 140, -480);
  wheelRoot.rotation.y = -0.65;

  const legMat = new THREE.MeshLambertMaterial({ color: 0x3b4858 });
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(14, 290, 14), legMat);
    leg.position.set(s * 72, -135, 0);
    leg.rotation.z = s * 0.24;
    wheelRoot.add(leg);
  }

  const spinner = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(155, 6, 6, high ? 28 : 18), new THREE.MeshBasicMaterial({ color: 0x45e8dc }));
  const innerRim = new THREE.Mesh(new THREE.TorusGeometry(108, 4, 5, high ? 24 : 16), new THREE.MeshBasicMaterial({ color: 0xffcf70 }));
  spinner.add(rim, innerRim);
  const spokes = high ? 12 : 8;
  const spokeMat = new THREE.MeshBasicMaterial({ color: 0x99d6e0 });
  const cabinMat = new THREE.MeshBasicMaterial({ color: 0xffcf70 });
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(310, 3, 3), spokeMat);
    spoke.rotation.z = a;
    spinner.add(spoke);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(18, 18, 22), cabinMat);
    cabin.position.set(Math.cos(a) * 155, Math.sin(a) * 155, 0);
    spinner.add(cabin);
  }
  wheelRoot.add(spinner);
  parent.add(wheelRoot);

  return spinner;
}
