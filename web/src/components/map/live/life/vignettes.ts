/**
 * The map's animated life: whales, dolphins, birds, volcanoes, people — each
 * a small scene ("vignette") anchored at a real place.
 *
 * A vignette is drawn in its own units, about one unit per animal, and the
 * engine scales it with the camera so it stays readable at any zoom. Scenes
 * that belong to the sea check the real bathymetry and only break the
 * surface where there is water; scenes on land stand on the real terrain;
 * routes that follow real geography (a fiord, a glacier, a lake) run in real
 * kilometres while only the craft on them is enlarged.
 */
import * as THREE from 'three';

import type {Bed, SoundEvent, Soundscape} from './audio';
import {Particles, Ripples} from './particles';
import * as M from './models';

export type LifeTheme = 'nz' | 'me';

export interface LifeWorld {
  /** Terrain/seafloor height in metres at world km. */
  height(x: number, z: number): number;
  /** Whether world km (x, z) is a lake. */
  isLake(x: number, z: number): boolean;
  /** lat/lon -> world km. */
  toWorld(lat: number, lon: number): {x: number; z: number};
  exag: number;
  sound: Soundscape;
  /** The camera's tilt from straight down and its bearing (radians), as OrbitControls has them. */
  view(): {polar: number; azimuth: number};
}

export type LifeInfo = {
  id: string;
  theme: LifeTheme;
  name: string;
  what: string;
  blurb: string;
  lat: number;
  lon: number;
  beds: Bed[];
  /** Relative size on screen. */
  size: number;
  /** Lower = more important when two overlap. */
  priority: number;
  /** Hidden when the camera is further than this (km); for small, earthbound scenes. */
  maxDistance?: number;
  /**
   * How the scene's world size follows the camera distance: size ∝ distance^grow.
   * The default (0.92) keeps a scene near-constant on screen, so it shrinks
   * against the land as you fly in. Landmarks whose point is their size (a
   * giant tree, a hobbit hole) use less: smaller from afar, larger up close,
   * the same as before at 4.5 km.
   */
  grow?: number;
};

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const rand =(a: number, b: number) => a + Math.random() * (b - a);
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp = THREE.MathUtils.clamp;

export abstract class Vignette {
  readonly group = new THREE.Group();
  readonly anchor: {x: number; z: number};
  /** Kilometres per unit, set by the engine every frame. */
  s = 1;
  /** World y of the group origin (sea level, or the ground at the anchor). */
  baseY = 0;
  readonly onSea: boolean;
  protected readonly focusLocal = new THREE.Vector3();
  private readonly focusWorld = new THREE.Vector3();

  constructor(readonly info: LifeInfo, protected world: LifeWorld, onSea: boolean) {
    this.anchor = world.toWorld(info.lat, info.lon);
    this.onSea = onSea;
  }

  /** Place the group for this frame. */
  layout(s: number) {
    this.s = s;
    const h = this.world.height(this.anchor.x, this.anchor.z);
    this.baseY = this.onSea ? 0 : (Math.max(h, 0) * this.world.exag) / 1000;
    this.group.position.set(this.anchor.x, this.baseY, this.anchor.z);
    this.group.scale.setScalar(s);
  }

  abstract update(dt: number, t: number): void;

  /** Where the eye should go: the main actor, in world space. */
  focus() {
    return this.focusWorld.copy(this.focusLocal).multiplyScalar(this.s).add(this.group.position);
  }

  protected emit(name: SoundEvent, strength = 1) {
    this.world.sound.event(this.info.id, name, strength);
  }

  /** World km of a local point. */
  protected wx(lx: number) {
    return this.anchor.x + lx * this.s;
  }
  protected wz(lz: number) {
    return this.anchor.z + lz * this.s;
  }

  /** Local y of the ground (or sea surface, whichever is higher) at local x, z. */
  protected groundY(lx: number, lz: number) {
    const h = this.world.height(this.wx(lx), this.wz(lz));
    return ((Math.max(h, 0) * this.world.exag) / 1000 - this.baseY) / this.s;
  }

  protected isSea(lx: number, lz: number) {
    return this.world.height(this.wx(lx), this.wz(lz)) < -1.5;
  }

  /** Local position of a real-world point (km). */
  protected local(x: number, z: number, out: THREE.Vector3, y = 0) {
    return out.set((x - this.anchor.x) / this.s, y, (z - this.anchor.z) / this.s);
  }

  /** Unit vector (world x, z) from the anchor toward the nearest land. */
  protected towardLand(maxKm = 8) {
    for (let r = 0.25; r <= maxKm; r *= 1.35) {
      let best = -1;
      let bestH = 0;
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * TAU;
        const h = this.world.height(this.anchor.x + Math.cos(a) * r, this.anchor.z + Math.sin(a) * r);
        if (h > bestH) {
          bestH = h;
          best = a;
        }
      }
      if (best >= 0) return {x: Math.cos(best), z: Math.sin(best)};
    }
    return {x: 1, z: 0};
  }
}

/** Rate-based emission: how many to emit this frame. */
class Rate {
  private acc = 0;
  take(perSecond: number, dt: number) {
    this.acc += perSecond * dt;
    const n = Math.floor(this.acc);
    this.acc -= n;
    return n;
  }
}

/** Orient a +X-facing object along a direction with pitch and roll. */
function orient(o: THREE.Object3D, heading: number, pitch: number, roll = 0) {
  o.rotation.set(0, 0, 0);
  o.rotation.order = 'YZX';
  o.rotation.y = -heading;
  o.rotation.z = pitch;
  o.rotation.x = roll;
}

// ═══ the sea ═══════════════════════════════════════════════════════════

/** A pod of dolphins rolling at the surface, now and then leaping clear. */
class DolphinPod extends Vignette {
  private dolphins: {j: M.Jointed; off: THREE.Vector2; arc: {x: number; z: number; dir: number; u: number; dur: number; len: number; h: number; leap: boolean} | null; wait: number; lastY: number; spin: number}[] = [];
  private center = new THREE.Vector2();
  private heading = rand(0, TAU);
  private spray = new Particles(260, 'spray');
  private rings = new Ripples(12);

