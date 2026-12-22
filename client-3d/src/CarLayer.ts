import * as THREE from 'three';
import { PLAYER_COLORS, PU_GHOST, PU_OIL, TICK_RATE, sortedPlayers, type GameEvent, type GameState, type PlayerState } from '@masinute/shared';
import type { RenderView } from '@client/net/view';
import { reducedEffects } from '@client/settings';
import { ANTENNA_BASE, CarView } from './Car';
import { Label } from './Label';
import type { Quality } from './settings3d';
import { GlowPoints, SparkBursts } from './Sparks';
import { blobShadow, glowDot, powerupIcon } from './textures';
import { CEILING_Y, toWorld } from './coords';

const MAX_CARS = 6;
/** A bump this strong (impulse) counts as a full-strength hit for hops, sparks and camera shake. */
const HARD_HIT = 160000;
const UP = new THREE.Vector3(0, 1, 0);
const POWERUP_BADGE_SIZE = 28;
const POWERUP_BADGE_SPACING = 34;

/**
 * Every car plus what is drawn for all of them in one go: antenna poles (instanced), blob shadows
 * (instanced, only without real shadows), antenna sparks and boost flames (one Points each),
 * collision sparks; name labels, active power-up badges and "zzz" over idle players.
 */
export class CarLayer {
  readonly group = new THREE.Group();
  private readonly cars = new Map<string, CarView>();
  private readonly poles: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh | null;
  private readonly antennaSparks: GlowPoints;
  private readonly flames: GlowPoints;
  private readonly sparks: SparkBursts;
  private readonly fartClouds: SparkBursts;
  private readonly labels = new Map<string, { name: Label; zzz: Label; powerup: THREE.Sprite }>();
  private readonly powerupTextures = new Map<number, THREE.CanvasTexture>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly base = new THREE.Vector3();
  private readonly tip = new THREE.Vector3();
  private readonly size = new THREE.Vector3();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private clock = 0;
  /** "TU" over the own car (not on the chase camera, where it would sit right in front of the lens). */
  showOwnLabel = true;
  /** Camera shake asked for by hits this frame (0..1), read and cleared by the camera. */
  shake = 0;

