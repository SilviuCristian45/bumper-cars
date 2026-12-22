import * as THREE from 'three';
import {
  ANGLE_STEPS,
  COUNTDOWN_TICKS,
  FP,
  nearestTrackPoint,
  RACE_BOOST_PADS,
  RACE_HALF_WIDTH_PX,
  RACE_TRACK_POINTS,
  TICK_RATE,
} from '@masinute/shared';
import { reducedEffects } from '@client/settings';
import { painted, type Paint } from './paint';
import type { Quality } from './settings3d';

// Transfăgărășan Nocturn (3D): high-altitude Carpathian mountain racing circuit at night.
// Asphalt mountain road with dashed centerline and red-white apex curbs, continuous steel guardrails,
// F1-style illuminated Start/Finish arch with countdown lights, 5 pulsing turbo chevron pads,
// moonlit Bâlea Lac + Cabana Bâlea in the central valley, alpine pines, streetlamps, and snow-capped peaks.

const HALF_W = RACE_HALF_WIDTH_PX;
const RAIL_OFFSET = HALF_W + 4;
const RAIL_H = 14;

/** Procedural asphalt road texture with dashed white centerline and red-white racing curbs. */
function roadTexture(size: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;

  // Dark mountain asphalt base
  g.fillStyle = '#242934';
  g.fillRect(0, 0, size, size);

  // Subtle asphalt grain
  for (let i = 0; i < size * 2; i++) {
    const x = ((i * 73) % size);
    const y = ((i * 137) % size);
    g.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
    g.fillRect(x, y, 3, 3);
  }

  // Red & white apex curbs along both edges (u in [0, 0.06] and [0.94, 1.0])
  const curbW = Math.max(6, Math.round(size * 0.055));
  const stripeH = Math.max(8, Math.round(size / 4));
  for (let y = 0; y < size; y += stripeH) {
    const red = Math.floor(y / stripeH) % 2 === 0;
    g.fillStyle = red ? '#e63946' : '#f1f5f9';
    g.fillRect(0, y, curbW, stripeH);
    g.fillRect(size - curbW, y, curbW, stripeH);
  }

  // Crisp white shoulder lines inside the curbs
  const lineW = Math.max(2, Math.round(size * 0.015));
  g.fillStyle = 'rgba(241, 245, 249, 0.78)';
  g.fillRect(curbW + 3, 0, lineW, size);
  g.fillRect(size - curbW - 3 - lineW, 0, lineW, size);

  // Dashed white centerline
  g.fillStyle = 'rgba(255, 226, 138, 0.72)';
  g.fillRect(Math.round(size * 0.5 - lineW * 0.65), Math.round(size * 0.14), Math.round(lineW * 1.3), Math.round(size * 0.48));

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Checkered Start/Finish texture. */
function checkerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const g = c.getContext('2d')!;
  const cell = 16;
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 === 0 ? '#f8fafc' : '#0f172a';
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Glowing neon cyan-gold chevron turbo boost pad texture. */
function boostPadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);

  // Recessed glowing base
  g.fillStyle = 'rgba(14, 165, 233, 0.25)';
  g.fillRect(8, 10, 112, 108);
  g.strokeStyle = '#38bdf8';
  g.lineWidth = 4;
  g.strokeRect(10, 12, 108, 104);

  // Three bright forward chevrons (+x is forward in local pad coordinates)
  const colors = ['#38bdf8', '#7dd3fc', '#fde047'];
  for (let i = 0; i < 3; i++) {
    const x = 26 + i * 28;
    g.beginPath();
    g.moveTo(x, 22);
    g.lineTo(x + 24, 64);
    g.lineTo(x, 106);
    g.lineWidth = 10;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = colors[i]!;
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface OffsetEdge {
  lx: number;
  lz: number;
  rx: number;
  rz: number;
  cumLen: number;
  nx: number;
  nz: number;
}

/** Computes mitered left/right road offset points along the closed Transfăgărășan loop. */
function computeRibbon(halfWidth: number): OffsetEdge[] {
  const pts = RACE_TRACK_POINTS;
  const n = pts.length;
  const out: OffsetEdge[] = [];
  let cum = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    if (i > 0) cum += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);

    // Tangent of incoming and outgoing segments
    const d1x = curr[0] - prev[0];
    const d1z = curr[1] - prev[1];
    const l1 = Math.max(1, Math.hypot(d1x, d1z));
    const d2x = next[0] - curr[0];
    const d2z = next[1] - curr[1];
    const l2 = Math.max(1, Math.hypot(d2x, d2z));

    // Left-hand normals in (x, z)
    const n1x = -d1z / l1;
    const n1z = d1x / l1;
    const n2x = -d2z / l2;
    const n2z = d2x / l2;

    let mx = n1x + n2x;
    let mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 0.001) {
      mx = n2x;
      mz = n2z;
    } else {
      mx /= ml;
      mz /= ml;
    }
    const dot = Math.max(0.65, mx * n2x + mz * n2z);
    const scale = halfWidth / dot;
    out.push({
      lx: curr[0] + mx * scale,
      lz: curr[1] + mz * scale,
      rx: curr[0] - mx * scale,
      rz: curr[1] - mz * scale,
      cumLen: cum,
      nx: mx,
      nz: mz,
    });
  }
  return out;
}