  constructor(info: LifeInfo, world: LifeWorld, private hectors: boolean) {
    super(info, world, true);
    const n = hectors ? 3 : 4;
    for (let i = 0; i < n; i++) {
      const j = M.dolphin(hectors);
      j.root.scale.setScalar(hectors ? 0.55 : 0.75);
      j.root.visible = false;
      this.group.add(j.root);
      this.dolphins.push({j, off: new THREE.Vector2(rand(-0.5, 0.2) - i * 0.25, rand(-0.45, 0.45)), arc: null, wait: rand(0, 1.5), lastY: -1, spin: 0});
    }
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.spray.points, this.rings.group);
  }

  update(dt: number) {
    const speed = this.hectors ? 0.28 : 0.42;
    // Steer: home toward the anchor, and away from land.
    const dist = this.center.length();
    const ahead = {x: this.center.x + Math.cos(this.heading) * 0.8, z: this.center.y + Math.sin(this.heading) * 0.8};
    if (!this.isSea(ahead.x, ahead.z) || dist > 1.6) {
      const home = Math.atan2(-this.center.y, -this.center.x);
      let d = home - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += clamp(d, -1, 1) * dt * 0.9 + (this.isSea(ahead.x, ahead.z) ? 0 : dt * 1.4);
    } else this.heading += Math.sin(performance.now() / 4100) * dt * 0.15;
    this.center.x += Math.cos(this.heading) * speed * dt;
    this.center.y += Math.sin(this.heading) * speed * dt;

    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    for (const d of this.dolphins) {
      if (!d.arc) {
        d.wait -= dt;
        d.j.root.visible = false;
        if (d.wait > 0) continue;
        const x = this.center.x + d.off.x * ch - d.off.y * sh;
        const z = this.center.y + d.off.x * sh + d.off.y * ch;
        if (!this.isSea(x, z)) {
          d.wait = 0.5;
          continue;
        }
        const leap = Math.random() < (this.hectors ? 0.12 : 0.3);
        const len = leap ? rand(0.75, 1.05) : rand(0.42, 0.55);
        d.arc = {x, z, dir: this.heading + rand(-0.15, 0.15), u: 0, len, dur: len / (leap ? 0.95 : speed * 1.35), h: leap ? rand(0.26, 0.4) : rand(0.025, 0.05), leap};
        d.spin = leap && Math.random() < 0.25 ? TAU : 0;
      }
      const a = d.arc;
      a.u += dt / a.dur;
      if (a.u >= 1) {
        d.arc = null;
        d.wait = rand(0.2, 1.4);
        continue;
      }
      // Body centre runs from below the surface, up to h, and back down.
      const depth = 0.09;
      const y = -depth + (a.h + depth) * 4 * a.u * (1 - a.u);
      const dy = (a.h + depth) * 4 * (1 - 2 * a.u);
      const along = a.u * a.len - a.len / 2;
      const x = a.x + Math.cos(a.dir) * along;
      const z = a.z + Math.sin(a.dir) * along;
      const root = d.j.root;
      root.visible = true;
      root.position.set(x, y, z);
      const pitch = Math.atan2(dy, a.len);
      orient(root, a.dir, pitch, d.spin * ease(a.u));
      // Fluke beat while swimming; held straight in the air.
      (d.j.parts.rear as THREE.Object3D).rotation.z = y < 0 ? Math.sin(performance.now() / 90) * 0.18 : -pitch * 0.15;
      // Breaking the surface.
      if (a.leap && d.lastY < 0 && y >= 0) {
        this.spray.splash(x, 0, z, 26, 0.35, 0.03, 1.0);
        this.rings.spawn(x, 0.004, z, 0.22);
        this.emit('splash', 0.5);
      } else if (d.lastY >= 0 && y < 0) {
        this.spray.splash(x, 0, z, a.leap ? 46 : 8, a.leap ? 0.55 : 0.2, a.leap ? 0.035 : 0.02, a.leap ? 1.3 : 0.6);
        this.rings.spawn(x, 0.004, z, a.leap ? 0.4 : 0.18);
        if (a.leap) this.emit('splash', 1);
      }
      d.lastY = y;
      this.focusLocal.set(x, Math.max(y, 0), z);
    }
    this.spray.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Sperm whale: logging at the surface, blowing forward-left, fluking down to dive. */
class SpermWhale extends Vignette {
  private w = M.spermWhale();
  private spout = new Particles(260, 'steam');
  private drip = new Particles(120, 'spray');
  private rings = new Ripples(6);
  private phase: 'surface' | 'dive' | 'down' = 'surface';
  private t = 0;
  private blows = 0;
  private pos = new THREE.Vector3();
  private heading = rand(0, TAU);
  private rate = new Rate();
  private blowing = 0;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    this.w.root.scale.setScalar(1.15);
    this.spout.drag = 1.1;
    this.spout.wind.set(0.06, 0.02, 0.03);
    this.spout.opacity = 0.85;
    this.drip.gravity = 2.2;
    this.drip.floor = -0.02;
    this.group.add(this.w.root, this.spout.points, this.drip.points, this.rings.group);
  }

  private resurface() {
    for (let k = 0; k < 20; k++) {
      const a = rand(0, TAU);
      const r = rand(0, 1.2);
      if (this.isSea(Math.cos(a) * r, Math.sin(a) * r) && this.isSea(Math.cos(a) * r + 0.6, Math.sin(a) * r)) {
        this.pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        break;
      }
    }
    this.heading = rand(0, TAU);
  }

  update(dt: number) {
    this.t += dt;
    const root = this.w.root;
    const rear = this.w.parts.rear as THREE.Object3D;
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    if (this.phase === 'surface') {
      root.visible = true;
      this.pos.x += ch * 0.025 * dt;
      this.pos.z += sh * 0.025 * dt;
      const bob = Math.sin(this.t * 0.9) * 0.008;
      root.position.set(this.pos.x, -0.085 + bob, this.pos.z);
      orient(root, this.heading, Math.sin(this.t * 0.6) * 0.015);
      rear.rotation.z = Math.sin(this.t * 0.7) * 0.05;
      if (this.t > 1 + this.blows * 5 && this.blows < 3) {
        this.blows++;
        this.blowing = 0.55;
        this.emit('blow', 1);
        this.rings.spawn(this.pos.x + ch * 0.45, 0.004, this.pos.z + sh * 0.45, 0.3, 3);
      }
      if (this.t > 16) {
        this.phase = 'dive';
        this.t = 0;
      }
    } else if (this.phase === 'dive') {
      const u = clamp(this.t / 4.2, 0, 1);
      const pitch = -1.5 * ease(clamp(u * 1.3, 0, 1));
      const sink = -0.085 - 0.9 * u * u;
      this.pos.x += ch * 0.05 * dt;
      this.pos.z += sh * 0.05 * dt;
      root.position.set(this.pos.x, sink + 0.25 * Math.sin(Math.PI * clamp(u * 1.2, 0, 1)), this.pos.z);
      orient(root, this.heading, pitch);
      rear.rotation.z = 0.45 * Math.sin(Math.PI * u);
      // Water streams off the raised flukes.
      const tail = new THREE.Vector3(-0.55, 0, 0).applyEuler(root.rotation).multiplyScalar(root.scale.x).add(root.position);
      if (tail.y > 0.05) for (let k = this.rate.take(70, dt); k > 0; k--) this.drip.emit(tail.x + rand(-0.06, 0.06), tail.y, tail.z + rand(-0.06, 0.06), rand(-0.03, 0.03), rand(-0.1, 0), rand(-0.03, 0.03), 0.014, 1.0);
      if (u >= 1) {
        this.phase = 'down';
        this.t = 0;
        this.rings.spawn(this.pos.x, 0.004, this.pos.z, 0.55, 5);
        this.emit('splash', 0.6);
      }
    } else {
      root.visible = false;
      if (this.t > 9) {
        this.resurface();
        this.phase = 'surface';
        this.t = 0;
        this.blows = 0;
      }
    }
    // The sperm whale's blow: one bushy jet angled forward and to the left.
    if (this.blowing > 0) {
      this.blowing -= dt;
      const bx = this.pos.x + ch * 0.5 - sh * 0.05;
      const bz = this.pos.z + sh * 0.5 + ch * 0.05;
      for (let k = this.rate.take(150, dt); k > 0; k--) {
        const sp = rand(0.5, 0.75);
        this.spout.emit(bx, 0.03, bz, (ch * 0.55 - sh * 0.4) * sp + rand(-0.05, 0.05), sp, (sh * 0.55 + ch * 0.4) * sp + rand(-0.05, 0.05), rand(0.05, 0.08), rand(2.2, 3.2), 3.5);
      }
    }
    this.focusLocal.set(this.pos.x, 0, this.pos.z);
    this.spout.update(dt, this.s);
    this.drip.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Humpback: a tall, bushy blow — and every so often, a full breach. */
class Humpback extends Vignette {
  private w = M.humpback();
  private spout = new Particles(200, 'steam');
  private spray = new Particles(420, 'spray');
  private mist = new Particles(80, 'steam');
  private rings = new Ripples(8);
  private phase: 'surface' | 'breach' | 'down' = 'surface';
  private t = 0;
  private pos = new THREE.Vector3();
  private heading = rand(0, TAU);
  private v = 0;
  private y = 0;
  private rate = new Rate();
  private blowing = 0;
  private landed = false;
  private exited = false;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    this.w.root.scale.setScalar(1.2);
    this.spout.drag = 1.2;
    this.spout.wind.set(0.05, 0.02, 0.02);
    this.spray.gravity = 2.0;
    this.spray.floor = -0.02;
    this.mist.drag = 0.6;
    this.mist.wind.set(0.08, 0.03, 0.04);
    this.mist.opacity = 0.6;
    this.group.add(this.w.root, this.spout.points, this.spray.points, this.mist.points, this.rings.group);
  }

  update(dt: number) {
    this.t += dt;
    const root = this.w.root;
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);
    const pecL = this.w.parts.pecL as THREE.Object3D;
    const pecR = this.w.parts.pecR as THREE.Object3D;
    if (this.phase === 'surface') {
      root.visible = true;
      this.pos.x += ch * 0.05 * dt;
      this.pos.z += sh * 0.05 * dt;
      root.position.set(this.pos.x, -0.09 + Math.sin(this.t * 0.8) * 0.01, this.pos.z);
      orient(root, this.heading, 0);
      (this.w.parts.rear as THREE.Object3D).rotation.z = Math.sin(this.t * 0.8) * 0.06;
      pecL.rotation.x = pecR.rotation.x = 0;
      if ((this.t > 1.5 && this.t - dt <= 1.5) || (this.t > 6 && this.t - dt <= 6)) {
        this.blowing = 0.6;
        this.emit('blow', 1.1);
      }
      if (this.t > 10) {
        this.phase = 'down';
        this.t = 0;
        this.rings.spawn(this.pos.x, 0.004, this.pos.z, 0.5, 4);
      }
    } else if (this.phase === 'down') {
      root.visible = false;
      if (this.t > 4) {
        // Breach from somewhere close, in open water.
        for (let k = 0; k < 20; k++) {
          const a = rand(0, TAU);
          const r = rand(0, 1);
          if (this.isSea(Math.cos(a) * r, Math.sin(a) * r)) {
            this.pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
            break;
          }
        }
        this.heading = rand(0, TAU);
        this.phase = 'breach';
        this.t = 0;
        this.y = -0.75;
        this.v = 2.35;
        this.landed = false;
        this.exited = false;
      }
    } else {
      // Ballistic, rising almost vertically, twisting onto its side and
      // crashing back with its pectoral fins flung wide.
      this.v -= 2.0 * dt;
      this.y += this.v * dt;
      const apex = this.v < 0;
      const k = clamp(this.t / 1.6, 0, 1);
      const pitch = 1.3 - 1.25 * ease(k);
      const roll = 1.6 * ease(k);
      this.pos.x += ch * 0.18 * dt;
      this.pos.z += sh * 0.18 * dt;
      root.visible = true;
      root.position.set(this.pos.x, this.y, this.pos.z);
      orient(root, this.heading, pitch, roll);
      pecL.rotation.x = -0.9 * Math.sin(Math.PI * k);
      pecR.rotation.x = 0.9 * Math.sin(Math.PI * k);
      if (!this.exited && this.y > -0.45) {
        this.exited = true;
        this.spray.splash(this.pos.x, 0, this.pos.z, 90, 0.5, 0.04, 1.6);
        this.rings.spawn(this.pos.x, 0.004, this.pos.z, 0.4);
        this.emit('splash', 1);
      }
      if (apex && !this.landed && this.y < 0.02) {
        this.landed = true;
        const fx = this.pos.x - ch * 0.2;
        const fz = this.pos.z - sh * 0.2;
        this.spray.splash(fx, 0, fz, 240, 0.9, 0.05, 1.4);
        for (let i = 0; i < 40; i++) this.mist.emit(fx + rand(-0.3, 0.3), rand(0, 0.2), fz + rand(-0.3, 0.3), rand(-0.2, 0.2), rand(0.2, 0.5), rand(-0.2, 0.2), rand(0.15, 0.3), rand(2, 3.5), 2);
        this.rings.spawn(fx, 0.004, fz, 0.9, 4);
        this.rings.spawn(fx, 0.004, fz, 0.55, 3);
        this.emit('bigSplash', 1.2);
      }
      if (this.y < -1.2) {
        this.phase = 'surface';
        this.t = 0;
        root.visible = false;
        this.pos.x += ch * 0.6;
        this.pos.z += sh * 0.6;
        if (!this.isSea(this.pos.x, this.pos.z)) this.pos.set(0, 0, 0);
      }
    }
    // Humpback blow: a tall, bushy column.
    if (this.blowing > 0) {
      this.blowing -= dt;
      const bx = this.pos.x + ch * 0.32;
      const bz = this.pos.z + sh * 0.32;
      for (let k = this.rate.take(160, dt); k > 0; k--) this.spout.emit(bx, 0.03, bz, rand(-0.08, 0.08), rand(0.7, 1.0), rand(-0.08, 0.08), rand(0.05, 0.09), rand(2.2, 3.4), 3.2);
    }
    this.focusLocal.set(this.pos.x, Math.max(this.y, 0), this.pos.z);
    this.spout.update(dt, this.s);
    this.spray.update(dt, this.s);
    this.mist.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Big-game fishing: a striped marlin leaping, tail-walking, hooked to a boat. */
class Marlin extends Vignette {
  private fish = M.marlin();
  private boat = M.boat({length: 0.9, beam: 0.28, hull: 0xf4f4f0, deck: 0xcfc6b5, cabin: 0xf9f9f6, stripe: 0x1d4f8c});
  private angler = M.person({shirt: 0xf2f2f2, legs: 0x2b3a4f, hat: 0xf0f0f0});
  private line: THREE.Line;
  private spray = new Particles(300, 'spray');
  private rings = new Ripples(10);
  private t = 0;
  private leaps = 0;
  private plan: {x: number; z: number; dir: number; u: number; dur: number; len: number; h: number; walk: boolean} | null = null;
  private wait = 1;
  private lastY = -1;
  private pos = new THREE.Vector3(0.7, -0.2, 0);

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    this.fish.root.scale.setScalar(0.62);
    this.boat.position.set(-0.6, 0, 0.1);
    this.angler.root.scale.setScalar(0.22);
    this.angler.root.position.set(-0.85, 0.06, 0.1);
    this.angler.parts.armL.rotation.z = -1.6;
    this.angler.parts.armR.rotation.z = -1.6;
    this.line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({length: 16}, () => new THREE.Vector3())), new THREE.LineBasicMaterial({color: 0xeeeeee, transparent: true, opacity: 0.8}));
    this.line.frustumCulled = false;
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.fish.root, this.boat, this.angler.root, this.line, this.spray.points, this.rings.group);
  }

  update(dt: number) {
    this.t += dt;
    this.boat.position.y = Math.sin(this.t * 1.3) * 0.006;
    this.boat.rotation.x = Math.sin(this.t * 1.1) * 0.03;
    const root = this.fish.root;
    if (!this.plan) {
      this.wait -= dt;
      root.visible = false;
      // Running under water: the line is pulled toward the fish.
      this.pos.x = 0.6 + Math.sin(this.t * 0.4) * 0.4;
      this.pos.z = Math.cos(this.t * 0.31) * 0.6;
      if (this.wait <= 0) {
        const walk = this.leaps > 1 && Math.random() < 0.45;
        const dir = rand(0, TAU);
        const len = walk ? 0.8 : rand(0.45, 0.7);
        if (this.isSea(this.pos.x, this.pos.z)) {
          this.plan = {x: this.pos.x, z: this.pos.z, dir, u: 0, len, dur: walk ? 1.6 : len / 1.1, h: walk ? 0.12 : rand(0.28, 0.42), walk};
          if (this.leaps === 0) this.emit('reel', 1);
        }
        this.wait = 0.4;
      }
    } else {
      const p = this.plan;
      p.u += dt / p.dur;
      const along = p.u * p.len - p.len / 2;
      const x = p.x + Math.cos(p.dir) * along;
      const z = p.z + Math.sin(p.dir) * along;
      let y: number;
      let pitch: number;
      if (p.walk) {
        // Tail-walking: standing on its tail, thrashing across the surface.
        const k = Math.sin(Math.PI * p.u);
        y = -0.1 + 0.32 * k;
        pitch = 1.25 * Math.min(1, k * 2.5);
        if (Math.random() < 0.5) this.spray.emit(x + rand(-0.05, 0.05), 0.02, z + rand(-0.05, 0.05), rand(-0.3, 0.3), rand(0.3, 0.7), rand(-0.3, 0.3), 0.02, 0.8);
      } else {
        y = -0.12 + (p.h + 0.12) * 4 * p.u * (1 - p.u);
        pitch = Math.atan2((p.h + 0.12) * 4 * (1 - 2 * p.u), p.len) * 0.9;
      }
      root.visible = true;
      root.position.set(x, y, z);
      orient(root, p.dir + Math.sin(this.t * 22) * 0.25, pitch, Math.sin(this.t * 17) * 0.4);
      (this.fish.parts.rear as THREE.Object3D).rotation.y = Math.sin(this.t * 25) * 0.4;
      if (this.lastY < 0 && y >= 0) {
        this.spray.splash(x, 0, z, 30, 0.45, 0.03);
        this.rings.spawn(x, 0.004, z, 0.25);
      } else if (this.lastY >= 0 && y < 0) {
        this.spray.splash(x, 0, z, 55, 0.6, 0.035, 1.2);
        this.rings.spawn(x, 0.004, z, 0.35);
        this.emit('splash', 0.9);
      }
      this.lastY = y;
      this.pos.set(x, y, z);
      if (p.u >= 1) {
        this.plan = null;
        this.leaps++;
        this.wait = this.leaps >= 4 ? rand(3, 5) : rand(0.3, 0.9);
        if (this.leaps >= 4) this.leaps = 0;
      }
    }
    // Fishing line from the rod tip, sagging toward the fish.
    const tip = new THREE.Vector3(-0.72, 0.38, 0.1);
    const end = this.pos.clone();
    end.y = Math.max(end.y, 0);
    const pts = (this.line.geometry.attributes.position as THREE.BufferAttribute);
    for (let i = 0; i < 16; i++) {
      const u = i / 15;
      pts.setXYZ(i, tip.x + (end.x - tip.x) * u, tip.y + (end.y - tip.y) * u - Math.sin(Math.PI * u) * 0.08, tip.z + (end.z - tip.z) * u);
    }
    pts.needsUpdate = true;
    this.focusLocal.set(this.pos.x * 0.5 - 0.3, 0, this.pos.z * 0.5);
    this.spray.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Scuba divers rolling backward off a dive boat; bubbles boil up from below. */
class Scuba extends Vignette {
  private boat = M.boat({length: 0.9, beam: 0.32, hull: 0xe9edf0, deck: 0x9aa3a8, stripe: 0xe0412f});
  private diver = M.person({shirt: 0x15181b, legs: 0x15181b, skin: 0x15181b});
  private tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.25, 3, 8), new THREE.MeshStandardMaterial({color: 0xf2c418, roughness: 0.4, metalness: 0.3}));
  private bubbles = new Particles(400, 'foam');
  private spray = new Particles(80, 'spray');
  private rings = new Ripples(10);
  private t = 0;
  private divers = [new THREE.Vector2(0.3, 0.2), new THREE.Vector2(-0.2, -0.4)];
  private rate = new Rate();

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    // A dive flag: red with a white diagonal.
    const flag = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.4, 5), new THREE.MeshStandardMaterial({color: 0xcccccc}));
    pole.position.y = 0.2;
    const red = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.12), new THREE.MeshStandardMaterial({color: 0xd8282a, side: THREE.DoubleSide}));
    red.position.set(0.08, 0.34, 0);
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.025), new THREE.MeshStandardMaterial({color: 0xffffff, side: THREE.DoubleSide}));
    bar.position.set(0.08, 0.34, 0.001);
    bar.rotation.z = -0.64;
    flag.add(pole, red, bar);
    flag.position.set(-0.3, 0.1, 0);
    this.boat.add(flag);
    this.diver.root.scale.setScalar(0.2);
    this.tank.position.set(-0.12, 0.62, 0);
    this.diver.root.add(this.tank);
    this.bubbles.gravity = 0;
    this.bubbles.drag = 2;
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.boat, this.diver.root, this.bubbles.points, this.spray.points, this.rings.group);
  }

  update(dt: number) {
    this.t += dt;
    this.boat.position.y = Math.sin(this.t * 1.2) * 0.008;
    this.boat.rotation.z = Math.sin(this.t * 0.9) * 0.04;
    // A 14 s cycle: sit on the gunwale, roll back, splash, gone.
    const c = this.t % 14;
    const root = this.diver.root;
    if (c < 2.2) {
      root.visible = true;
      root.position.set(0.05, 0.09, 0.17);
      root.rotation.set(0, Math.PI / 2, 0);
      this.diver.parts.legL.rotation.z = this.diver.parts.legR.rotation.z = 1.4;
    } else if (c < 3.0) {
      const u = (c - 2.2) / 0.8;
      root.position.set(0.05, 0.09 + 0.05 * Math.sin(Math.PI * u) - u * 0.3, 0.17 + u * 0.22);
      root.rotation.set(-u * 2.6, Math.PI / 2, 0);
      if (c - dt < 2.75 && c >= 2.75) {
        this.spray.splash(0.05, 0, 0.42, 40, 0.4, 0.03);
        this.rings.spawn(0.05, 0.004, 0.42, 0.25);
        this.emit('splash', 0.7);
      }
    } else root.visible = false;
    // Bubbles surfacing over the divers below.
    for (const d of this.divers) {
      d.x += Math.sin(this.t * 0.3 + d.y) * 0.02 * dt;
      d.y += Math.cos(this.t * 0.23 + d.x) * 0.02 * dt;
      for (let k = this.rate.take(18, dt); k > 0; k--) this.bubbles.emit(d.x + rand(-0.06, 0.06), 0.003, d.y + rand(-0.06, 0.06), rand(-0.02, 0.02), 0, rand(-0.02, 0.02), rand(0.008, 0.02), rand(0.4, 1.2), 1.5);
    }
    if (Math.floor(this.t / 4) !== Math.floor((this.t - dt) / 4)) this.emit(Math.random() < 0.5 ? 'bubbles' : 'breath', 1);
    this.focusLocal.set(0, 0, 0);
    this.bubbles.update(dt, this.s);
    this.spray.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Gannets wheeling over the sea and folding into vertical plunge-dives. */
class Gannets extends Vignette {
  private birds: {j: M.Jointed; r: number; a: number; h: number; w: number; dive: number; x: number; z: number; y: number}[] = [];
  private spray = new Particles(240, 'spray');
  private rings = new Ripples(10);
  private sea: {x: number; z: number};

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    const d = this.towardLand();
    this.sea = {x: -d.x * 0.6, z: -d.z * 0.6};
    for (let i = 0; i < 9; i++) {
      const j = M.gannet();
      j.root.scale.setScalar(0.42);
      this.group.add(j.root);
      this.birds.push({j, r: rand(0.35, 0.85), a: rand(0, TAU), h: rand(0.35, 0.9), w: rand(0.5, 0.8) * (Math.random() < 0.5 ? 1 : -1), dive: -1, x: 0, z: 0, y: 0});
    }
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.spray.points, this.rings.group);
  }

  update(dt: number, t: number) {
    for (const b of this.birds) {
      const {j} = b;
      const wl = j.parts.wingL as THREE.Object3D;
      const wr = j.parts.wingR as THREE.Object3D;
      if (b.dive < 0) {
        b.a += b.w * dt;
        const x = this.sea.x + Math.cos(b.a) * b.r;
        const z = this.sea.z + Math.sin(b.a) * b.r;
        const y = b.h + Math.sin(t * 0.7 + b.r * 9) * 0.06;
        b.x = x;
        b.z = z;
        b.y = y;
        j.root.position.set(x, y, z);
        const heading = b.a + (b.w > 0 ? Math.PI / 2 : -Math.PI / 2);
        orient(j.root, heading, 0, b.w > 0 ? 0.35 : -0.35);
        const flap = Math.sin(t * 9 + b.r * 20);
        const gliding = Math.sin(t * 0.8 + b.r * 7) > 0.2;
        wl.rotation.set(gliding ? 0.05 : flap * 0.6, 0, 0);
        wr.rotation.set(gliding ? -0.05 : -flap * 0.6, 0, 0);
        if (Math.random() < dt * 0.06 && this.isSea(x, z)) b.dive = 0;
      } else {
        // Fold the wings back into a dart and drop.
        b.dive += dt;
        const k = clamp(b.dive / 0.35, 0, 1);
        wl.rotation.set(-0.3 * k, 1.1 * k, 0);
        wr.rotation.set(0.3 * k, -1.1 * k, 0);
        b.y -= (0.3 + b.dive * 3.2) * dt;
        j.root.position.set(b.x, b.y, b.z);
        orient(j.root, b.a, -1.35 * k);
        if (b.y < 0 && b.dive < 10) {
          this.spray.splash(b.x, 0, b.z, 22, 0.3, 0.025, 1.6);
          this.rings.spawn(b.x, 0.004, b.z, 0.14);
          this.emit('splash', 0.45);
          b.dive = 10;
        }
        if (b.dive > 12) {
          b.dive = -1;
          b.a = rand(0, TAU);
        }
        j.root.visible = b.dive < 10;
      }
      if (b.dive < 0) j.root.visible = true;
    }
    this.focusLocal.set(this.sea.x, 0.4, this.sea.z);
    this.spray.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** Surf rolling into a point break, a surfer riding the face of the set. */
class Surf extends Vignette {
  private waves: {mesh: THREE.Mesh; d: number; along: number; life: number}[] = [];
  private surfer = M.person({shirt: 0x111111, legs: 0x111111});
  private board = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.4, 3, 8).rotateZ(Math.PI / 2).scale(1, 0.25, 1), new THREE.MeshStandardMaterial({color: 0xf6f3e8, roughness: 0.3}));
  private spray = new Particles(300, 'foam');
  private dir: {x: number; z: number};
  private t = 0;
  private rate = new Rate();

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, true);
    this.dir = this.towardLand();
    const geo = new THREE.CylinderGeometry(0.06, 0.06, 1.6, 12, 1, true, 0, Math.PI);
    geo.rotateZ(Math.PI / 2);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const deep = new THREE.Color(0x1f6f86);
    const foam = new THREE.Color(0xf3f7f8);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const c = deep.clone().lerp(foam, THREE.MathUtils.smoothstep(y, 0.035, 0.06));
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.2, metalness: 0.1, side: THREE.DoubleSide});
    for (let i = 0; i < 3; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.waves.push({mesh, d: 1.6 + i * 0.5, along: 0, life: 0});
    }
    this.surfer.root.scale.setScalar(0.2);
    this.surfer.parts.armL.rotation.x = -1.2;
    this.surfer.parts.armR.rotation.x = 1.2;
    this.surfer.parts.legL.rotation.z = 0.3;
    this.surfer.parts.legR.rotation.z = -0.3;
    this.board.position.y = 0.004;
    this.surfer.root.add(this.board);
    this.board.scale.setScalar(1 / 0.2);
    this.board.position.y = 0.02 / 0.2;
    this.spray.drag = 3;
    this.group.add(this.surfer.root, this.spray.points);
  }

  update(dt: number) {
    this.t += dt;
    const heading = Math.atan2(this.dir.z, this.dir.x);
    let riding = false;
    this.waves.forEach((w, i) => {
      // Each wave starts offshore and rolls toward the beach, standing up
      // as it shoals, then breaking from one end.
      w.d -= dt * 0.22;
      if (w.d < -0.2) w.d += 1.8;
      const x = -this.dir.x * w.d;
      const z = -this.dir.z * w.d;
      const h = clamp(1.4 - w.d, 0.2, 1.6);
      const onLand = !this.isSea(x, z);
      w.mesh.visible = !onLand;
      w.mesh.position.set(x, -0.03, z);
      w.mesh.rotation.set(0, -heading, 0);
      w.mesh.scale.set(1, h, h);
      // Foam along the breaking lip.
      if (!onLand && w.d < 1.1) {
        for (let k = this.rate.take(40, dt); k > 0; k--) {
          const a = rand(-0.8, 0.8);
          const px = x - this.dir.z * a;
          const pz = z + this.dir.x * a;
          this.spray.emit(px, 0.06 * h, pz, this.dir.x * 0.1 + rand(-0.03, 0.03), rand(0.02, 0.1), this.dir.z * 0.1 + rand(-0.03, 0.03), rand(0.015, 0.03), rand(0.6, 1.4), 1);
        }
      }
      if (i === 0 && !onLand && w.d < 1.3 && w.d > 0.1) {
        riding = true;
        const along = Math.sin((1.3 - w.d) * 2.2) * 0.6;
        const sx = x - this.dir.z * along + this.dir.x * 0.07;
        const sz = z + this.dir.x * along + this.dir.z * 0.07;
        this.surfer.root.position.set(sx, 0.03 * h, sz);
        orient(this.surfer.root, heading + Math.PI / 2 + Math.cos((1.3 - w.d) * 2.2) * 0.5, 0, -0.25);
        this.focusLocal.set(sx, 0, sz);
        if (Math.random() < 0.6) this.spray.emit(sx, 0.02, sz, rand(-0.1, 0.1), rand(0.1, 0.25), rand(-0.1, 0.1), 0.02, 0.6);
      }
    });
    this.surfer.root.visible = riding;
    if (!riding) this.focusLocal.set(-this.dir.x * 0.6, 0, -this.dir.z * 0.6);
    this.spray.update(dt, this.s);
  }
}