  constructor(
    private readonly quality: Quality,
    private readonly meId: string,
  ) {
    const high = quality === 'high';
    const dot = glowDot();
    this.poles = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.7, 0.7, 1, 4).translate(0, 0.5, 0),
      new THREE.MeshLambertMaterial({ color: 0x8c8296 }),
      MAX_CARS,
    );
    this.poles.frustumCulled = false;
    this.group.add(this.poles);
    if (high) {
      this.shadows = null;
    } else {
      this.shadows = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }),
        MAX_CARS,
      );
      this.shadows.frustumCulled = false;
      this.shadows.renderOrder = -1;
      this.group.add(this.shadows);
    }
    this.antennaSparks = new GlowPoints(MAX_CARS, 0xbfe8ff, 16, dot);
    this.flames = new GlowPoints(MAX_CARS * 2, 0xff9a3c, 18, dot);
    this.sparks = new SparkBursts(high ? 160 : 72, dot);
    this.fartClouds = new SparkBursts(high ? 100 : 48, dot, 0x80ed99, 20);
    this.group.add(this.antennaSparks.points, this.flames.points, this.sparks.object, this.fartClouds.object);

  }

  onEvents(events: readonly GameEvent[], state: Readonly<GameState>): void {
    const reduced = reducedEffects();
    for (const e of events) {
      if (e.type === 'bump') {
        const strength = Math.min(1, e.force / HARD_HIT);
        this.cars.get(e.a)?.bump(strength);
        this.cars.get(e.b)?.bump(strength);
        const extra = this.quality === 'high' && !reduced ? 18 : 8;
        this.sparks.burst(toWorld(e.x), 14, toWorld(e.y), Math.round((reduced ? 4 : 6) + strength * extra), 60 + strength * 160);
        const mine = e.a === this.meId || e.b === this.meId;
        if (!reduced && strength > 0.35 && state.players[this.meId]) this.shake = Math.max(this.shake, mine ? strength : strength * 0.4);
      } else if (e.type === 'wallBump') {
        const strength = Math.min(1, e.force / 1800);
        this.cars.get(e.playerId)?.bump(strength * 0.45);
        this.sparks.burst(toWorld(e.x), 12, toWorld(e.y), reduced ? 4 : Math.round(6 + strength * 10), 50 + strength * 110);
        if (!reduced && e.playerId === this.meId && strength > 0.45) this.shake = Math.max(this.shake, strength * 0.45);
      } else if (e.type === 'taunt') {
        const car = this.cars.get(e.playerId);
        if (!car) continue;
        car.bump(e.kind === 'flex' ? 0.65 : 0.45);
        const pos = car.root.position;
        if (e.kind === 'fart') {
          this.fartClouds.burst(pos.x, 12, pos.z, reduced ? 8 : 22, 95);
        } else {
          this.sparks.burst(pos.x, 22, pos.z, reduced ? 6 : 14, 110);
        }
      } else if (e.type === 'pickup' && e.kind === PU_OIL) {
        const car = this.cars.get(e.playerId);
        if (car) this.fartClouds.burst(car.root.position.x, 12, car.root.position.z, reduced ? 8 : 20, 90);
      } else if (e.type === 'out') {
        const car = this.cars.get(e.playerId);
        if (car) this.sparks.burst(car.root.position.x, 14, car.root.position.z, reduced ? 8 : 24, 150);
        if (!reduced && e.byId === this.meId) this.shake = Math.max(this.shake, 0.72);
      }
    }
  }

  update(state: Readonly<GameState>, view: RenderView, dt: number): void {
    this.clock += dt;
    const players = sortedPlayers(state as GameState);
    for (const [id, car] of this.cars) {
      if (state.players[id]) continue;
      this.group.remove(car.root);
      car.dispose();
      this.cars.delete(id);
      const labels = this.labels.get(id);
      labels?.name.dispose();
      labels?.zzz.dispose();
      labels?.powerup.material.dispose();
      this.labels.delete(id);
    }

    let i = 0;
    for (const p of players) {
      let car = this.cars.get(p.id);
      if (!car) {
        car = new CarView(p, this.quality);
        this.cars.set(p.id, car);
        this.group.add(car.root);
        this.addLabels(p, car);
      }
      car.update(p, view.poses.get(p.id), dt, state.arenaMap);

      // Fantomă: see-through on your own screen; invisible to others but for a shimmer every second,
      // flickering for everyone in its last second.
      let ghostHidden = false;
      if (p.effect === PU_GHOST && p.alive) {
        const lastSecond = p.effectTicks < TICK_RATE;
        const flicker = lastSecond && Math.floor(this.clock * 12) % 2 === 0;
        if (p.id === this.meId) car.setOpacity(flicker ? 0.8 : 0.4);
        else {
          const shimmer = this.clock % 1 < 0.12;
          ghostHidden = !(flicker || shimmer);
          car.setOpacity(0.3);
        }
      } else car.setOpacity(1);
      const visible = !car.hidden && !ghostHidden;
      car.root.visible = visible;

      this.drawExtras(i, car, p.boostTicks > 0, visible, state.arenaMap === 'classic');
      this.syncLabels(p, car);
      i++;
    }
    for (; i < MAX_CARS; i++) this.hideExtras(i);
    this.poles.instanceMatrix.needsUpdate = true;
    if (this.shadows) this.shadows.instanceMatrix.needsUpdate = true;
    this.antennaSparks.commit();
    this.flames.commit();
    this.sparks.update(dt);
    this.fartClouds.update(dt);
  }

  /** Antenna pole from its mount up to the ceiling (leaning with the car), its spark, shadow and boost flames. */
  private drawExtras(i: number, car: CarView, boosting: boolean, visible: boolean, ceiling: boolean): void {
    if (!visible) {
      this.hideExtras(i);
      return;
    }
    car.root.updateMatrixWorld();
    this.base.copy(ANTENNA_BASE).applyMatrix4(car.body.matrixWorld);
    if (car.falling || !ceiling) {
      this.tip.copy(ANTENNA_BASE).setY(ANTENNA_BASE.y + (ceiling ? 60 : 21)).applyMatrix4(car.body.matrixWorld);
    } else {
      // The tip slides along the net: it trails the mount by the car's lean.
      this.tip.set(this.base.x, CEILING_Y, this.base.z);
    }
    this.v.subVectors(this.tip, this.base);
    const len = this.v.length();
    this.q.setFromUnitVectors(UP, this.v.normalize());
    this.m.compose(this.base, this.q, this.size.set(1, len, 1));
    this.poles.setMatrixAt(i, this.m);

    // Flickering spark where the antenna touches the net.
    const flick = Math.sin(this.clock * 37 + i * 11) + Math.sin(this.clock * 23 + i * 5);
    if (ceiling && !car.falling && flick > -0.6) this.antennaSparks.set(i, this.tip.x, this.tip.y - 1, this.tip.z);
    else this.antennaSparks.hide(i);

    if (boosting && !car.falling) {
      for (let k = 0; k < 2; k++) {
        this.v.set(-24, 10, k === 0 ? -6 : 6).applyMatrix4(car.body.matrixWorld);
        this.flames.set(i * 2 + k, this.v.x, this.v.y, this.v.z);
      }
    } else {
      this.flames.hide(i * 2);
      this.flames.hide(i * 2 + 1);
    }

    if (this.shadows) {
      if (car.falling) this.shadows.setMatrixAt(i, this.zero);
      else {
        const s = 52 * car.scale;
        this.m.makeScale(s, 1, s).setPosition(car.root.position.x, 0.4, car.root.position.z);
        this.shadows.setMatrixAt(i, this.m);
      }
    }
  }

  private hideExtras(i: number): void {
    this.poles.setMatrixAt(i, this.zero);
    this.shadows?.setMatrixAt(i, this.zero);
    this.antennaSparks.hide(i);
    this.flames.hide(i * 2);
    this.flames.hide(i * 2 + 1);
  }

  private addLabels(p: Readonly<PlayerState>, car: CarView): void {
    const mine = p.id === this.meId;
    const color = mine ? '#ffe066' : '#' + PLAYER_COLORS[p.slot % PLAYER_COLORS.length]!.toString(16).padStart(6, '0');
    const name = new Label(color, mine ? 0.8 : 1);
    const zzz = new Label('#d8e2ff', 0.9);
    zzz.setText('zzz');
    const powerup = new THREE.Sprite(new THREE.SpriteMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    powerup.scale.set(POWERUP_BADGE_SIZE, POWERUP_BADGE_SIZE, 1);
    powerup.renderOrder = name.sprite.renderOrder;
    car.root.add(name.sprite, zzz.sprite, powerup);
    this.labels.set(p.id, { name, zzz, powerup });
  }

  /** Stack the name, active power-up and idle marker above the driver. */
  private syncLabels(p: Readonly<PlayerState>, car: CarView): void {
    const labels = this.labels.get(p.id);
    if (!labels) return;
    const mine = p.id === this.meId;
    labels.name.setText(mine ? 'TU' : p.name);
    const top = 44 * car.scale + car.body.position.y + 14;
    labels.name.sprite.visible = !car.falling && (!mine || this.showOwnLabel);
    labels.name.sprite.position.set(0, top, 0);

    // Keep an opponent's Fantomă shimmer faint and unmarked.
    const texture = p.alive && !p.left && p.effectTicks > 0 && (mine || p.effect !== PU_GHOST)
      ? this.powerupTexture(p.effect)
      : undefined;
    const badge = labels.powerup;
    badge.visible = !!texture;
    if (texture) {
      if (badge.material.map !== texture) {
        badge.material.map = texture;
        badge.material.needsUpdate = true;
      }
      badge.position.set(0, top + (labels.name.sprite.visible ? POWERUP_BADGE_SPACING : 0), 0);
    }

    labels.zzz.sprite.visible = !car.falling && !mine && p.idle && p.alive;
    labels.zzz.sprite.position.set(0, top + (texture ? 2 * POWERUP_BADGE_SPACING : 16) + Math.sin(this.clock * 3) * 2, 0);
  }

  private powerupTexture(kind: number): THREE.CanvasTexture | undefined {
    const cached = this.powerupTextures.get(kind);
    if (cached) return cached;
    const icon = powerupIcon(kind);
    if (!icon) return undefined;
    const texture = new THREE.CanvasTexture(icon);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.powerupTextures.set(kind, texture);
    return texture;
  }

  dispose(): void {
    for (const car of this.cars.values()) car.dispose();
    for (const { name, zzz, powerup } of this.labels.values()) {
      name.dispose();
      zzz.dispose();
      powerup.material.dispose();
    }
    for (const texture of this.powerupTextures.values()) texture.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }

  /** Where the player's car is drawn (camera target), or null when it has none. */
  carOf(id: string): CarView | undefined {
    return this.cars.get(id);
  }
}