/** Builds a flat textured road ribbon geometry along the closed loop. */
function buildRoadGeometry(ribbon: readonly OffsetEdge[], y: number): THREE.BufferGeometry {
  const n = ribbon.length;
  const last = ribbon[n - 1]!;
  const first = ribbon[0]!;
  const totalLen = last.cumLen + Math.hypot(first.lx - last.lx, first.lz - last.lz);

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const e = ribbon[i % n]!;
    const v = (i === n ? totalLen : e.cumLen) / 96;
    pos.push(e.lx, y, e.lz, e.rx, y, e.rz);
    norm.push(0, 1, 0, 0, 1, 0);
    uv.push(0, v, 1, v);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return geo;
}

/** Builds a vertical wall ribbon (used for guardrails and mountain road viaduct skirts). */
function buildWallStrip(
  points: readonly [number, number][],
  yBottom: number,
  yTop: number,
  colorA: number,
  colorB: number,
): THREE.BufferGeometry {
  const n = points.length;
  const pos: number[] = [];
  const col: number[] = [];
  const cA = new THREE.Color(colorA);
  const cB = new THREE.Color(colorB);

  for (let i = 0; i < n; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[(i + 1) % n]!;
    const c = i % 2 === 0 ? cA : cB;
    // Two triangles per quad (double-sided material handles both sides cleanly)
    pos.push(
      ax, yBottom, az,
      bx, yBottom, bz,
      bx, yTop, bz,
      ax, yBottom, az,
      bx, yTop, bz,
      ax, yTop, az,
    );
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export class TransfagarasanArena {
  readonly group = new THREE.Group();
  private readonly boostMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly gantryLights: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly lakeGlow: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private clock = 0;

  constructor(quality: Quality) {
    const high = quality === 'high';

    // 1. Dark alpine mountain terrain floor
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(2800, high ? 48 : 28),
      new THREE.MeshLambertMaterial({ color: 0x0d1b24 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -18;
    this.group.add(ground);

    // 2. Asphalt mountain road + stone viaduct embankment
    const roadRibbon = computeRibbon(HALF_W);
    const skirtRibbon = computeRibbon(HALF_W + 10);
    const roadTex = roadTexture(high ? 256 : 128);
    const roadMat = high
      ? new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.78, metalness: 0.08 })
      : new THREE.MeshLambertMaterial({ map: roadTex });
    const roadMesh = new THREE.Mesh(buildRoadGeometry(roadRibbon, 0.25), roadMat);
    roadMesh.receiveShadow = high;
    this.group.add(roadMesh);

    const skirtOuter: [number, number][] = skirtRibbon.map((e) => [e.lx, e.lz]);
    const skirtInner: [number, number][] = skirtRibbon.map((e) => [e.rx, e.rz]);
    const skirtMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.group.add(
      new THREE.Mesh(buildWallStrip(skirtOuter, -22, 0.2, 0x2d3748, 0x3b475c), skirtMat),
      new THREE.Mesh(buildWallStrip(skirtInner, -22, 0.2, 0x2d3748, 0x3b475c), skirtMat),
    );

    // 3. Elastic steel mountain guardrails (inner + outer) + reflective posts
    const railRibbon = computeRibbon(RAIL_OFFSET);
    const railOuter: [number, number][] = railRibbon.map((e) => [e.lx, e.lz]);
    const railInner: [number, number][] = railRibbon.map((e) => [e.rx, e.rz]);
    const railMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.group.add(
      new THREE.Mesh(buildWallStrip(railOuter, 4, RAIL_H, 0xdbe4ee, 0xe63946), railMat),
      new THREE.Mesh(buildWallStrip(railInner, 4, RAIL_H, 0xdbe4ee, 0x94a3b8), railMat),
    );

    // Guardrail support posts (instanced)
    const postCount = railRibbon.length * 2;
    const posts = new THREE.InstancedMesh(
      new THREE.BoxGeometry(3.5, RAIL_H + 3, 3.5),
      new THREE.MeshLambertMaterial({ color: 0x475569 }),
      postCount,
    );
    const m = new THREE.Matrix4();
    for (let i = 0; i < railRibbon.length; i++) {
      const e = railRibbon[i]!;
      m.makeTranslation(e.lx, (RAIL_H + 3) / 2, e.lz);
      posts.setMatrixAt(i * 2, m);
      m.makeTranslation(e.rx, (RAIL_H + 3) / 2, e.rz);
      posts.setMatrixAt(i * 2 + 1, m);
    }
    this.group.add(posts);

    // 4. Start / Finish checkered strip & illuminated F1-style mountain arch at (0, 500)
    const startLine = new THREE.Mesh(
      new THREE.PlaneGeometry(24, HALF_W * 1.92),
      new THREE.MeshBasicMaterial({ map: checkerTexture() }),
    );
    startLine.rotation.x = -Math.PI / 2;
    startLine.position.set(0, 0.65, 500);
    this.group.add(startLine);

    this.buildStartGantry(high);

    // 5. 5 Glowing Turbo Boost Pads
    const padTex = boostPadTexture();
    for (const pad of RACE_BOOST_PADS) {
      const mat = new THREE.MeshBasicMaterial({ map: padTex, transparent: true, opacity: 0.92, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pad.radiusPx * 2.1, pad.radiusPx * 1.7), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -(pad.heading / ANGLE_STEPS) * Math.PI * 2;
      mesh.position.set(pad.x, 0.72, pad.y);
      this.group.add(mesh);
      this.boostMeshes.push(mesh);
    }

    // 6. Alpine Night Scenery: Bâlea Lac, Cabana Bâlea, Carpathian Peaks, Pine Forest, Streetlamps, Stars
    this.lakeGlow = this.buildBaleaLakeAndChalet(high);
    this.buildCarpathianMountains(high);
    this.buildAlpinePines(high);
    this.buildStreetLamps(railRibbon, high);
    this.buildStars(high);
  }

  /** Animates boost pads, moonlit lake shimmer, and Start/Finish gantry lights. */
  update(dt: number, roundTick = 0): void {
    this.clock += dt;
    const reduced = reducedEffects();

    // Pulse turbo boost pads
    for (let i = 0; i < this.boostMeshes.length; i++) {
      const mesh = this.boostMeshes[i]!;
      const pulse = reduced ? 0.88 : 0.72 + 0.28 * Math.sin(this.clock * 7 + i * 1.3);
      mesh.material.opacity = pulse;
      const s = reduced ? 1 : 0.96 + 0.06 * Math.sin(this.clock * 7 + i * 1.3);
      mesh.scale.set(s, s, 1);
    }

    // Subtle shimmer on Bâlea Lac
    if (!reduced) {
      this.lakeGlow.material.opacity = 0.22 + 0.08 * Math.sin(this.clock * 1.8);
    }

    // Start gantry F1 lights: 3 red lights build up during 3-2-1 countdown, all turn bright green on START!
    const counting = roundTick > 0 && roundTick <= COUNTDOWN_TICKS;
    const secLeft = counting ? Math.ceil((COUNTDOWN_TICKS - roundTick) / TICK_RATE) : 0;
    const green = roundTick > COUNTDOWN_TICKS && roundTick < COUNTDOWN_TICKS + 2 * TICK_RATE;
    for (let i = 0; i < this.gantryLights.length; i++) {
      const bulb = this.gantryLights[i]!;
      if (green) bulb.material.color.setHex(0x22c55e);
      else if (counting) {
        const lit = 3 - secLeft + 1;
        bulb.material.color.setHex(i < lit ? 0xff2d46 : 0x33141c);
      } else {
        // Racing cruise: warm golden alpine floodlight glow
        bulb.material.color.setHex(0xffd166);
      }
    }
  }

  private buildStartGantry(high: boolean): void {
    const g = new THREE.Group();
    g.position.set(0, 0, 500);
    const pillarMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
    const span = HALF_W + 14;
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(12, 92, 12), pillarMat);
      post.position.set(0, 46, side * span);
      post.castShadow = high;
      g.add(post);
    }
    // Overhead checkered banner beam
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(14, 24, span * 2 + 16),
      new THREE.MeshLambertMaterial({ color: 0x1e293b }),
    );
    beam.position.set(0, 92, 0);
    g.add(beam);

    // Glowing red-gold accent strip along both faces of the banner
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(16, 4, span * 2),
      new THREE.MeshBasicMaterial({ color: 0xffd166 }),
    );
    strip.position.set(0, 102, 0);
    g.add(strip);

    // 3 F1-style start lights hanging beneath the gantry
    for (let i = -1; i <= 1; i++) {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(6.5, high ? 10 : 6, high ? 8 : 5),
        new THREE.MeshBasicMaterial({ color: 0xffd166 }),
      );
      lamp.position.set(0, 76, i * 36);
      g.add(lamp);
      this.gantryLights.push(lamp);
    }
    this.group.add(g);
  }

  private buildBaleaLakeAndChalet(high: boolean): THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial> {
    // Glacial Bâlea Lac sitting in the scenic central mountain basin (clear of all track segments!)
    const lakeX = 65;
    const lakeZ = 80;
    const lake = new THREE.Mesh(
      new THREE.CircleGeometry(210, high ? 32 : 20),
      new THREE.MeshLambertMaterial({ color: 0x104966 }),
    );
    lake.rotation.x = -Math.PI / 2;
    lake.scale.set(1.25, 0.85, 1);
    lake.position.set(lakeX, -15, lakeZ);
    this.group.add(lake);

    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(185, high ? 28 : 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.24, depthWrite: false }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.scale.set(1.2, 0.8, 1);
    glow.position.set(lakeX, -14.2, lakeZ);
    this.group.add(glow);

    // Rocky Bâlea peninsula at the origin so the end-of-match 3D podium stands solidly above the glacial lake!
    const peninsula = new THREE.Mesh(
      new THREE.CylinderGeometry(126, 146, 18, high ? 20 : 12),
      new THREE.MeshLambertMaterial({ color: 0x334155 }),
    );
    peninsula.position.set(0, -9.5, 0);
    peninsula.receiveShadow = high;
    const peninsulaRim = new THREE.Mesh(
      new THREE.RingGeometry(118, 126, high ? 24 : 14),
      new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    peninsulaRim.rotation.x = -Math.PI / 2;
    peninsulaRim.position.set(0, -0.2, 0);
    this.group.add(peninsula, peninsulaRim);

    // Cabana Bâlea (warm wooden mountain chalet overlooking the lake & track)
    const chalet = new THREE.Group();
    chalet.position.set(-195, -16, 95);
    chalet.rotation.y = 0.45;
    const walls = new THREE.Mesh(
      new THREE.BoxGeometry(74, 38, 52),
      new THREE.MeshLambertMaterial({ color: 0x6b4226 }),
    );
    walls.position.y = 19;
    const roof = new THREE.Mesh(
      painted(new THREE.ConeGeometry(54, 42, 4), (_x, y) => (y > 4 ? 0xe2eef8 : 0x3f2314)),
      new THREE.MeshLambertMaterial({ vertexColors: true }),
    );
    roof.position.y = 56;
    roof.rotation.y = Math.PI / 4;
    const windowGlow = new THREE.Mesh(
      new THREE.BoxGeometry(76, 12, 26),
      new THREE.MeshBasicMaterial({ color: 0xffd27d }),
    );
    windowGlow.position.y = 20;
    chalet.add(walls, roof, windowGlow);
    this.group.add(chalet);

    return glow;
  }

  private buildCarpathianMountains(high: boolean): void {
    const count = high ? 26 : 16;
    const peakPaint: Paint = (_x, y) => (y > 95 ? 0xdbeafe : y > 10 ? 0x2c3e55 : 0x182538);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + 0.13;
      const dist = 1320 + ((i * 197) % 420);
      const radius = 210 + ((i * 89) % 180);
      const height = 270 + ((i * 131) % 310);
      const peak = new THREE.Mesh(
        painted(new THREE.ConeGeometry(radius, height, high ? 6 : 5), peakPaint),
        mat,
      );
      peak.position.set(Math.cos(a) * dist, height / 2 - 30, Math.sin(a) * dist);
      peak.rotation.y = i * 0.7;
      this.group.add(peak);
    }
  }

  private buildAlpinePines(high: boolean): void {
    const candidates: [number, number, number][] = [];
    const total = high ? 84 : 44;
    // Deterministic pseudo-random ring & inner-valley pine scatter, strictly outside the road corridor!
    for (let i = 0; i < total * 3 && candidates.length < total; i++) {
      const a = ((i * 137.5) % 360) * (Math.PI / 180);
      const ringChoice = i % 3 === 0 ? 180 + ((i * 47) % 240) : 980 + ((i * 73) % 360);
      const x = Math.round(Math.cos(a) * ringChoice);
      const z = Math.round(Math.sin(a) * ringChoice);
      // Keep clear of Bâlea Lac & Chalet
      if (Math.hypot(x - 65, z - 80) < 275 || Math.hypot(x + 195, z - 95) < 95) continue;
      const proj = nearestTrackPoint(x * FP, z * FP);
      const safe = (HALF_W + 46) * FP;
      if (proj.dist2 < safe * safe) continue;
      const scale = 0.85 + ((i * 19) % 7) * 0.12;
      candidates.push([x, z, scale]);
    }
    if (candidates.length === 0) return;

    const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(4, 5.5, 18, 5),
      new THREE.MeshLambertMaterial({ color: 0x4a2e1b }),
      candidates.length,
    );
    const foliage = new THREE.InstancedMesh(
      painted(new THREE.ConeGeometry(22, 56, 6), (_x, y) => (y > 16 ? 0xcbd5e1 : y > -4 ? 0x1e5140 : 0x13352b)),
      new THREE.MeshLambertMaterial({ vertexColors: true }),
      candidates.length,
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const pos = new THREE.Vector3();
    candidates.forEach(([x, z, sc], i) => {
      s.set(sc, sc, sc);
      pos.set(x, -18 + 9 * sc, z);
      m.compose(pos, q, s);
      trunks.setMatrixAt(i, m);
      pos.set(x, -18 + 38 * sc, z);
      m.compose(pos, q, s);
      foliage.setMatrixAt(i, m);
    });
    this.group.add(trunks, foliage);
  }

  private buildStreetLamps(ribbon: readonly OffsetEdge[], high: boolean): void {
    const step = high ? 2 : 3;
    const spots: OffsetEdge[] = [];
    for (let i = 0; i < ribbon.length; i += step) spots.push(ribbon[i]!);

    const poles = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(2.2, 2.8, 72, 5),
      new THREE.MeshLambertMaterial({ color: 0x475569 }),
      spots.length,
    );
    const bulbs = new THREE.InstancedMesh(
      new THREE.SphereGeometry(5.5, 6, 5),
      new THREE.MeshBasicMaterial({ color: 0xffdf8e }),
      spots.length,
    );
    const m = new THREE.Matrix4();
    spots.forEach((e, i) => {
      const px = e.lx + e.nx * 14;
      const pz = e.lz + e.nz * 14;
      m.makeTranslation(px, 34, pz);
      poles.setMatrixAt(i, m);
      m.makeTranslation(px - e.nx * 12, 70, pz - e.nz * 12);
      bulbs.setMatrixAt(i, m);
    });
    this.group.add(poles, bulbs);
  }

  private buildStars(high: boolean): void {
    const count = high ? 260 : 120;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = ((i * 137.5) % 360) * (Math.PI / 180);
      const r = 1100 + ((i * 211) % 1400);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 280 + ((i * 97) % 750);
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xe0f2fe, size: 7, sizeAttenuation: true }));
    this.group.add(stars);
  }
}