// ═══ fire, steam and water ═════════════════════════════════════════════

/** An active volcano's plume: steam (Whakaari) or ash and fire (Mount Doom). */
class Volcano extends Vignette {
  private steam = new Particles(420, 'steam');
  private smoke = new Particles(300, 'smoke');
  private embers = new Particles(260, 'ember');
  private glow: THREE.Sprite | null = null;
  private rate = new Rate();
  private rate2 = new Rate();
  private nextBoom = rand(6, 14);
  private t = 0;

  constructor(info: LifeInfo, world: LifeWorld, private doom: boolean) {
    super(info, world, false);
    this.steam.drag = 0.35;
    this.steam.wind.set(0.16, 0, 0.06);
    this.steam.opacity = doom ? 0.0 : 0.75;
    this.smoke.drag = 0.3;
    this.smoke.wind.set(0.1, 0, 0.05);
    this.smoke.opacity = doom ? 0.85 : 0.3;
    if (!doom) this.smoke.color = 0x8d8a86;
    this.embers.gravity = 0.8;
    if (doom) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,220,140,1)');
      grd.addColorStop(0.3, 'rgba(255,120,30,0.7)');
      grd.addColorStop(1, 'rgba(255,60,0,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      this.glow = new THREE.Sprite(new THREE.SpriteMaterial({map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true}));
      this.glow.scale.setScalar(0.7);
      this.glow.position.y = 0.08;
      this.group.add(this.glow);
    }
    this.group.add(this.steam.points, this.smoke.points, this.embers.points);
  }

  update(dt: number) {
    this.t += dt;
    const vent = 0.04;
    if (!this.doom) {
      for (let k = this.rate.take(26, dt); k > 0; k--) this.steam.emit(rand(-0.06, 0.06), vent, rand(-0.06, 0.06), rand(-0.04, 0.04), rand(0.35, 0.55), rand(-0.04, 0.04), rand(0.12, 0.18), rand(6, 8), 6);
    }
    for (let k = this.rate2.take(this.doom ? 22 : 4, dt); k > 0; k--) this.smoke.emit(rand(-0.05, 0.05), vent, rand(-0.05, 0.05), rand(-0.03, 0.03), rand(0.3, 0.5), rand(-0.03, 0.03), rand(0.1, 0.16), rand(5, 7), 5);
    if (this.doom && Math.random() < dt * 25) this.embers.emit(rand(-0.04, 0.04), vent, rand(-0.04, 0.04), rand(-0.15, 0.15), rand(0.4, 0.9), rand(-0.15, 0.15), rand(0.012, 0.025), rand(0.8, 1.6));
    this.nextBoom -= dt;
    if (this.nextBoom < 0) {
      this.nextBoom = rand(10, 22);
      this.emit('boom', 1);
      for (let i = 0; i < (this.doom ? 120 : 40); i++) {
        if (this.doom) this.embers.emit(0, vent, 0, rand(-0.5, 0.5), rand(0.9, 1.7), rand(-0.5, 0.5), rand(0.015, 0.035), rand(1.2, 2.2));
        this.smoke.emit(rand(-0.08, 0.08), vent, rand(-0.08, 0.08), rand(-0.08, 0.08), rand(0.6, 1.0), rand(-0.08, 0.08), rand(0.12, 0.2), rand(5, 8), 4);
      }
    }
    if (this.glow) this.glow.material.opacity = 0.75 + Math.sin(this.t * 7) * 0.1 + Math.sin(this.t * 2.3) * 0.1;
    this.focusLocal.set(0, 0.3, 0);
    this.steam.update(dt, this.s);
    this.smoke.update(dt, this.s);
    this.embers.update(dt, this.s);
  }
}

