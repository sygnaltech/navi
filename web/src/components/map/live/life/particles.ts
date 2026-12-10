/**
 * Small CPU particle systems for the map's animated life: water spray,
 * splashes, whale blows, steam, smoke and embers. Each system is one
 * THREE.Points draw with a fixed pool; sizes are in world kilometres and
 * scale with perspective like any other object.
 */
import * as THREE from 'three';

export type ParticleStyle = 'spray' | 'steam' | 'smoke' | 'ember' | 'foam' | 'snow';

const vertex = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aSeed;
uniform float uPxPerUnit;   // pixels per world unit at distance 1
varying float vAlpha;
varying float vSeed;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPxPerUnit / max(-mv.z, 1e-4), 0.0, 512.0);
  vAlpha = aAlpha;
  vSeed = aSeed;
  gl_Position = projectionMatrix * mv;
}
`;

const fragment = /* glsl */ `
uniform vec3 uColor;
uniform float uSoft;     // 0 hard droplet .. 1 billowing cloud
uniform float uShade;    // darken the lower-left of each puff (lit from above)
varying float vAlpha;
varying float vSeed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a;
  if (uSoft > 0.5) {
    float n = noise(p * 2.5 + vSeed * 17.0) * 0.6 + noise(p * 5.0 - vSeed * 9.0) * 0.4;
    a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.55);
  } else {
    a = smoothstep(1.0, 0.55, r);
  }
  vec3 c = uColor * (1.0 - uShade * clamp(0.5 + 0.5 * (p.y - p.x * 0.3), 0.0, 1.0) * 0.45);
  gl_FragColor = vec4(c, a * vAlpha);
  #include <colorspace_fragment>
}
`;

const STYLES: Record<ParticleStyle, {color: number; soft: number; shade: number; additive?: boolean}> = {
  spray: {color: 0xf4f8fb, soft: 0, shade: 0},
  foam: {color: 0xffffff, soft: 0, shade: 0},
  snow: {color: 0xffffff, soft: 0, shade: 0},
  steam: {color: 0xf2f4f6, soft: 1, shade: 1},
  smoke: {color: 0x2a2522, soft: 1, shade: 0.6},
  ember: {color: 0xff7a1c, soft: 0, shade: 0, additive: true},
};

export class Particles {
  /** Device pixels per world km at distance 1 km; set by the engine each frame. */
  static screen = 800;
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private grow: Float32Array;
  private size0: Float32Array;
  private next = 0;
  /** Downward acceleration (units / s²), drag (1/s), and wind (units / s). */
  gravity = 0;
  drag = 0;
  wind = new THREE.Vector3();
  /** Peak opacity; particles fade in over the first 10% and out over the rest. */
  opacity = 1;
  /** Particles below this height are retired (they hit the water). */
  floor = -Infinity;
  private readonly material: THREE.ShaderMaterial;

  constructor(readonly count: number, style: ParticleStyle) {
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.size = new Float32Array(count);
    this.alpha = new Float32Array(count);
    this.age = new Float32Array(count).fill(1e9);
    this.life = new Float32Array(count).fill(1);
    this.grow = new Float32Array(count);
    this.size0 = new Float32Array(count);
    const seed = new Float32Array(count).map(() => Math.random());
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const s = STYLES[style];
    this.material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        uColor: {value: new THREE.Color(s.color)},
        uSoft: {value: s.soft},
        uShade: {value: s.shade},
        uPxPerUnit: {value: 800},
      },
      transparent: true,
      depthWrite: false,
      blending: s.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  set color(c: THREE.ColorRepresentation) {
    (this.material.uniforms.uColor.value as THREE.Color).set(c);
  }

  /** Spawn one particle (local coordinates of the system's parent). */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, grow = 0) {
    const i = this.next;
    this.next = (this.next + 1) % this.count;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.size0[i] = size;
    this.grow[i] = grow;
    this.age[i] = 0;
    this.life[i] = life;
  }

  /** A burst of droplets thrown up and out — a splash. */
  splash(x: number, y: number, z: number, n: number, speed: number, size: number, up = 1.2) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.75);
      const v = speed * up * (0.5 + Math.random() * 0.8);
      this.emit(x, y, z, Math.cos(a) * s, v, Math.sin(a) * s, size * (0.5 + Math.random()), 0.6 + Math.random() * 0.9);
    }
  }

  /** `unit`: kilometres per local unit (the vignette's scale). */
  update(dt: number, unit: number) {
    this.material.uniforms.uPxPerUnit.value = unit * Particles.screen;
    const damp = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.count; i++) {
      const a = (this.age[i] += dt);
      const t = a / this.life[i];
      if (t >= 1) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const j = i * 3;
      this.vel[j + 1] -= this.gravity * dt;
      this.vel[j] = this.vel[j] * damp + this.wind.x * (1 - damp);
      this.vel[j + 1] *= this.gravity ? 1 : damp;
      this.vel[j + 2] = this.vel[j + 2] * damp + this.wind.z * (1 - damp);
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < this.floor) {
        this.age[i] = 1e9;
        this.alpha[i] = 0;
        continue;
      }
      this.size[i] = this.size0[i] * (1 + this.grow[i] * t);
      this.alpha[i] = this.opacity * Math.min(1, t * 10) * (1 - t) * (1 - t * 0.3);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
  }
}

/** Expanding rings on the water: where something broke the surface. */
export class Ripples {
  readonly group = new THREE.Group();
  private rings: {mesh: THREE.Mesh; age: number; life: number; size: number}[] = [];
  private next = 0;

  constructor(count = 10, color = 0xffffff) {
    const geo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 1;
      this.group.add(mesh);
      this.rings.push({mesh, age: 1e9, life: 1, size: 1});
    }
  }

  spawn(x: number, y: number, z: number, size: number, life = 2.2) {
    const r = this.rings[this.next];
    this.next = (this.next + 1) % this.rings.length;
    r.mesh.position.set(x, y, z);
    r.age = 0;
    r.life = life;
    r.size = size;
    r.mesh.visible = true;
  }

  update(dt: number) {
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const s = r.size * (0.25 + Math.sqrt(t) * 1.2);
      r.mesh.scale.set(s, 1, s);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - t) * (1 - t);
    }
  }
}