/** Pōhutu: a geyser surging every few seconds, steam drifting downwind. */
class Geyser extends Vignette {
  private jet = new Particles(700, 'spray');
  private steam = new Particles(260, 'steam');
  private rate = new Rate();
  private rate2 = new Rate();
  private t = rand(0, 10);

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    const sinter = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 0.06, 28), new THREE.MeshStandardMaterial({color: 0xe8dcc6, roughness: 0.9}));
    sinter.position.y = 0.0;
    const stain = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.065, 24), new THREE.MeshStandardMaterial({color: 0xd0995c, roughness: 0.9}));
    this.jet.gravity = 2.6;
    this.jet.floor = 0;
    this.steam.drag = 0.4;
    this.steam.wind.set(0.12, 0, 0.05);
    this.steam.opacity = 0.7;
    this.group.add(sinter, stain, this.jet.points, this.steam.points);
  }

  update(dt: number) {
    this.t += dt;
    const c = this.t % 14;
    const strength = c < 8 ? Math.min(1, c * 1.5) * (0.8 + 0.2 * Math.sin(this.t * 13)) : 0.25;
    if (c < dt) this.emit('surge', 1);
    for (let k = this.rate.take(160 * strength, dt); k > 0; k--) {
      this.jet.emit(rand(-0.02, 0.02), 0.04, rand(-0.02, 0.02), rand(-0.08, 0.08), rand(1.4, 2.0) * strength + 0.3, rand(-0.08, 0.08), rand(0.012, 0.03), rand(1.2, 1.8));
    }
    for (let k = this.rate2.take(8 + 14 * strength, dt); k > 0; k--) this.steam.emit(rand(-0.05, 0.05), 0.15 + rand(0, 0.6) * strength, rand(-0.05, 0.05), rand(-0.05, 0.05), rand(0.2, 0.4), rand(-0.05, 0.05), rand(0.1, 0.16), rand(4, 6), 4);
    this.focusLocal.set(0, 0.3, 0);
    this.jet.update(dt, this.s);
    this.steam.update(dt, this.s);
  }
}

/** One waterfall: a path from its lip down the cliff to the water, in world km and metres. */
type Fall = {path: {x: number; z: number; h: number}[]; mesh: THREE.Mesh};

/**
 * Milford Sound: a cruise boat down the fiord, past waterfalls pouring off
 * the walls on both sides.
 *
 * The falls are found on the real terrain: along the fiord, wherever a wall
 * climbs steeply from the water, one drops from a lip a few hundred metres
 * up. They are drawn at true size (not enlarged like the boat): ribbons of
 * white water that follow the cliff down, with mist where they land.
 */
class Milford extends Vignette {
  private boat = M.boat({length: 1.0, beam: 0.3, hull: 0xf4f4f2, deck: 0xdcd6c8, cabin: 0xf9f9f9, stripe: 0x0e5aa7});
  private mist = new Particles(360, 'steam');
  private wake = new Particles(260, 'foam');
  private route: THREE.Vector3[];
  private falls: Fall[] = [];
  /** Holds the falls in world units, whatever the scene's scale. */
  private fixed = new THREE.Group();
  private water: THREE.CanvasTexture;
  private u = 0;
  private dirSign = 1;
  private rate2 = new Rate();
  private rate3 = new Rate();
  private tmp = new THREE.Vector3();

  constructor(info: LifeInfo, world: LifeWorld, route: [number, number][], fallAt: [number, number]) {
    super(info, world, true);
    this.route = route.map(([lat, lon]) => {
      const p = world.toWorld(lat, lon);
      return new THREE.Vector3(p.x, 0, p.z);
    });
    this.boat.scale.setScalar(0.55);
    this.mist.drag = 0.6;
    this.mist.opacity = 0.6;
    this.wake.drag = 1.5;
    // Falling water: bright streaks on a translucent white, scrolled downward.
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(235,244,250,0.55)';
    g.fillRect(0, 0, 64, 256);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(255,255,255,${0.4 + Math.random() * 0.6})`;
      g.fillRect(Math.random() * 64, Math.random() * 256, 1 + Math.random() * 3, 12 + Math.random() * 60);
    }
    this.water = new THREE.CanvasTexture(c);
    this.water.wrapS = this.water.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshBasicMaterial({map: this.water, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false});
    const fallTop = world.toWorld(fallAt[0], fallAt[1]);
    for (const path of this.findFalls(fallTop)) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.frustumCulled = false;
      this.fixed.add(mesh);
      this.falls.push({path, mesh});
    }
    this.group.add(this.boat, this.mist.points, this.wake.points, this.fixed);
  }

  /**
   * Walk the fiord; at each step look out either side for the wall. Where
   * the land climbs from the shore to a lip within a few hundred metres, a
   * fall can pour off it. Keep the steepest, spread along the fiord, and
   * always the known one (Stirling Falls).
   */
  private findFalls(known: {x: number; z: number}) {
    const h = (x: number, z: number) => this.world.height(x, z);
    const found: {path: Fall['path']; steep: number}[] = [];
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (let k = 0; k <= 60; k++) {
      const u = k / 60;
      this.at(u, p);
      this.at(Math.min(1, u + 0.01), q);
      const dir = Math.atan2(q.z - p.z, q.x - p.x);
      for (const side of [1, -1]) {
        const nx = Math.cos(dir + (side * Math.PI) / 2);
        const nz = Math.sin(dir + (side * Math.PI) / 2);
        const lip = 280 + ((k * 7919 + (side > 0 ? 3 : 0)) % 9) * 40; // a spread of heights, steady from load to load
        let shore = -1;
        for (let d = 0.05; d < 2.5; d += 0.025) {
          const hh = h(p.x + nx * d, p.z + nz * d);
          if (shore < 0 && hh > 2) shore = d;
          if (shore >= 0 && hh >= lip) {
            if (d - shore > 0.9) break; // not a wall
            const path: Fall['path'] = [];
            for (let s = 0; s <= 14; s++) {
              const dd = d - (s / 14) * (d - shore + 0.04);
              const x = p.x + nx * dd;
              const z = p.z + nz * dd;
              path.push({x, z, h: Math.max(h(x, z), 0)});
            }
            found.push({path, steep: lip / (d - shore + 0.05)});
            break;
          }
        }
      }
    }
    found.sort((a, b) => b.steep - a.steep);
    const keep: Fall['path'][] = [];
    // Stirling Falls first: march from its lip to the nearest water.
    let best: Fall['path'] | null = null;
    let bestD = Infinity;
    for (const f of found) {
      const d = Math.hypot(f.path[0].x - known.x, f.path[0].z - known.z);
      if (d < bestD) [bestD, best] = [d, f.path];
    }
    if (best && bestD < 1.5) keep.push(best);
    for (const f of found) {
      if (keep.length >= 11) break;
      if (keep.every((o) => Math.hypot(o[0].x - f.path[0].x, o[0].z - f.path[0].z) > 0.9)) keep.push(f.path);
    }
    return keep;
  }

  /** Rebuild a fall's ribbon for the current relief setting: about 130 m wide at the foot, a hair off the rock. */
  private shape(f: Fall) {
    const exag = this.world.exag / 1000;
    const pts = f.path;
    const pos = new Float32Array(pts.length * 2 * 3);
    const uv = new Float32Array(pts.length * 2 * 2);
    const out = {x: pts[pts.length - 1].x - pts[0].x, z: pts[pts.length - 1].z - pts[0].z};
    const len = Math.hypot(out.x, out.z) || 1;
    // Across the fall (along the cliff), and out from it (toward the water).
    const ax = -out.z / len;
    const az = out.x / len;
    const ox = out.x / len;
    const oz = out.z / len;
    // Wider than life, as everything here is: a real one would be a hair at this range.
    const half = 0.065;
    for (let i = 0; i < pts.length; i++) {
      const s = pts[i];
      const w = half * (0.55 + 0.45 * (i / (pts.length - 1)));
      const y = Math.max(s.h * exag, 0) + 0.004;
      pos.set([s.x - ax * w + ox * 0.01, y, s.z - az * w + oz * 0.01, s.x + ax * w + ox * 0.01, y, s.z + az * w + oz * 0.01], i * 6);
      uv.set([0, i / 3, 1, i / 3], i * 4);
    }
    const idx: number[] = [];
    for (let i = 0; i < pts.length - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const g = f.mesh.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.userData.exag = this.world.exag;
  }

  private at(u: number, out: THREE.Vector3) {
    const n = this.route.length - 1;
    const f = clamp(u, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return out.lerpVectors(this.route[i], this.route[i + 1], f - i);
  }

  update(dt: number, t: number) {
    this.u += (dt / 60) * this.dirSign;
    if (this.u > 1 || this.u < 0) {
      this.dirSign *= -1;
      this.u = clamp(this.u, 0, 1);
    }
    const p = this.at(this.u, new THREE.Vector3());
    const q = this.at(this.u + 0.01 * this.dirSign, new THREE.Vector3());
    const heading = Math.atan2(q.z - p.z, q.x - p.x);
    this.local(p.x, p.z, this.tmp);
    this.boat.position.set(this.tmp.x, Math.sin(t * 1.2) * 0.005, this.tmp.z);
    orient(this.boat, heading, 0, Math.sin(t * 0.8) * 0.02);
    for (let k = this.rate3.take(30, dt); k > 0; k--) {
      const bx = this.tmp.x - Math.cos(heading) * 0.28;
      const bz = this.tmp.z - Math.sin(heading) * 0.28;
      this.wake.emit(bx + rand(-0.04, 0.04), 0.003, bz + rand(-0.04, 0.04), -Math.cos(heading) * 0.05 + rand(-0.04, 0.04), 0, -Math.sin(heading) * 0.05 + rand(-0.04, 0.04), rand(0.015, 0.03), rand(1.5, 2.8), 1.5);
    }
    // The falls, in world units: undo the scene's scale and position.
    this.fixed.scale.setScalar(1 / this.s);
    this.fixed.position.set(-this.anchor.x / this.s, -this.baseY / this.s, -this.anchor.z / this.s);
    this.water.offset.y += dt * 1.6;
    const foot = new THREE.Vector3();
    for (const f of this.falls) {
      if (f.mesh.geometry.userData.exag !== this.world.exag) this.shape(f);
      // Mist where each one lands.
      const end = f.path[f.path.length - 1];
      this.local(end.x, end.z, foot);
      for (let k = this.rate2.take(5, dt); k > 0; k--) this.mist.emit(foot.x + rand(-0.03, 0.03), 0.02, foot.z + rand(-0.03, 0.03), rand(-0.04, 0.04), rand(0.04, 0.1), rand(-0.04, 0.04), rand(0.03, 0.07), rand(1.5, 3), 3);
    }
    this.focusLocal.copy(this.tmp);
    this.mist.update(dt, this.s);
    this.wake.update(dt, this.s);
  }
}

// ═══ lakes and rivers ══════════════════════════════════════════════════

/** Trout rising on a lake: silver flashes, rings, and an angler drifting in a boat. */
class Trout extends Vignette {
  private fish = [M.trout(), M.trout()];
  private plans: ({x: number; z: number; dir: number; u: number; dur: number; h: number; len: number} | null)[] = [null, null];
  private waits = [1, 3];
  private spray = new Particles(160, 'spray');
  private rings = new Ripples(10);
  private boat = M.boat({length: 0.55, beam: 0.2, hull: 0x3d5a45, deck: 0x8b7a5e});
  private angler = M.person({shirt: 0x5b6b3a, legs: 0x3a3226, hat: 0x6b5a3a});
  private rod = new THREE.Group();
  private line: THREE.Line;
  private t = 0;
  private last = [-1, -1];

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.fish.forEach((f) => {
      f.root.scale.setScalar(0.32);
      f.root.visible = false;
      this.group.add(f.root);
    });
    this.boat.position.set(-0.4, 0, 0.3);
    this.angler.root.scale.setScalar(0.2);
    this.angler.root.position.set(-0.4, 0.04, 0.3);
    this.angler.parts.legL.rotation.z = this.angler.parts.legR.rotation.z = 1.4;
    const rodMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.006, 0.5, 5), new THREE.MeshStandardMaterial({color: 0x3a2a1a}));
    rodMesh.position.y = 0.25;
    this.rod.add(rodMesh);
    this.rod.position.set(-0.36, 0.17, 0.3);
    this.line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({length: 20}, () => new THREE.Vector3())), new THREE.LineBasicMaterial({color: 0xf3e9a0, transparent: true, opacity: 0.8}));
    this.line.frustumCulled = false;
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.boat, this.angler.root, this.rod, this.line, this.spray.points, this.rings.group);
  }

  private lake(lx: number, lz: number) {
    return this.world.isLake(this.wx(lx), this.wz(lz));
  }

  update(dt: number) {
    this.t += dt;
    this.boat.position.y = Math.sin(this.t * 1.1) * 0.004;
    // Fly casting: back cast, forward cast, the line unrolling onto the water.
    const c = this.t % 7;
    const k = c < 1 ? -ease(c) : c < 1.6 ? -1 + 2.2 * ease((c - 1) / 0.6) : 1.2 - 0.6 * ease(clamp((c - 1.6) / 2, 0, 1));
    this.rod.rotation.set(0, 0, -0.5 - k * 0.6);
    const tip = new THREE.Vector3(0, 0.5, 0).applyEuler(this.rod.rotation).add(this.rod.position);
    const land = new THREE.Vector3(0.45, 0, 0.3);
    const pts = this.line.geometry.attributes.position as THREE.BufferAttribute;
    const unroll = clamp((c - 1.3) / 1.0, 0, 1);
    for (let i = 0; i < 20; i++) {
      const u = i / 19;
      const x = tip.x + (land.x - tip.x) * u * unroll + (1 - unroll) * -0.3 * u;
      const y = tip.y * (1 - u) + Math.sin(Math.PI * u) * 0.1 * (1 - unroll) - u * tip.y * unroll * 0.0;
      pts.setXYZ(i, x, Math.max(y * (1 - u * unroll), 0.002), tip.z + (land.z - tip.z) * u);
    }
    pts.needsUpdate = true;
    if (c - dt < 2.3 && c >= 2.3) this.rings.spawn(land.x, 0.004, land.z, 0.06, 1.5);

    this.fish.forEach((f, i) => {
      let p = this.plans[i];
      if (!p) {
        this.waits[i] -= dt;
        if (this.waits[i] < 0) {
          const a = rand(0, TAU);
          const r = rand(0.2, 1.1);
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r;
          if (this.lake(x, z)) this.plans[i] = p = {x, z, dir: rand(0, TAU), u: 0, dur: 0.7, h: rand(0.12, 0.22), len: rand(0.18, 0.3)};
          this.waits[i] = rand(1.5, 4);
        }
        f.root.visible = false;
        return;
      }
      p.u += dt / p.dur;
      const y = -0.05 + (p.h + 0.05) * 4 * p.u * (1 - p.u);
      const along = p.u * p.len - p.len / 2;
      const x = p.x + Math.cos(p.dir) * along;
      const z = p.z + Math.sin(p.dir) * along;
      f.root.visible = true;
      f.root.position.set(x, y, z);
      orient(f.root, p.dir, Math.atan2((p.h + 0.05) * 4 * (1 - 2 * p.u), p.len) * 0.8, Math.sin(p.u * 6) * 0.5);
      (f.parts.rear as THREE.Object3D).rotation.z = Math.sin(this.t * 30) * 0.35;
      if (this.last[i] < 0 && y >= 0) this.spray.splash(x, 0, z, 10, 0.2, 0.012);
      if (this.last[i] >= 0 && y < 0) {
        this.spray.splash(x, 0, z, 18, 0.3, 0.015);
        this.rings.spawn(x, 0.004, z, 0.12);
        this.emit('plop', 1);
      }
      this.last[i] = y;
      if (p.u >= 1) this.plans[i] = null;
    });
    this.focusLocal.set(0, 0, 0);
    this.spray.update(dt, this.s);
    this.rings.update(dt);
  }
}

/** A jet boat racing a lake, throwing a 360° spin in a sheet of spray. */
class JetBoat extends Vignette {
  private boat = M.boat({length: 0.6, beam: 0.22, hull: 0xd9241c, deck: 0x2a2a2a, stripe: 0xf2f2f2});
  private spray = new Particles(500, 'foam');
  private route: THREE.Vector3[];
  private u = 0;
  private dirSign = 1;
  private spinT = -1;
  private nextSpin = 4;
  private rate = new Rate();
  private tmp = new THREE.Vector3();

  constructor(info: LifeInfo, world: LifeWorld, route: [number, number][]) {
    super(info, world, false);
    this.route = route.map(([lat, lon]) => {
      const p = world.toWorld(lat, lon);
      return new THREE.Vector3(p.x, 0, p.z);
    });
    const people = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), new THREE.MeshStandardMaterial({color: [0xe8c49a, 0xf0d0b0, 0x8a5a3a][i % 3]}));
      head.position.set(-0.15 + (i % 3) * 0.08, 0.12, i < 3 ? 0.05 : -0.05);
      people.add(head);
    }
    this.boat.add(people);
    this.spray.gravity = 1.6;
    this.spray.drag = 0.8;
    this.spray.floor = -0.01;
    this.group.add(this.boat, this.spray.points);
  }

  update(dt: number, t: number) {
    const n = this.route.length - 1;
    this.u += (dt / 26) * this.dirSign * (this.spinT >= 0 ? 0.3 : 1);
    if (this.u > 1 || this.u < 0) {
      this.dirSign *= -1;
      this.u = clamp(this.u, 0, 1);
    }
    const f = this.u * n;
    const i = Math.min(n - 1, Math.floor(f));
    const p = new THREE.Vector3().lerpVectors(this.route[i], this.route[i + 1], f - i);
    const d = this.route[i + 1].clone().sub(this.route[i]).multiplyScalar(this.dirSign);
    let heading = Math.atan2(d.z, d.x) + Math.sin(t * 0.9) * 0.25;
    this.local(p.x, p.z, this.tmp);
    const lx = this.tmp.x + Math.sin(t * 0.9) * 0.15;
    const lz = this.tmp.z;
    this.nextSpin -= dt;
    if (this.nextSpin < 0 && this.spinT < 0) {
      this.spinT = 0;
      this.emit('spin', 1);
    }
    let roll = -Math.cos(t * 0.9) * 0.12;
    if (this.spinT >= 0) {
      this.spinT += dt;
      const k = clamp(this.spinT / 1.1, 0, 1);
      heading += TAU * ease(k);
      roll = 0.3 * Math.sin(Math.PI * k);
      for (let m = 0; m < 14; m++) {
        const a = heading + Math.PI / 2 + rand(-0.4, 0.4);
        this.spray.emit(lx, 0.02, lz, Math.cos(a) * rand(0.4, 0.8), rand(0.3, 0.7), Math.sin(a) * rand(0.4, 0.8), rand(0.015, 0.035), rand(0.6, 1.2));
      }
      if (k >= 1) {
        this.spinT = -1;
        this.nextSpin = rand(5, 9);
      }
    }
    this.boat.position.set(lx, 0.01, lz);
    orient(this.boat, heading, 0.06, roll);
    // Rooster tail and wake.
    for (let k = this.rate.take(60, dt); k > 0; k--) {
      const bx = lx - Math.cos(heading) * 0.3;
      const bz = lz - Math.sin(heading) * 0.3;
      this.spray.emit(bx, 0.03, bz, -Math.cos(heading) * rand(0.2, 0.4) + rand(-0.05, 0.05), rand(0.15, 0.35), -Math.sin(heading) * rand(0.2, 0.4) + rand(-0.05, 0.05), rand(0.012, 0.025), rand(0.8, 1.6));
    }
    this.focusLocal.set(lx, 0, lz);
    this.spray.update(dt, this.s);
  }
}

// ═══ land and air ══════════════════════════════════════════════════════

/** Bungy from a gorge bridge: the dive, the stretch, the bounces, the winch. */
class Bungy extends Vignette {
  private br = M.bridge(1.1, 1.05);
  private jumper = M.person({shirt: 0xf2a516, legs: 0x1d2a3a});
  private cord: THREE.Line;
  private t = 0;
  private y = 0;
  private v = 0;
  private bounced = 0;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.jumper.root.scale.setScalar(0.14);
    this.cord = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({color: 0x222222}));
    this.cord.frustumCulled = false;
    this.group.add(this.br.root, this.jumper.root, this.cord);
  }

  update(dt: number) {
    this.t += dt;
    const deck = 1.05 - 0.22;
    const L0 = 0.42;
    const c = this.t;
    const root = this.jumper.root;
    if (c < 2.5) {
      // Shuffle to the edge, arms out.
      this.y = deck;
      this.v = 0;
      root.position.set(0, deck, 0.06);
      root.rotation.set(0, -Math.PI / 2, 0);
      this.jumper.parts.armL.rotation.x = -1.4 * Math.min(1, c);
      this.jumper.parts.armR.rotation.x = 1.4 * Math.min(1, c);
    } else if (c < 11) {
      if (c - dt < 2.5) {
        this.v = 0.6;
        this.emit('whoosh', 1);
        this.bounced = 0;
      }
      // Spring-damper on the cord once it is taut.
      const stretch = deck - L0 - this.y;
      let a = -3.2;
      if (stretch > 0) a += 22 * stretch - 1.6 * this.v;
      this.v += a * dt;
      this.y += this.v * dt;
      if (stretch > 0 && this.v > 0 && this.bounced === 0) {
        this.bounced = 1;
        this.emit('twang', 1);
        this.emit('cheer', 0.8);
      }
      const k = clamp((c - 2.5) / 0.5, 0, 1);
      root.position.set(0, this.y, 0.06 + k * 0.08);
      root.rotation.set(0, -Math.PI / 2, 0);
      root.rotateZ(-Math.PI * ease(k));
    } else if (c < 15) {
      // Winched back up, still upside down.
      const k = (c - 11) / 4;
      this.y = THREE.MathUtils.lerp(this.y, deck - 0.05, k * 0.05 + 0.02);
      root.position.y = this.y;
    } else {
      this.t = 0;
    }
    const pts = this.cord.geometry.attributes.position as THREE.BufferAttribute;
    pts.setXYZ(0, 0, deck, 0.06);
    const feet = c >= 2.5 && c < 15 ? this.y + 0.0 : deck;
    pts.setXYZ(1, 0, c >= 2.5 && c < 15 ? feet : deck, root.position.z);
    pts.needsUpdate = true;
    this.cord.visible = c >= 2.5 && c < 15;
    this.focusLocal.set(0, 0.6, 0);
  }
}

/** Skiers carving down a volcano's slopes, spraying snow at each turn. */
class Skiers extends Vignette {
  private skiers: {j: M.Jointed; u: number; speed: number; off: number}[] = [];
  private snow = new Particles(400, 'snow');
  private down: {x: number; z: number};
  private lenKm = 3.2;
  private tmp = new THREE.Vector3();
  private lastTurn: number[] = [];

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    // Downhill from the anchor: sample the slope.
    const e = 0.6;
    const {x, z} = this.anchor;
    const gx = world.height(x + e, z) - world.height(x - e, z);
    const gz = world.height(x, z + e) - world.height(x, z - e);
    const g = Math.hypot(gx, gz) || 1;
    this.down = {x: -gx / g, z: -gz / g};
    const cols = [0xd8282a, 0x1f6fd1, 0xf2c418];
    cols.forEach((col, i) => {
      const j = M.person({shirt: col, legs: 0x222222, hat: 0xffffff});
      j.root.scale.setScalar(0.32);
      const skis = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.02, 0.05), new THREE.MeshStandardMaterial({color: 0x111111}));
      skis.position.set(0.05, 0.01, 0);
      const skis2 = skis.clone();
      skis.position.z = 0.06;
      skis2.position.z = -0.06;
      j.root.add(skis, skis2);
      this.group.add(j.root);
      this.skiers.push({j, u: i / 3, speed: rand(0.045, 0.06), off: rand(0, TAU)});
      this.lastTurn.push(0);
    });
    this.snow.gravity = 1.2;
    this.snow.drag = 1.5;
    this.group.add(this.snow.points);
  }

  update(dt: number) {
    const {x: dx, z: dz} = this.down;
    this.skiers.forEach((sk, i) => {
      sk.u += sk.speed * dt;
      if (sk.u > 1) sk.u -= 1;
      // Real kilometres down the fall line, with S-turns across it.
      const along = (sk.u - 0.5) * this.lenKm;
      const turn = Math.sin(sk.u * 18 + sk.off);
      const across = turn * 0.22;
      const wx = this.anchor.x + dx * along - dz * across;
      const wz = this.anchor.z + dz * along + dx * across;
      this.local(wx, wz, this.tmp);
      const y = this.groundY(this.tmp.x, this.tmp.z);
      sk.j.root.position.set(this.tmp.x, y, this.tmp.z);
      const slopeHeading = Math.atan2(dz, dx);
      const swing = Math.cos(sk.u * 18 + sk.off) * 0.9;
      orient(sk.j.root, slopeHeading + swing, 0, -swing * 0.45);
      sk.j.root.visible = sk.u > 0.03 && sk.u < 0.97;
      const sign = Math.sign(Math.cos(sk.u * 18 + sk.off));
      if (sign !== this.lastTurn[i]) {
        this.lastTurn[i] = sign;
        for (let m = 0; m < 24; m++) this.snow.emit(this.tmp.x, y + 0.02, this.tmp.z, rand(-0.25, 0.25), rand(0.1, 0.35), rand(-0.25, 0.25), rand(0.012, 0.025), rand(0.6, 1.2));
        if (i === 0) this.emit('carve', 1);
      }
      if (Math.random() < 0.5) this.snow.emit(this.tmp.x, y + 0.01, this.tmp.z, rand(-0.05, 0.05), rand(0.02, 0.08), rand(-0.05, 0.05), 0.012, 0.6);
      if (i === 0) this.focusLocal.set(this.tmp.x, y, this.tmp.z);
    });
    this.snow.update(dt, this.s);
  }
}

/** Paragliders thermalling above the town, canopies banked into the turn. */
class Paragliders extends Vignette {
  private gliders = [M.paraglider(0xe8412c, 0xf6c445), M.paraglider(0x1d6fd8, 0xf2f2f2)];

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.gliders.forEach((g) => {
      g.root.scale.setScalar(0.5);
      this.group.add(g.root);
    });
  }

  update(_dt: number, t: number) {
    this.gliders.forEach((g, i) => {
      const w = 0.22 + i * 0.05;
      const a = t * w + i * 2.5;
      const r = 0.5 + i * 0.25;
      const x = Math.cos(a) * r + i * 0.3;
      const z = Math.sin(a) * r;
      const y = Math.max(this.groundY(x, z), 0) + 0.9 + 0.25 * Math.sin(t * 0.07 + i * 2);
      g.root.position.set(x, y, z);
      orient(g.root, a + Math.PI / 2, 0, -0.32);
      if (i === 0) this.focusLocal.set(x, y, z);
    });
  }
}

/** A helicopter shuttling up a glacier to land on the névé, and back. */
class Heli extends Vignette {
  private h = M.helicopter();
  private route: THREE.Vector3[];
  private t = 0;
  private tmp = new THREE.Vector3();
  private snow = new Particles(160, 'snow');

  constructor(info: LifeInfo, world: LifeWorld, route: [number, number][]) {
    super(info, world, false);
    this.route = route.map(([lat, lon]) => {
      const p = world.toWorld(lat, lon);
      return new THREE.Vector3(p.x, 0, p.z);
    });
    this.h.root.scale.setScalar(0.45);
    this.snow.drag = 2;
    this.group.add(this.h.root, this.snow.points);
  }

  private at(u: number, out: THREE.Vector3) {
    const n = this.route.length - 1;
    const f = clamp(u, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return out.lerpVectors(this.route[i], this.route[i + 1], f - i);
  }

  update(dt: number) {
    this.t = (this.t + dt) % 40;
    const c = this.t;
    // 0-2 lift, 2-14 fly up, 14-16 land, 16-21 sit on the snow, 21-23 lift, 23-35 fly down, 35-37 land, 37-40 sit.
    let u: number;
    let alt: number;
    let dir = 1;
    if (c < 2) [u, alt] = [0, ease(c / 2)];
    else if (c < 14) [u, alt] = [ease((c - 2) / 12), 1];
    else if (c < 16) [u, alt] = [1, 1 - ease((c - 14) / 2)];
    else if (c < 21) [u, alt] = [1, 0];
    else if (c < 23) [u, alt, dir] = [1, ease((c - 21) / 2), -1];
    else if (c < 35) [u, alt, dir] = [1 - ease((c - 23) / 12), 1, -1];
    else if (c < 37) [u, alt, dir] = [0, 1 - ease((c - 35) / 2), -1];
    else [u, alt] = [0, 0];
    const p = this.at(u, new THREE.Vector3());
    const q = this.at(u + 0.02 * dir, new THREE.Vector3());
    const heading = Math.atan2(q.z - p.z, q.x - p.x);
    this.local(p.x, p.z, this.tmp);
    // Clear the ridges along the way.
    let ground = this.groundY(this.tmp.x, this.tmp.z);
    for (let k = 1; k <= 3; k++) ground = Math.max(ground, this.groundY(this.tmp.x + Math.cos(heading) * k * 0.15, this.tmp.z + Math.sin(heading) * k * 0.15));
    const y = this.groundY(this.tmp.x, this.tmp.z) * (1 - alt) + (ground + 0.45) * alt;
    this.h.root.position.set(this.tmp.x, y, this.tmp.z);
    const cruising = alt > 0.99 && c > 2 && c < 35 && !(c >= 14 && c < 23);
    orient(this.h.root, heading, cruising ? -0.12 : 0, 0);
    (this.h.parts.rotor as THREE.Object3D).rotation.y += dt * 40;
    (this.h.parts.tailRotor as THREE.Object3D).rotation.z += dt * 60;
    if (alt > 0 && alt < 0.6) {
      for (let m = 0; m < 4; m++) {
        const a = rand(0, TAU);
        this.snow.emit(this.tmp.x + Math.cos(a) * 0.1, this.groundY(this.tmp.x, this.tmp.z) + 0.02, this.tmp.z + Math.sin(a) * 0.1, Math.cos(a) * 0.4, rand(0.02, 0.1), Math.sin(a) * 0.4, rand(0.015, 0.03), 1);
      }
    }
    this.focusLocal.set(this.tmp.x, y, this.tmp.z);
    this.snow.update(dt, this.s);
  }
}

/** Yellow-eyed penguins coming ashore through the surf and waddling up the beach. */
class Penguins extends Vignette {
  private birds: {j: M.Jointed; u: number; speed: number; lane: number; preen: number}[] = [];
  private spray = new Particles(80, 'spray');
  private land: {x: number; z: number};

  constructor(info: LifeInfo, world: LifeWorld, count = 4) {
    super(info, world, true);
    this.land = this.towardLand();
    for (let i = 0; i < count; i++) {
      const j = M.penguin();
      j.root.scale.setScalar(0.32);
      this.group.add(j.root);
      this.birds.push({j, u: i / count, speed: rand(0.045, 0.06), lane: rand(-0.25, 0.25), preen: rand(0, TAU)});
    }
    this.spray.gravity = 2.4;
    this.spray.floor = -0.02;
    this.group.add(this.spray.points);
  }

  update(dt: number, t: number) {
    const {x: lx, z: lz} = this.land;
    const heading = Math.atan2(lz, lx);
    for (const b of this.birds) {
      b.u += b.speed * dt;
      if (b.u > 1) {
        b.u = 0;
        b.lane = rand(-0.3, 0.3);
      }
      // From 0.9 units out at sea to 0.7 units inland, across the shoreline.
      const d = -0.9 + b.u * 1.6;
      const x = lx * d - lz * b.lane;
      const z = lz * d + lx * b.lane;
      const ground = this.groundY(x, z);
      const inSea = this.isSea(x, z);
      const root = b.j.root;
      root.visible = b.u > 0.02 && b.u < 0.97;
      if (inSea) {
        // Porpoising in: only the back and head above water.
        root.position.set(x, -0.22 + Math.max(0, Math.sin(t * 5 + b.lane * 20)) * 0.12, z);
        orient(root, heading, -1.3);
        if (Math.random() < dt * 3) this.spray.splash(x, 0, z, 3, 0.15, 0.01, 0.6);
      } else {
        const waddle = Math.sin(t * 9 + b.lane * 30);
        root.position.set(x, Math.max(ground, 0) + Math.abs(waddle) * 0.01, z);
        orient(root, heading + Math.sin(t * 0.7 + b.preen) * 0.2, 0, waddle * 0.13);
        const flip = 0.25 + Math.abs(waddle) * 0.3;
        (b.j.parts.flipperL as THREE.Object3D).rotation.x = -flip;
        (b.j.parts.flipperR as THREE.Object3D).rotation.x = flip;
      }
    }
    this.focusLocal.set(0, 0, 0);
    this.spray.update(dt, this.s);
  }
}

/**
 * Royal albatross: long, banking glides over the swell, rarely a wingbeat.
 * Below them, yellow-eyed penguins coming ashore (the Penguins scene): the
 * Otago Peninsula is the hoiho's best-known home as well as the albatross's.
 */
class Albatross extends Penguins {
  private flyers = [M.albatross(), M.albatross()];
  private last: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3()];

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, 3);
    for (const b of this.flyers) {
      b.root.scale.setScalar(0.6);
      this.group.add(b.root);
    }
  }

  update(dt: number, t: number) {
    super.update(dt, t);
    this.flyers.forEach((b, i) => {
      const w = 0.32 + i * 0.05;
      const p = t * w + i * 2.1;
      const x = Math.cos(p) * (1.3 - i * 0.3);
      const z = Math.sin(2 * p) * 0.55 + i * 0.2;
      const y = 0.18 + 0.32 * (0.5 + 0.5 * Math.sin(2 * p + 1));
      const pos = new THREE.Vector3(x, y, z);
      const vel = pos.clone().sub(this.last[i]);
      this.last[i].copy(pos);
      const heading = Math.atan2(vel.z, vel.x);
      // Bank with the turn: the cross product of successive velocities.
      const prev = b.root.userData.vel as THREE.Vector3 | undefined;
      const turn = prev ? (prev.x * vel.z - prev.z * vel.x) / Math.max(dt * dt, 1e-6) : 0;
      b.root.userData.vel = vel;
      const roll = clamp(turn * 0.8, -1.0, 1.0);
      b.root.position.copy(pos);
      orient(b.root, heading, Math.atan2(vel.y, Math.hypot(vel.x, vel.z)) * 0.7, (b.root.userData.roll = THREE.MathUtils.lerp(b.root.userData.roll ?? 0, -roll, 0.08)));
      const flap = Math.max(0, Math.sin(t * 0.25 + i)) > 0.97 ? Math.sin(t * 6) * 0.4 : Math.sin(t * 1.3 + i) * 0.04;
      (b.parts.wingL as THREE.Object3D).rotation.x = flap;
      (b.parts.wingR as THREE.Object3D).rotation.x = -flap;
      if (i === 0) this.focusLocal.copy(pos);
    });
  }
}

/** Brown kiwi foraging, a few together: trotting, stopping, probing the leaf litter. */
class Kiwi extends Vignette {
  private birds: {k: M.Jointed; x: number; z: number; heading: number; probe: number; phase: number; speed: number}[] = [];
  private t = 0;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    // Three adults and a smaller chick, spread over the clearing.
    for (const [x, z, size] of [[0, 0, 0.45], [0.45, 0.3, 0.42], [-0.4, 0.35, 0.44], [0.15, -0.45, 0.3]] as const) {
      const k = M.kiwi();
      k.root.scale.setScalar(size);
      this.group.add(k.root);
      this.birds.push({k, x, z, heading: rand(0, TAU), probe: rand(0, 2), phase: rand(0, TAU), speed: rand(0.13, 0.18)});
    }
  }

  update(dt: number) {
    this.t += dt;
    let fx = 0;
    let fz = 0;
    for (const b of this.birds) {
      const head = b.k.parts.head as THREE.Object3D;
      const torso = b.k.parts.torso as THREE.Object3D;
      if (b.probe > 0) {
        b.probe -= dt;
        head.rotation.z = -0.9 - Math.max(0, Math.sin(this.t * 7 + b.phase)) * 0.4;
        torso.rotation.z = -0.12;
      } else {
        b.heading += Math.sin(this.t * 0.6 + b.phase) * dt * 0.8;
        if (Math.hypot(b.x, b.z) > 0.8) b.heading = Math.atan2(-b.z, -b.x) + rand(-0.3, 0.3);
        b.x += Math.cos(b.heading) * b.speed * dt;
        b.z += Math.sin(b.heading) * b.speed * dt;
        const step = this.t * 11 + b.phase;
        (b.k.parts.legL as THREE.Object3D).rotation.z = Math.sin(step) * 0.5;
        (b.k.parts.legR as THREE.Object3D).rotation.z = -Math.sin(step) * 0.5;
        head.rotation.z = -0.2 + Math.sin(step * 2) * 0.05;
        torso.rotation.z = 0;
        torso.position.y = Math.abs(Math.sin(step)) * 0.02;
        if (Math.random() < dt * 0.35) b.probe = rand(1.5, 3);
      }
      const y = this.groundY(b.x, b.z);
      b.k.root.position.set(b.x, y, b.z);
      orient(b.k.root, b.heading, 0);
      fx += b.x;
      fz += b.z;
    }
    fx /= this.birds.length;
    fz /= this.birds.length;
    this.focusLocal.set(fx, this.groundY(fx, fz), fz);
  }
}

/**
 * Bag End: a hobbit hole in its bank, with two neighbours' holes dug into
 * the same hillside. The round door opens, a hobbit steps out, crosses to
 * stand beside it and waves, then goes back in.
 *
 * The scene turns to face the camera, and leans up toward it when the map is
 * seen from above (like a pop-up book), so the door and the hobbit read from
 * any angle and it never looks like a ball on a stick from overhead.
 */
class Hobbiton extends Vignette {
  private hole = M.hobbitHole();
  private hobbit = M.prepWalk(M.hobbit());
  private smoke = new Particles(140, 'steam');
  private rate = new Rate();
  private t = rand(4, 10);
  private yaw = NaN;
  private tilt = 0;
  private readonly chimney = new THREE.Vector3();
  private readonly slope = new THREE.Vector3(0, 1, 0);
  private readonly lean = new THREE.Quaternion();
  private readonly turn = new THREE.Euler(0, 0, 0, 'YZX');
  private static readonly SCALE = 0.75;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.hole.root.scale.setScalar(Hobbiton.SCALE);
    this.hobbit.root.scale.setScalar(0.3);
    this.hole.root.add(this.hobbit.root);
    // The neighbours, either side and turned a little outward, so it reads
    // as a hillside of hobbit holes rather than a single one.
    for (const [z, door] of [[1.5, 0xe0ad4a], [-1.5, 0xcf9455]] as const) {
      const n = M.hobbitHole({garden: false, door});
      n.root.scale.setScalar(0.6);
      n.root.position.set(-0.2, 0, z);
      n.root.rotation.y = -Math.sign(z) * 0.45;
      this.hole.root.add(n.root);
    }
    this.smoke.color = 0xd9d6d0;
    this.smoke.drag = 0.4;
    this.smoke.wind.set(0.06, 0, 0.03);
    this.smoke.opacity = 0.55;
    this.group.add(this.hole.root, this.smoke.points);
  }

  update(dt: number) {
    this.t += dt;
    const root = this.hole.root;

    // Turn the door toward the camera; lean up toward it when looking down.
    const v = this.world.view();
    const want = v.azimuth - Math.PI / 2;
    if (Number.isNaN(this.yaw)) this.yaw = want;
    const d = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    const k = Math.min(1, dt * 4);
    this.yaw += d * k;
    this.tilt += (clamp((1.0 - v.polar) * 0.85, 0, 0.8) - this.tilt) * k;
    // And sit on the slope of the land under it, so the lawn neither sinks
    // into a hillside nor floats off it.
    const r = 1.2 * Hobbiton.SCALE * this.s;
    const ex = this.world.exag / 1000;
    const {x: ax, z: az} = this.anchor;
    const land = (x: number, z: number) => Math.max(this.world.height(x, z), 0) * ex;
    const gx = (land(ax + r, az) - land(ax - r, az)) / (2 * r);
    const gz = (land(ax, az + r) - land(ax, az - r)) / (2 * r);
    this.slope.lerp(new THREE.Vector3(-gx, 1, -gz).normalize(), k).normalize();
    this.lean.setFromUnitVectors(UP, this.slope);
    // Then lift it clear of any rise under the lawn; the lawn's rolled rim
    // covers the gap where the land falls away.
    const h0 = land(ax, az);
    let rise = 0;
    for (const f of [0.5, 1]) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        const dx = Math.cos(a) * r * f;
        const dz = Math.sin(a) * r * f;
        rise = Math.max(rise, land(ax + dx, az + dz) - (h0 + gx * dx + gz * dz));
      }
    }
    root.position.y += (rise / this.s - root.position.y) * k;
    this.turn.set(0, this.yaw, this.tilt);
    root.quaternion.setFromEuler(this.turn).premultiply(this.lean);

    // A 26 s day: the door opens (0-1); out (0.7-3.6), and the door shut
    // behind him (2.6-3.6); beside it, waving now and then (3.6-21); the door
    // opens again (20.2-21.2); back in (21-23.6); the door shuts (23.4-24.4).
    // Shut most of the time, so the round door is what you see.
    const c = this.t % 26;
    const door = this.hole.parts.door;
    const swing = (a: number, b: number) => ease(clamp((c - a) / (b - a), 0, 1));
    door.rotation.y = -1.35 * (c < 13 ? swing(0, 1) - swing(2.6, 3.6) : swing(20.2, 21.2) - swing(23.4, 24.4));
    const h = this.hobbit;
    const p = h.parts;
    const F = M.HOLE_FACE;
    const inside = new THREE.Vector3(F - 0.02, 0, 0);
    const step = new THREE.Vector3(F + 0.2, 0, 0);
    const spot = new THREE.Vector3(F + 0.17, 0, 0.36);
    const at = h.root.position;
    let heading = 0;
    p.armL.rotation.x = 0;
    p.head.rotation.y = 0;
    if (c < 3.6) {
      const u = clamp((c - 0.7) / 2.9, 0, 1);
      if (u < 0.6) at.lerpVectors(inside, step, ease(u / 0.6));
      else {
        at.lerpVectors(step, spot, ease((u - 0.6) / 0.4));
        heading = u < 0.98 ? Math.PI / 2 : 0;
      }
      M.walk(p, c * 8, u > 0 && u < 1 ? 0.5 : 0);
    } else if (c < 21) {
      at.copy(spot);
      M.walk(p, 0, 0);
      // Wave for three seconds in every six; look about in between.
      const w = (c - 3.6) % 6;
      if (w < 3) p.armL.rotation.x = -2.55 - Math.sin(c * 9) * 0.38;
      else p.head.rotation.y = Math.sin(c * 0.9) * 0.4;
    } else {
      const u = clamp((c - 21) / 2.6, 0, 1);
      if (u < 0.4) {
        at.lerpVectors(spot, step, ease(u / 0.4));
        heading = -Math.PI / 2;
      } else {
        at.lerpVectors(step, inside, ease((u - 0.4) / 0.6));
        heading = Math.PI;
      }
      M.walk(p, c * 8, u < 1 ? 0.5 : 0);
    }
    orient(h.root, heading, 0);
    h.root.visible = c > 0.6 && c < 23.5;

    // Smoke from the chimney, wherever the turn and lean have put it.
    const ch = this.chimney.copy(this.hole.parts.chimneyTop.position).applyQuaternion(root.quaternion).multiplyScalar(Hobbiton.SCALE);
    for (let n = this.rate.take(5, dt); n > 0; n--) this.smoke.emit(ch.x, ch.y, ch.z, rand(-0.01, 0.01), rand(0.06, 0.1), rand(-0.01, 0.01), rand(0.04, 0.06), rand(4, 6), 4);
    this.focusLocal.set(0, 0.25, 0);
    this.smoke.update(dt, this.s);
  }
}

/**
 * Tāne Mahuta: the great kauri standing clear of the Waipoua canopy, people
 * on the boardwalk at its foot craning up at it, and a kererū circling the
 * crown that now and then makes its display flight: a steep climb, a stall
 * at the top and a long swooping dive.
 */
class TaneMahuta extends Vignette {
  private tree = M.kauri();
  /** Things that stand on the ground away from the trunk, re-seated each frame. */
  private grounded: {o: THREE.Object3D; x: number; z: number; lift: number}[] = [];
  private lookers = [0x3d6b8f, 0xb5523a].map((shirt) => M.person({shirt, legs: 0x3a3f46, hair: 0x3b2a1e}));
  private walker = M.prepWalk(M.person({shirt: 0xd9a63a, legs: 0x4a4f58, hat: 0x2f5d3a}));
  private bird = M.kereru();
  private t = rand(0, 20);
  private lastC = 0;

  /** The boardwalk runs in from the south (+z) to a platform before the trunk. */
  private static readonly DECK = 0.018;
  private static readonly PLATFORM = 0.34;
  private static readonly END = 1.1;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.group.add(this.tree.root);
    const {DECK, PLATFORM, END} = TaneMahuta;
    const planks = new THREE.MeshStandardMaterial({color: 0x9a7b55, roughness: 0.9});
    const seat = (o: THREE.Object3D, x: number, z: number, lift = 0) => {
      this.grounded.push({o, x, z, lift});
      this.group.add(o);
    };
    // Boardwalk, in short sections so it follows the ground.
    for (let z = PLATFORM + 0.08; z < END; z += 0.16) {
      seat(new THREE.Mesh(new THREE.BoxGeometry(0.1, DECK, 0.165), planks), 0, z + 0.08, DECK / 2);
    }
    seat(new THREE.Mesh(new THREE.BoxGeometry(0.34, DECK, 0.16), planks), 0, PLATFORM, DECK / 2);
    // The forest around it, kept off the boardwalk.
    const clear = (x: number, z: number) => Math.hypot(x, z) < 0.3 || (Math.abs(x) < 0.2 && z > 0.15);
    for (let i = 0; i < 16; i++) {
      const a = rand(0, TAU);
      const r = rand(0.5, 1.15);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (clear(x, z)) continue;
      const tree = M.forestTree(rand(0.3, 0.5));
      tree.rotation.y = rand(0, TAU);
      seat(tree, x, z);
    }
    for (let i = 0; i < 14; i++) {
      const a = rand(0, TAU);
      const r = rand(0.28, 0.95);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (clear(x, z)) continue;
      const fern = M.treeFern();
      fern.rotation.y = rand(0, TAU);
      seat(fern, x, z);
    }
    for (const p of [...this.lookers, this.walker]) {
      p.root.scale.setScalar(0.11);
      this.group.add(p.root);
    }
    this.bird.root.scale.setScalar(0.5);
    this.group.add(this.bird.root);
  }

  update(dt: number) {
    this.t += dt;
    const t = this.t;
    const {DECK, PLATFORM, END} = TaneMahuta;
    for (const g of this.grounded) g.o.position.set(g.x, this.groundY(g.x, g.z) + g.lift, g.z);
    const crown = this.tree.parts.crown;
    crown.rotation.z = Math.sin(t * 0.4) * 0.012;
    crown.rotation.x = Math.sin(t * 0.31 + 1) * 0.01;

    // Two people on the platform, looking up; one points at the crown.
    const facing = -Math.PI / 2; // toward the trunk (-z)
    this.lookers.forEach((p, i) => {
      const x = i ? 0.08 : -0.08;
      const z = PLATFORM - 0.02;
      p.root.position.set(x, this.groundY(x, z) + DECK, z);
      orient(p.root, facing + (i ? -0.15 : 0.15), 0);
      (p.parts.head as THREE.Object3D).rotation.z = 0.45 + Math.sin(t * 0.3 + i * 2) * 0.12;
      (p.parts.armR as THREE.Object3D).rotation.z = i === 0 ? 2.2 + Math.sin(t * 0.5) * 0.15 : 0;
    });

    // A third walks in along the boardwalk, stops to look, and walks out.
    const c = t % 22;
    const w = this.walker;
    const near = PLATFORM + 0.1;
    let z: number;
    if (c < 6) {
      z = END - (END - near) * ease(c / 6);
      orient(w.root, facing, 0);
      M.walk(w.parts, c * 7, 0.5);
      (w.parts.head as THREE.Object3D).rotation.z = 0.1;
    } else if (c < 13) {
      z = near;
      orient(w.root, facing, 0);
      M.walk(w.parts, 0, 0);
      (w.parts.head as THREE.Object3D).rotation.z = 0.55 * ease(clamp((c - 6) / 1.5, 0, 1));
    } else {
      const u = clamp((c - 13) / 6, 0, 1);
      z = near + (END - near) * ease(u);
      orient(w.root, Math.PI / 2, 0);
      M.walk(w.parts, c * 7, u < 1 ? 0.5 : 0);
      (w.parts.head as THREE.Object3D).rotation.z = 0.1;
    }
    w.root.visible = c < 19.5;
    w.root.position.set(0.03, this.groundY(0.03, z) + DECK, z);

    // The kererū: lazy circles round the crown, and every so often the
    // display flight, steep up, a stall, and a swoop back down.
    const k = t % 15;
    if (this.lastC < 8 && k >= 8) this.emit('flap', 1);
    this.lastC = k;
    const height = (q: number) =>
      q < 8 ? 1.05 : q < 9.6 ? 1.05 + 0.65 * ease((q - 8) / 1.6) : q < 10.2 ? 1.7 : q < 11.6 ? 1.7 - 0.65 * ease((q - 10.2) / 1.4) : 1.05;
    const R = 0.85;
    const speed = 0.35;
    const a = t * speed;
    const y = height(k) + Math.sin(t * 0.7) * 0.03;
    const climb = (height(k + 0.05) - height(k)) / (speed * R * 0.05);
    const b = this.bird;
    b.root.position.set(Math.cos(a) * R, y, Math.sin(a) * R);
    orient(b.root, a + Math.PI / 2, Math.atan(climb) * 0.9, -0.25);
    const flap = k >= 8 && k < 9.6 ? Math.sin(t * 16) * 0.6 : k >= 9.6 && k < 10.2 ? 0.25 : k >= 10.2 && k < 11.6 ? -0.15 : Math.sin(t * 0.5) > 0.4 ? Math.sin(t * 9) * 0.45 : 0.08;
    (b.parts.wingL as THREE.Object3D).rotation.x = flap;
    (b.parts.wingR as THREE.Object3D).rotation.x = -flap;

    this.focusLocal.set(0, 0.8, 0);
  }
}

/** The Great Eagles, circling high over the mountains. */
class Eagles extends Vignette {
  private birds = [M.eagle(), M.eagle(), M.eagle()];
  private next = 3;

  constructor(info: LifeInfo, world: LifeWorld) {
    super(info, world, false);
    this.birds.forEach((b) => {
      b.root.scale.setScalar(0.75);
      this.group.add(b.root);
    });
  }

  update(dt: number, t: number) {
    this.next -= dt;
    if (this.next < 0) {
      this.next = rand(6, 12);
      this.emit('screech', 1);
    }
    this.birds.forEach((b, i) => {
      const w = 0.16 + i * 0.03;
      const a = t * w + i * 2.1;
      const r = 0.9 + i * 0.35;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = 1.4 + i * 0.25 + Math.sin(t * 0.3 + i) * 0.1;
      b.root.position.set(x, y, z);
      orient(b.root, a + Math.PI / 2, 0, -0.4);
      const flap = Math.sin(t * 0.4 + i * 3) > 0.9 ? Math.sin(t * 5) * 0.45 : 0.08;
      (b.parts.wingL as THREE.Object3D).rotation.x = flap;
      (b.parts.wingR as THREE.Object3D).rotation.x = -flap;
      if (i === 0) this.focusLocal.set(x, y, z);
    });
  }
}

// ═══ the places ════════════════════════════════════════════════════════

const S = 'sea' as const;

export const LIFE: LifeInfo[] = [
  {id: 'kaikoura', theme: 'nz', name: 'Kaikōura', what: 'Sperm whales', blurb: 'A deep-sea canyon comes within a few kilometres of shore, and sperm whales feed in it all year: watch for the angled blow and the fluke as they dive.', lat: -42.5, lon: 173.78, beds: [S, 'sperm-whale'], size: 1.5, priority: 1},
  {id: 'cook-strait', theme: 'nz', name: 'Cook Strait', what: 'Humpback whales', blurb: 'Humpbacks pass through the strait on their winter migration north, and in spring on their way back south. Some of them breach.', lat: -41.42, lon: 174.42, beds: [S, 'humpback'], size: 1.6, priority: 2},
  {id: 'bay-of-islands', theme: 'nz', name: 'Bay of Islands', what: 'Bottlenose dolphins', blurb: 'Bottlenose and common dolphins are seen on most trips among the bay’s 144 islands.', lat: -35.17, lon: 174.21, beds: [S, 'dolphins'], size: 0.9, priority: 3},
  {id: 'akaroa', theme: 'nz', name: 'Akaroa Harbour', what: 'Hector’s dolphins', blurb: 'The world’s smallest and rarest marine dolphin, found only in New Zealand. Look for the rounded dorsal fin.', lat: -43.89, lon: 172.98, beds: [S, 'hectors'], size: 0.8, priority: 4},
  {id: 'tane-mahuta', theme: 'nz', name: 'Tāne Mahuta', what: 'Lord of the Forest', blurb: 'The largest living kauri: 51 metres tall, nearly 14 metres around and about 1,500 years old, in Waipoua Forest. A boardwalk keeps visitors off its shallow, fragile roots.', lat: -35.6011, lon: 173.5272, beds: ['forest'], size: 1.0, priority: 2, maxDistance: 1600, grow: 0.5},
  {id: 'marlin', theme: 'nz', name: 'Bay of Islands', what: 'Big-game fishing', blurb: 'Zane Grey made these waters famous in the 1920s: striped marlin, broadbill and kingfish off Cape Brett.', lat: -34.98, lon: 174.42, beds: [S], size: 1.0, priority: 7},
  {id: 'poor-knights', theme: 'nz', name: 'Poor Knights Islands', what: 'Scuba diving', blurb: 'The sheer, worn-down remains of one ancient volcano, off the Tutukaka Coast. Jacques Cousteau rated it one of the world’s top ten dive sites: arches, sea caves and subtropical fish in a marine reserve.', lat: -35.486, lon: 174.725, beds: ['underwater', S], size: 0.9, priority: 6},
  {id: 'taupo', theme: 'nz', name: 'Lake Taupō', what: 'Trout fishing', blurb: 'A crater lake from one of the largest eruptions of the last 5,000 years, now famous for trophy rainbow and brown trout.', lat: -38.8, lon: 175.9, beds: ['lake'], size: 0.9, priority: 8},
  {id: 'whakaari', theme: 'nz', name: 'Whakaari / White Island', what: 'Active volcano', blurb: 'New Zealand’s most active volcano, steaming 48 km off the Bay of Plenty coast.', lat: -37.52, lon: 177.183, beds: ['volcano', S], size: 1.4, priority: 2},
  {id: 'pohutu', theme: 'nz', name: 'Rotorua', what: 'Pōhutu Geyser', blurb: 'The southern hemisphere’s largest active geyser erupts up to 30 m high, once or twice an hour, at Te Puia.', lat: -38.163, lon: 176.252, beds: ['geyser'], size: 1.5, priority: 3, grow: 0.55},
  {id: 'raglan', theme: 'nz', name: 'Raglan', what: 'Surfing', blurb: 'Manu Bay’s long left-hand point break, made famous by the 1966 film The Endless Summer.', lat: -37.8, lon: 174.82, beds: ['surf-break'], size: 0.9, priority: 6, maxDistance: 900},
  {id: 'hobbiton', theme: 'nz', name: 'Hobbiton', what: 'The Shire', blurb: 'Forty-four hobbit holes in rolling Waikato farmland, kept exactly as they were for the films.', lat: -37.857, lon: 175.68, beds: ['shire'], size: 1.0, priority: 3, maxDistance: 1400, grow: 0.5},
  {id: 'ruapehu', theme: 'nz', name: 'Mt Ruapehu', what: 'Skiing', blurb: 'Whakapapa and Tūroa, the country’s largest ski areas, on the slopes of an active volcano.', lat: -39.245, lon: 175.555, beds: ['snow'], size: 0.8, priority: 5, maxDistance: 700},
  {id: 'bungy', theme: 'nz', name: 'Kawarau Bridge', what: 'Bungy jumping', blurb: 'Where commercial bungy began, in 1988: 43 metres from an 1880 suspension bridge toward the river.', lat: -45.0103, lon: 168.8892, beds: ['wind'], size: 0.9, priority: 4, maxDistance: 700},
  {id: 'jetboat', theme: 'nz', name: 'Queenstown', what: 'Jet boating', blurb: 'The jet boat was invented in New Zealand for shallow braided rivers; here it is thrown into 360° spins.', lat: -45.042, lon: 168.7, beds: ['engine', 'lake'], size: 0.8, priority: 6, maxDistance: 500},
  {id: 'paragliding', theme: 'nz', name: 'Bob’s Peak', what: 'Paragliding', blurb: 'Tandem flights launch above Queenstown and spiral down over Lake Wakatipu.', lat: -45.03, lon: 168.645, beds: ['wind'], size: 0.8, priority: 7, maxDistance: 500},
  {id: 'franz-josef', theme: 'nz', name: 'Franz Josef Glacier', what: 'Heli-hiking', blurb: 'The glacier falls from the Southern Alps almost to the rainforest; helicopters land on the ice above the icefall.', lat: -43.45, lon: 170.2, beds: ['rotor'], size: 0.9, priority: 4, maxDistance: 900},
  {id: 'milford', theme: 'nz', name: 'Milford Sound', what: 'Fiord cruise', blurb: 'Mitre Peak rises 1,692 m straight from the water, and waterfalls pour off the cliffs after rain.', lat: -44.6258, lon: 167.8836, beds: ['waterfall', S], size: 0.9, priority: 3, maxDistance: 1100},
  {id: 'taiaroa', theme: 'nz', name: 'Taiaroa Head', what: 'Royal albatross and penguins', blurb: 'The only mainland albatross breeding colony in the world, wingspans reaching three metres. Yellow-eyed penguins, among the rarest penguins on earth, come ashore on the peninsula’s beaches.', lat: -45.775, lon: 170.73, beds: ['wind', S, 'albatross', 'hoiho'], size: 1.1, priority: 4},
  {id: 'katiki', theme: 'nz', name: 'Katiki Point', what: 'Yellow-eyed penguins', blurb: 'Hoiho, among the rarest penguins on earth, come ashore here in the late afternoon.', lat: -45.392, lon: 170.868, beds: ['surf', 'hoiho'], size: 0.8, priority: 5, maxDistance: 900},
  {id: 'rakiura', theme: 'nz', name: 'Rakiura / Stewart Island', what: 'Kiwi', blurb: 'One of the few places to see a kiwi in the wild — the Stewart Island tokoeka even forages by day.', lat: -46.92, lon: 167.83, beds: ['night', 'kiwi'], size: 0.8, priority: 3, maxDistance: 1200, grow: 0.65},
  {id: 'kidnappers', theme: 'nz', name: 'Cape Kidnappers', what: 'Gannet colony', blurb: 'The world’s largest mainland gannet colony: thousands of birds, diving from 30 metres.', lat: -39.645, lon: 177.1, beds: ['gannets', S], size: 1.0, priority: 5},
  {id: 'me-shire', theme: 'me', name: 'The Shire', what: 'Bag End', blurb: 'Hobbiton: round doors, smoking chimneys and a gate to lean on.', lat: -37.857, lon: 175.68, beds: ['shire'], size: 1.1, priority: 1, grow: 0.5},
  {id: 'me-doom', theme: 'me', name: 'Mount Doom', what: 'Orodruin', blurb: 'Mt Ngāuruhoe stood in for the fire-mountain of Mordor.', lat: -39.157, lon: 175.632, beds: ['fire'], size: 1.5, priority: 1},
  {id: 'me-eagles', theme: 'me', name: 'The Misty Mountains', what: 'The Great Eagles', blurb: 'The Southern Alps played the Misty Mountains, where the Eagles of Manwë kept their eyries.', lat: -43.4, lon: 170.6, beds: ['wind'], size: 1.6, priority: 2},
];

export function createVignette(info: LifeInfo, world: LifeWorld): Vignette {
  switch (info.id) {
    case 'kaikoura':
      return new SpermWhale(info, world);
    case 'cook-strait':
      return new Humpback(info, world);
    case 'bay-of-islands':
      return new DolphinPod(info, world, false);
    case 'akaroa':
      return new DolphinPod(info, world, true);
    case 'marlin':
      return new Marlin(info, world);
    case 'tane-mahuta':
      return new TaneMahuta(info, world);
    case 'poor-knights':
      return new Scuba(info, world);
    case 'taupo':
      return new Trout(info, world);
    case 'whakaari':
      return new Volcano(info, world, false);
    case 'me-doom':
      return new Volcano(info, world, true);
    case 'pohutu':
      return new Geyser(info, world);
    case 'raglan':
      return new Surf(info, world);
    case 'hobbiton':
    case 'me-shire':
      return new Hobbiton(info, world);
    case 'ruapehu':
      return new Skiers(info, world);
    case 'bungy':
      return new Bungy(info, world);
    case 'jetboat':
      return new JetBoat(info, world, [[-45.03, 168.725], [-45.042, 168.7], [-45.055, 168.675]]);
    case 'paragliding':
      return new Paragliders(info, world);
    case 'franz-josef':
      return new Heli(info, world, [[-43.389, 170.183], [-43.43, 170.175], [-43.465, 170.2], [-43.49, 170.235]]);
    case 'milford':
      // The fiord's centreline from Freshwater Basin to the Tasman, traced
      // on the carved data; the falls drop from its southern wall.
      return new Milford(
        info,
        world,
        [[-44.6511, 167.8971], [-44.6445, 167.9009], [-44.6354, 167.8985], [-44.6258, 167.8836], [-44.6161, 167.8687], [-44.6063, 167.8507], [-44.5981, 167.8199], [-44.5746, 167.7968]],
        [-44.6248, 167.8616],
      );
    case 'taiaroa':
      return new Albatross(info, world);
    case 'katiki':
      return new Penguins(info, world);
    case 'rakiura':
      return new Kiwi(info, world);
    case 'kidnappers':
      return new Gannets(info, world);
    case 'me-eagles':
      return new Eagles(info, world);
  }
  throw new Error(`no vignette for ${info.id}`);
}
