/**
 * Procedural models for the map's wildlife and adventures — built from
 * geometry in code, no model files. Every model faces +X, stands on y = 0
 * (or floats with its waterline at y = 0) and is about one unit long or tall;
 * the vignette scales it to the view.
 *
 * Animals are built in jointed segments (head, body, tail, flukes, wings,
 * limbs) so the vignettes can bend them as they swim, fly and walk.
 */
import * as THREE from 'three';

type Key = [number, number];

/** Piecewise-smooth radius along a body from (x, r) keys. */
function profile(keys: Key[], x: number) {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (x <= keys[i][0]) {
      const [x0, r0] = keys[i - 1];
      const [x1, r1] = keys[i];
      const t = (x - x0) / (x1 - x0);
      const s = t * t * (3 - 2 * t);
      return r0 + (r1 - r0) * s;
    }
  }
  return keys[keys.length - 1][1];
}

const tmpC = new THREE.Color();

/**
 * A streamlined body of revolution along +X, between x0 and x1, from radius
 * keys. Squashed by `width`/`height`, countershaded from `back` to `belly`,
 * with optional bands (stripes) along its length.
 */
function body(
  keys: Key[],
  x0: number,
  x1: number,
  o: {width?: number; height?: number; back: THREE.ColorRepresentation; belly: THREE.ColorRepresentation; split?: number; bands?: {color: THREE.ColorRepresentation; every: number; from: number; to: number}},
) {
  const n = 28;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const end = i === 0 || i === n;
    pts.push(new THREE.Vector2(end ? 0.0001 : Math.max(profile(keys, x), 0.0001), x));
  }
  const g = new THREE.LatheGeometry(pts, 20);
  g.rotateZ(-Math.PI / 2);
  g.scale(1, o.height ?? 1, o.width ?? 1);
  const back = new THREE.Color(o.back);
  const belly = new THREE.Color(o.belly);
  const band = o.bands ? new THREE.Color(o.bands.color) : null;
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = y / Math.max(Math.hypot(y, z), 1e-6);
    const k = THREE.MathUtils.smoothstep(t, -(o.split ?? 0.25), 0.35);
    tmpC.copy(belly).lerp(back, k);
    if (band && o.bands && x > o.bands.from && x < o.bands.to && t > -0.6) {
      const b = Math.abs(((x / o.bands.every) % 1) - 0.5) < 0.12 ? 0.7 : 0;
      tmpC.lerp(band, b * (1 - k * 0.3));
    }
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const skin = (o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.38, metalness: 0.02, ...o});
const flat = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({color, roughness: 0.6, metalness: 0, ...o});

/** A flat fin from an outline in the x-y plane, given thickness. */
function fin(points: Key[], depth: number) {
  const s = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, {depth, bevelEnabled: false, curveSegments: 6});
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Horizontal flukes (whales, dolphins): outline in x-z, trailing edge at -x. */
function flukes(span: number, chord: number, notch = 0.25) {
  const h = span / 2;
  const pts: Key[] = [
    [0, 0],
    [-chord * 0.35, h * 0.55],
    [-chord * 1.0, h],
    [-chord * 0.75, h * 0.45],
    [-chord * (0.62 + notch * 0.2), 0],
    [-chord * 0.75, -h * 0.45],
    [-chord * 1.0, -h],
    [-chord * 0.35, -h * 0.55],
  ];
  const g = fin(pts, chord * 0.08);
  g.rotateX(Math.PI / 2);
  return g;
}

export type Jointed = {root: THREE.Group; parts: Record<string, THREE.Object3D>};

// ── cetaceans ──────────────────────────────────────────────────────────

/** Bottlenose (or, with `hectors`, the small round-finned Hector's) dolphin. */
export function dolphin(hectors = false): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = hectors
    ? [[-0.5, 0.02], [-0.38, 0.05], [-0.2, 0.1], [0.05, 0.13], [0.28, 0.12], [0.42, 0.08], [0.5, 0.03]]
    : [[-0.5, 0.015], [-0.4, 0.035], [-0.25, 0.075], [0.0, 0.1], [0.18, 0.1], [0.34, 0.075], [0.4, 0.05], [0.44, 0.035], [0.5, 0.022]];
  const back = hectors ? 0x6f777d : 0x58626b;
  const belly = hectors ? 0xe9ecee : 0xd8dde0;
  const mat = skin();
  const front = new THREE.Mesh(body(keys, -0.02, 0.5, {back, belly, height: 0.95, width: 0.85}), mat);
  const rear = new THREE.Group();
  rear.add(new THREE.Mesh(body(keys, -0.5, 0.0, {back, belly, height: 0.95, width: 0.8}), mat));
  const fl = new THREE.Group();
  fl.position.x = -0.49;
  fl.add(new THREE.Mesh(flukes(0.26, 0.11), flat(back, {roughness: 0.4})));
  rear.add(fl);
  const finMat = flat(hectors ? 0x23272a : back, {roughness: 0.4, side: THREE.DoubleSide});
  const dorsal = new THREE.Mesh(
    hectors
      ? fin([[0.07, 0], [0.06, 0.05], [0.02, 0.085], [-0.03, 0.08], [-0.07, 0.04], [-0.08, 0]], 0.012)
      : fin([[0.1, 0], [0.04, 0.06], [-0.04, 0.13], [-0.03, 0.08], [-0.08, 0]], 0.012),
    finMat,
  );
  dorsal.position.set(-0.04, hectors ? 0.11 : 0.085, 0);
  const pecGeo = fin([[0.04, 0], [-0.02, -0.02], [-0.1, -0.05], [-0.03, 0.01]], 0.01);
  const pecL = new THREE.Mesh(pecGeo, finMat);
  pecL.position.set(0.22, -0.04, 0.07);
  pecL.rotation.set(-0.6, 0.3, 0);
  const pecR = pecL.clone();
  pecR.position.z = -0.07;
  pecR.rotation.set(0.6, -0.3, 0);
  root.add(front, rear, dorsal, pecL, pecR);
  return {root, parts: {rear, flukes: fl}};
}

/** Sperm whale: square head, wrinkled dark grey, a stubby hump, broad flukes. */
export function spermWhale(): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = [[-0.5, 0.015], [-0.42, 0.03], [-0.3, 0.06], [-0.1, 0.1], [0.1, 0.12], [0.3, 0.125], [0.44, 0.12], [0.48, 0.1], [0.5, 0.06]];
  const mat = skin({roughness: 0.55});
  const back = 0x3a3837;
  const belly = 0x55514e;
  const front = new THREE.Mesh(body(keys, -0.02, 0.5, {back, belly, height: 1.05, width: 0.9}), mat);
  const rear = new THREE.Group();
  rear.add(new THREE.Mesh(body(keys, -0.5, 0.0, {back, belly, height: 1.0, width: 0.85}), mat));
  const hump = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8).scale(1.6, 1, 0.8), flat(back, {roughness: 0.6}));
  hump.position.set(-0.12, 0.08, 0);
  rear.add(hump);
  const fl = new THREE.Group();
  fl.position.x = -0.49;
  fl.add(new THREE.Mesh(flukes(0.32, 0.13, 0.1), flat(0x353230, {roughness: 0.5})));
  rear.add(fl);
  root.add(front, rear);
  return {root, parts: {rear, flukes: fl}};
}

/** Humpback: knobbly, black above, long white pectoral fins. */
export function humpback(): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = [[-0.5, 0.015], [-0.4, 0.035], [-0.25, 0.08], [-0.05, 0.12], [0.15, 0.125], [0.32, 0.1], [0.44, 0.06], [0.5, 0.03]];
  const mat = skin({roughness: 0.5});
  const front = new THREE.Mesh(body(keys, -0.02, 0.5, {back: 0x1e2124, belly: 0xcfd3d4, height: 0.95, width: 0.95, split: 0.05}), mat);
  // Throat grooves read as a pale, slightly striped belly.
  const rear = new THREE.Group();
  rear.add(new THREE.Mesh(body(keys, -0.5, 0.0, {back: 0x1e2124, belly: 0x3a3e42, height: 0.95, width: 0.9}), mat));
  const fl = new THREE.Group();
  fl.position.x = -0.49;
  const flMat = new THREE.MeshStandardMaterial({color: 0x222528, roughness: 0.5, side: THREE.DoubleSide});
  fl.add(new THREE.Mesh(flukes(0.34, 0.12, 0.35), flMat));
  rear.add(fl);
  const pecGeo = fin([[0.03, 0], [-0.05, 0.02], [-0.2, 0.015], [-0.33, -0.01], [-0.2, -0.02], [-0.05, -0.02]], 0.012);
  pecGeo.rotateX(Math.PI / 2);
  const pecMat = flat(0xe8ecec, {roughness: 0.45, side: THREE.DoubleSide});
  const pecL = new THREE.Group();
  pecL.position.set(0.2, -0.05, 0.1);
  const pl = new THREE.Mesh(pecGeo, pecMat);
  pl.rotation.y = -1.25;
  pecL.add(pl);
  const pecR = new THREE.Group();
  pecR.position.set(0.2, -0.05, -0.1);
  const pr = new THREE.Mesh(pecGeo, pecMat);
  pr.rotation.y = 1.25;
  pr.scale.z = -1;
  pecR.add(pr);
  // Tubercles on the head.
  const knob = new THREE.SphereGeometry(0.008, 6, 4);
  const knobMat = flat(0x2c3034);
  for (let i = 0; i < 14; i++) {
    const k = new THREE.Mesh(knob, knobMat);
    const x = 0.33 + (i % 7) * 0.022;
    k.position.set(x, profile(keys, x) * 0.9 * 0.95, (i < 7 ? 1 : -1) * 0.02 * ((i % 3) + 1));
    root.add(k);
  }
  const dorsal = new THREE.Mesh(fin([[0.03, 0], [-0.01, 0.025], [-0.05, 0]], 0.01), flat(0x1e2124));
  dorsal.position.set(-0.18, 0.085, 0);
  rear.add(dorsal);
  root.add(front, rear, pecL, pecR);
  return {root, parts: {rear, flukes: fl, pecL, pecR}};
}

// ── fish ───────────────────────────────────────────────────────────────

/** Striped marlin: bill, tall cobalt sail, sickle tail, barred silver flanks. */
export function marlin(): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = [[-0.5, 0.012], [-0.42, 0.025], [-0.2, 0.07], [0.05, 0.085], [0.2, 0.075], [0.3, 0.05], [0.33, 0.02]];
  const mat = skin({roughness: 0.25, metalness: 0.25});
  const front = new THREE.Mesh(
    body(keys, -0.02, 0.33, {back: 0x173a66, belly: 0xc9d6de, width: 0.55, height: 1.1, split: 0.1, bands: {color: 0x9fc6ea, every: 0.05, from: -0.3, to: 0.22}}),
    mat,
  );
  const rear = new THREE.Group();
  rear.add(new THREE.Mesh(body(keys, -0.5, 0.0, {back: 0x173a66, belly: 0xc9d6de, width: 0.5, height: 1.1, split: 0.1, bands: {color: 0x9fc6ea, every: 0.05, from: -0.3, to: 0.22}}), mat));
  const bill = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.22, 8).rotateZ(-Math.PI / 2), flat(0x1b2733, {roughness: 0.4}));
  bill.position.x = 0.43;
  const sailMat = flat(0x1f5fb0, {roughness: 0.35, side: THREE.DoubleSide, emissive: 0x0a1a33});
  const sail = new THREE.Mesh(fin([[0.24, 0], [0.22, 0.13], [0.16, 0.12], [0.0, 0.07], [-0.15, 0.04], [-0.22, 0]], 0.008), sailMat);
  sail.position.y = 0.06;
  const tail = new THREE.Group();
  tail.position.x = -0.49;
  tail.add(new THREE.Mesh(fin([[0.02, 0], [-0.1, 0.17], [-0.06, 0.04], [-0.04, 0], [-0.06, -0.04], [-0.1, -0.17]], 0.008), flat(0x173a66, {side: THREE.DoubleSide})));
  rear.add(tail);
  root.add(front, rear, bill, sail);
  return {root, parts: {rear, tail}};
}

/** Rainbow trout: speckled olive back, pink lateral band, silver belly. */
export function trout(): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = [[-0.5, 0.03], [-0.38, 0.05], [-0.1, 0.11], [0.15, 0.12], [0.35, 0.09], [0.48, 0.04], [0.5, 0.01]];
  const mat = skin({roughness: 0.3, metalness: 0.3});
  const front = new THREE.Mesh(body(keys, -0.02, 0.5, {back: 0x55603a, belly: 0xe2e3df, width: 0.45, height: 1, split: 0.1, bands: {color: 0xd77f8a, every: 10, from: -0.5, to: 0.5}}), mat);
  const rear = new THREE.Group();
  rear.add(new THREE.Mesh(body(keys, -0.5, 0.0, {back: 0x55603a, belly: 0xe2e3df, width: 0.42, height: 1, split: 0.1}), mat));
  const tail = new THREE.Group();
  tail.position.x = -0.48;
  tail.add(new THREE.Mesh(fin([[0.02, 0], [-0.12, 0.12], [-0.09, 0], [-0.12, -0.12]], 0.01), flat(0x6b6f4b, {side: THREE.DoubleSide})));
  rear.add(tail);
  const dorsal = new THREE.Mesh(fin([[0.06, 0], [0.02, 0.07], [-0.06, 0]], 0.01), flat(0x55603a));
  dorsal.position.set(0.0, 0.1, 0);
  root.add(front, rear, dorsal);
  return {root, parts: {rear, tail}};
}

// ── birds ──────────────────────────────────────────────────────────────

type BirdLook = {
  body: number;
  wingTop: number;
  wingBottom: number;
  tip: number;
  head: number;
  bill: number;
  span: number;
  chord: number;
  /** Separated "fingers" at the wingtip (eagles). */
  fingers?: boolean;
};

function wingGeo(span: number, chord: number, fingers: boolean, side: 1 | -1) {
  // Outline in x (chord, +forward) and z (span, outward).
  const pts: Key[] = fingers
    ? [[0.02, 0], [0.04, span * 0.4], [0.02, span * 0.8], [-0.02, span], [-chord * 0.4, span * 0.97], [-chord * 0.6, span * 0.9], [-chord * 0.8, span * 0.55], [-chord, span * 0.2], [-chord * 0.9, 0]]
    : [[0.02, 0], [0.03, span * 0.35], [0.0, span * 0.75], [-chord * 0.3, span], [-chord * 0.55, span * 0.75], [-chord * 0.75, span * 0.35], [-chord * 0.7, 0]];
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, side * z)));
  const g = new THREE.ShapeGeometry(shape, 4);
  g.rotateX(Math.PI / 2); // shape's y becomes -z
  g.scale(1, 1, -1);
  return g;
}

/** A soaring bird: albatross, gannet or eagle. Wings pivot at the shoulder. */
export function bird(look: BirdLook): Jointed {
  const root = new THREE.Group();
  const bodyMesh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10).scale(1.8, 0.75, 0.8), flat(look.body, {roughness: 0.8}));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), flat(look.head, {roughness: 0.8}));
  head.position.set(0.19, 0.02, 0);
  const bill = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.1, 8).rotateZ(-Math.PI / 2), flat(look.bill, {roughness: 0.5}));
  bill.position.set(0.27, 0.01, 0);
  const tail = new THREE.Mesh(fin([[0, 0.03], [-0.14, 0.05], [-0.16, 0], [-0.14, -0.05], [0, -0.03]], 0.008).rotateX(Math.PI / 2), flat(look.wingTop, {side: THREE.DoubleSide}));
  tail.position.x = -0.15;
  root.add(bodyMesh, head, bill, tail);
  const parts: Record<string, THREE.Object3D> = {head};
  for (const side of [1, -1] as const) {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.04, 0.03, side * 0.05);
    const top = new THREE.Mesh(wingGeo(look.span, look.chord, !!look.fingers, side), flat(look.wingTop, {side: THREE.FrontSide, roughness: 0.85}));
    const under = new THREE.Mesh(wingGeo(look.span, look.chord, !!look.fingers, side), flat(look.wingBottom, {side: THREE.BackSide, roughness: 0.85}));
    shoulder.add(top, under);
    // Dark wingtips.
    const tipMesh = new THREE.Mesh(wingGeo(look.span * 0.35, look.chord * 0.6, !!look.fingers, side), flat(look.tip, {side: THREE.DoubleSide, roughness: 0.85}));
    tipMesh.position.set(-look.chord * 0.1, 0.002, side * look.span * 0.66);
    shoulder.add(tipMesh);
    root.add(shoulder);
    parts[side > 0 ? 'wingL' : 'wingR'] = shoulder;
  }
  return {root, parts};
}

export const albatross = () => bird({body: 0xf4f2ec, wingTop: 0x2f2c2a, wingBottom: 0xf1efe9, tip: 0x1e1c1b, head: 0xf7f5ef, bill: 0xe9c79a, span: 1.05, chord: 0.12});
export const gannet = () => bird({body: 0xf5f3ee, wingTop: 0xf3f1ec, wingBottom: 0xf6f4f0, tip: 0x141414, head: 0xe9d38c, bill: 0x9aa2a8, span: 0.55, chord: 0.12});
export const eagle = () => bird({body: 0x5a3a20, wingTop: 0x4a301b, wingBottom: 0x6b4a2c, tip: 0x241710, head: 0xb08a52, bill: 0xd9a628, span: 0.75, chord: 0.22, fingers: true});
/** Kererū, the native wood pigeon: bronze-green above, with a red bill. */
export const kereru = () => bird({body: 0x5d7444, wingTop: 0x5f7342, wingBottom: 0x9aa58a, tip: 0x46552f, head: 0x557040, bill: 0xc23b2e, span: 0.36, chord: 0.14});

/** Yellow-eyed penguin (hoiho): slate back, white front, a yellow band through the eye. */
export function penguin(): Jointed {
  const root = new THREE.Group();
  const keys: Key[] = [[0, 0.02], [0.08, 0.17], [0.35, 0.2], [0.6, 0.15], [0.72, 0.1], [0.82, 0.11], [0.92, 0.08], [1.0, 0.0]];
  const pts = [];
  for (let i = 0; i <= 26; i++) {
    const y = i / 26;
    pts.push(new THREE.Vector2(i === 0 || i === 26 ? 0.0001 : profile(keys, y), y));
  }
  const g = new THREE.LatheGeometry(pts, 18);
  g.scale(1, 1, 0.85);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const back = new THREE.Color(0x4a5866);
  const front = new THREE.Color(0xf3f3ef);
  const band = new THREE.Color(0xf3d33b);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = x / Math.max(Math.hypot(x, z), 1e-6);
    tmpC.copy(back).lerp(front, THREE.MathUtils.smoothstep(t, 0.0, 0.45) * (y < 0.72 ? 1 : 0.15));
    if (y > 0.8 && y < 0.86) tmpC.lerp(band, 0.85);
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const torso = new THREE.Group();
  torso.add(new THREE.Mesh(g, skin({roughness: 0.7})));
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.11, 8).rotateZ(-Math.PI / 2), flat(0xc0705c));
  beak.position.set(0.12, 0.86, 0);
  torso.add(beak);
  const flMat = flat(0x3e4b57, {side: THREE.DoubleSide});
  const flipper = fin([[0, 0], [0.03, -0.1], [0.0, -0.3], [-0.04, -0.12]], 0.015);
  const fL = new THREE.Mesh(flipper, flMat);
  fL.position.set(0, 0.62, 0.17);
  fL.rotation.x = -0.25;
  const fR = fL.clone();
  fR.position.z = -0.17;
  fR.rotation.x = 0.25;
  torso.add(fL, fR);
  const feetMat = flat(0xe9a2a0);
  for (const z of [0.06, -0.06]) {
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.05), feetMat);
    foot.position.set(0.04, 0.01, z);
    root.add(foot);
  }
  root.add(torso);
  return {root, parts: {torso, flipperL: fL, flipperR: fR}};
}

/** Brown kiwi: a round, shaggy, wingless body, a long bill and strong legs. */
export function kiwi(): Jointed {
  const root = new THREE.Group();
  const g = new THREE.SphereGeometry(0.3, 22, 16);
  g.scale(1.25, 0.95, 1);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const brown = new THREE.Color(0x6a4a2c);
  const dark = new THREE.Color(0x3c2a19);
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    const shag = 1 + (Math.sin(v.x * 61) * Math.sin(v.y * 53) * Math.sin(v.z * 47)) * 0.05;
    v.multiplyScalar(shag);
    pos.setXYZ(i, v.x, v.y, v.z);
    tmpC.copy(brown).lerp(dark, Math.random() * 0.5);
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const torso = new THREE.Group();
  const bodyMesh = new THREE.Mesh(g, skin({roughness: 0.95}));
  bodyMesh.position.y = 0.42;
  torso.add(bodyMesh);
  const head = new THREE.Group();
  head.position.set(0.32, 0.55, 0);
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), flat(0x5c4027, {roughness: 0.95})));
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.08, -0.01, 0), new THREE.Vector3(0.3, -0.03, 0), new THREE.Vector3(0.48, -0.13, 0));
  head.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.016, 6), flat(0xd8c7a4, {roughness: 0.5})));
  torso.add(head);
  const legMat = flat(0x9a8a6c);
  const legs: THREE.Object3D[] = [];
  for (const z of [0.1, -0.1]) {
    const hip = new THREE.Group();
    hip.position.set(0.02, 0.3, z);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.3, 6), legMat);
    leg.position.y = -0.15;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.06), legMat);
    foot.position.set(0.04, -0.3, 0);
    hip.add(leg, foot);
    root.add(hip);
    legs.push(hip);
  }
  root.add(torso);
  return {root, parts: {torso, head, legL: legs[0], legR: legs[1]}};
}

// ── people ─────────────────────────────────────────────────────────────

export type PersonLook = {skin?: number; shirt: number; legs: number; hair?: number; hat?: number; bare?: boolean; short?: boolean};

/** A figure about one unit tall with hinged arms and legs, facing +X. */
export function person(look: PersonLook): Jointed {
  const root = new THREE.Group();
  const short = look.short ? 0.82 : 1;
  const skinMat = flat(look.skin ?? 0xe0b08a);
  const shirt = flat(look.shirt, {roughness: 0.8});
  const legsMat = flat(look.legs, {roughness: 0.85});
  const hips = new THREE.Group();
  hips.position.y = 0.48 * short;
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.22, 4, 10).scale(0.8, 1, 1), shirt);
  torso.position.y = 0.2;
  hips.add(torso);
  const head = new THREE.Group();
  head.position.y = 0.47;
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), skinMat));
  if (look.hair !== undefined) {
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.092, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), flat(look.hair, {roughness: 0.95}));
    hair.rotation.z = 0.35;
    head.add(hair);
  }
  if (look.hat !== undefined) {
    const hat = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), flat(look.hat));
    head.add(hat);
  }
  hips.add(head);
  const limb = (len: number, r: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 3, 8), mat);
    m.position.y = -len / 2;
    return m;
  };
  const arms: THREE.Group[] = [];
  for (const z of [0.13, -0.13]) {
    const sh = new THREE.Group();
    sh.position.set(0, 0.34, z);
    sh.add(limb(0.28, 0.04, shirt));
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), skinMat);
    hand.position.y = -0.33;
    sh.add(hand);
    hips.add(sh);
    arms.push(sh);
  }
  const legs: THREE.Group[] = [];
  for (const z of [0.06, -0.06]) {
    const hip = new THREE.Group();
    hip.position.set(0, 0, z);
    hip.add(limb(0.36 * short, 0.05, legsMat));
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.05, 0.07), look.bare ? skinMat : flat(0x2b2621));
    foot.position.set(0.03, -0.43 * short, 0);
    hip.add(foot);
    hips.add(hip);
    legs.push(hip);
  }
  root.add(hips);
  return {root, parts: {hips, head, armL: arms[0], armR: arms[1], legL: legs[0], legR: legs[1]}};
}

/** Swing arms and legs for a walk cycle at phase p (radians). */
export function walk(p: Jointed['parts'], phase: number, stride = 0.5) {
  const s = Math.sin(phase) * stride;
  (p.legL as THREE.Object3D).rotation.z = s;
  (p.legR as THREE.Object3D).rotation.z = -s;
  (p.armL as THREE.Object3D).rotation.z = -s * 0.8;
  (p.armR as THREE.Object3D).rotation.z = s * 0.8;
  (p.hips as THREE.Object3D).position.y = (p.hips as THREE.Object3D).userData.y0 + Math.abs(Math.cos(phase)) * 0.02;
}

export function prepWalk(j: Jointed) {
  j.parts.hips.userData.y0 = j.parts.hips.position.y;
  return j;
}

// ── craft ──────────────────────────────────────────────────────────────

/** A boat hull with its waterline at y = 0, bow toward +X. */
export function boat(o: {length: number; beam: number; hull: number; deck?: number; cabin?: number; stripe?: number}): THREE.Group {
  const g = new THREE.Group();
  const L = o.length / 2;
  const B = o.beam / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-L, -B);
  shape.lineTo(L * 0.45, -B);
  shape.quadraticCurveTo(L * 0.9, -B * 0.8, L, 0);
  shape.quadraticCurveTo(L * 0.9, B * 0.8, L * 0.45, B);
  shape.lineTo(-L, B);
  shape.closePath();
  const depth = o.beam * 0.45;
  const hull = new THREE.ExtrudeGeometry(shape, {depth, bevelEnabled: true, bevelSize: o.beam * 0.06, bevelThickness: o.beam * 0.05, bevelSegments: 2});
  hull.rotateX(-Math.PI / 2);
  hull.translate(0, -depth * 0.45, 0);
  const hullMesh = new THREE.Mesh(hull, flat(o.hull, {roughness: 0.35}));
  g.add(hullMesh);
  if (o.stripe !== undefined) {
    const stripe = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {depth: depth * 0.12, bevelEnabled: true, bevelSize: o.beam * 0.07, bevelThickness: 0.0, bevelSegments: 1}).rotateX(-Math.PI / 2), flat(o.stripe));
    stripe.position.y = depth * 0.12;
    g.add(stripe);
  }
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), flat(o.deck ?? 0xd9d2c4, {roughness: 0.8}));
  deck.position.y = depth * 0.56;
  g.add(deck);
  if (o.cabin !== undefined) {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(o.length * 0.35, o.beam * 0.45, o.beam * 0.75), flat(o.cabin, {roughness: 0.4}));
    cabin.position.set(-L * 0.1, depth * 0.56 + o.beam * 0.22, 0);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(o.length * 0.36, o.beam * 0.16, o.beam * 0.76), flat(0x223344, {roughness: 0.1, metalness: 0.3}));
    glass.position.copy(cabin.position);
    glass.position.y += o.beam * 0.08;
    g.add(cabin, glass);
  }
  return g;
}

/** Robinson-style helicopter on skids. Rotor parts spin in the vignette. */
export function helicopter(): Jointed {
  const root = new THREE.Group();
  const paint = flat(0xd72f2a, {roughness: 0.35, metalness: 0.2});
  const cabin = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12).scale(1.3, 1, 0.85), paint);
  cabin.position.y = 0.28;
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10, -Math.PI / 2, Math.PI, 0, Math.PI * 0.6).scale(1.3, 1, 0.9), flat(0x23384a, {roughness: 0.05, metalness: 0.5}));
  glass.position.set(0.08, 0.3, 0);
  glass.rotation.y = -Math.PI / 2;
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.55, 8).rotateZ(Math.PI / 2), paint);
  boom.position.set(-0.45, 0.32, 0);
  const finM = new THREE.Mesh(fin([[0.02, 0], [-0.04, 0.14], [-0.09, 0.14], [-0.07, -0.06]], 0.015), paint);
  finM.position.set(-0.7, 0.32, 0);
  const skidMat = flat(0x9a9a9a, {metalness: 0.6, roughness: 0.3});
  for (const z of [0.13, -0.13]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 6).rotateZ(Math.PI / 2), skidMat);
    skid.position.set(0.0, 0.03, z);
    root.add(skid);
    for (const x of [0.12, -0.12]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.16, 5), skidMat);
      strut.position.set(x, 0.1, z * 0.8);
      root.add(strut);
    }
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 6), skidMat);
  mast.position.y = 0.52;
  const rotor = new THREE.Group();
  rotor.position.y = 0.57;
  const bladeMat = flat(0x222222);
  for (const a of [0, Math.PI]) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.006, 0.035), bladeMat);
    blade.position.x = 0.25;
    const arm = new THREE.Group();
    arm.rotation.y = a;
    arm.add(blade);
    rotor.add(arm);
  }
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({color: 0x333333, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide}),
  );
  rotor.add(disc);
  const tailRotor = new THREE.Group();
  tailRotor.position.set(-0.72, 0.36, 0.03);
  const tb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.004), bladeMat);
  tailRotor.add(tb);
  root.add(cabin, glass, boom, finM, mast, rotor, tailRotor);
  return {root, parts: {rotor, tailRotor}};
}

/** A paraglider: ram-air canopy, lines and a seated pilot. */
export function paraglider(color: number, accent: number): Jointed {
  const root = new THREE.Group();
  const canopyGeo = new THREE.CylinderGeometry(0.75, 0.75, 1.5, 24, 1, true, -0.75, 1.5);
  canopyGeo.rotateX(Math.PI / 2);
  canopyGeo.rotateY(Math.PI / 2);
  const pos = canopyGeo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const a = new THREE.Color(color);
  const b = new THREE.Color(accent);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const c = Math.floor((z + 0.75) * 6) % 2 ? a : b;
    col.set([c.r, c.g, c.b], i * 3);
  }
  canopyGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const canopy = new THREE.Mesh(canopyGeo, new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.7, side: THREE.DoubleSide}));
  canopy.scale.set(0.35, 0.45, 1);
  canopy.position.y = 0.7;
  const pilot = person({shirt: 0x2a3d55, legs: 0x1d1d1d, hat: 0xffffff});
  pilot.root.scale.setScalar(0.35);
  pilot.root.position.y = -0.05;
  pilot.parts.legL.rotation.z = 1.3;
  pilot.parts.legR.rotation.z = 1.3;
  const lineGeo = new THREE.BufferGeometry();
  const verts: number[] = [];
  for (let i = 0; i <= 6; i++) {
    const z = -0.7 + (i / 6) * 1.4;
    const ang = (z / 0.75) * 0.75;
    verts.push(0, 0.17, 0, 0, 0.7 + Math.cos(ang) * 0.75 * 0.45 - 0.75 * 0.45 + 0.0, Math.sin(ang) * 0.75);
  }
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({color: 0x444444, transparent: true, opacity: 0.5}));
  root.add(canopy, lines, pilot.root);
  return {root, parts: {canopy}};
}

// ── places ─────────────────────────────────────────────────────────────

/** A hobbit hole: a turfed hillside, a round green door, a chimney, a garden. */
export function hobbitHole(): Jointed {
  const root = new THREE.Group();
  const hill = new THREE.SphereGeometry(0.9, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  hill.scale(1, 0.55, 1);
  const pos = hill.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const g1 = new THREE.Color(0x5f8f2e);
  const g2 = new THREE.Color(0x7aa83a);
  for (let i = 0; i < pos.count; i++) {
    tmpC.copy(g1).lerp(g2, Math.random());
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  hill.setAttribute('color', new THREE.BufferAttribute(col, 3));
  root.add(new THREE.Mesh(hill, skin({roughness: 0.95})));
  // Door set into the front (+X) of the hill.
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.03, 8, 24).rotateY(Math.PI / 2), flat(0x7a6a55));
  frame.position.set(0.72, 0.2, 0);
  const hinge = new THREE.Group();
  hinge.position.set(0.735, 0.2, -0.16);
  const door = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.025, 24).rotateZ(Math.PI / 2), flat(0x2f6b2c, {roughness: 0.5}));
  door.position.z = 0.16;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), flat(0xd4a937, {metalness: 0.8, roughness: 0.3}));
  knob.position.set(0.02, 0, 0.16);
  hinge.add(door, knob);
  const dark = new THREE.Mesh(new THREE.CircleGeometry(0.16, 24).rotateY(Math.PI / 2), flat(0x1b140d));
  dark.position.set(0.725, 0.2, 0);
  for (const z of [0.38, -0.38]) {
    const win = new THREE.Mesh(new THREE.CircleGeometry(0.075, 16).rotateY(Math.PI / 2), flat(0xf5d37a, {emissive: 0x6b4a10}));
    win.position.set(0.71, 0.24, z);
    win.lookAt(win.position.clone().add(new THREE.Vector3(1, 0, z * 0.8)));
    const wf = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 6, 16), flat(0x7a6a55));
    wf.position.copy(win.position);
    wf.quaternion.copy(win.quaternion);
    root.add(win, wf);
  }
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.25, 10), flat(0x8a7d6c));
  chimney.position.set(-0.15, 0.55, 0.2);
  // Garden: a gate, a path and flowers.
  const path = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.16).rotateX(-Math.PI / 2), flat(0xb89f74, {roughness: 1}));
  path.position.set(1.15, 0.005, 0);
  const fenceMat = flat(0x8b6a40);
  for (const z of [0.1, -0.1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.03), fenceMat);
    post.position.set(1.55, 0.09, z);
    root.add(post);
  }
  const gate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.12, 0.17), fenceMat);
  gate.position.set(1.55, 0.09, 0);
  const flowerCols = [0xe24a4a, 0xf2c94c, 0xd96fd1, 0xffffff, 0xf28c28];
  for (let i = 0; i < 26; i++) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), flat(flowerCols[i % flowerCols.length], {roughness: 0.6}));
    const side = i % 2 ? 1 : -1;
    f.position.set(0.85 + Math.random() * 0.65, 0.03, side * (0.13 + Math.random() * 0.12));
    root.add(f);
  }
  root.add(frame, dark, hinge, chimney, path, gate);
  return {root, parts: {door: hinge, chimney}};
}

// ── forest ─────────────────────────────────────────────────────────────

/** Random vertex colours between two shades: bark, leaves. */
function mottle(g: THREE.BufferGeometry, a: THREE.ColorRepresentation, b: THREE.ColorRepresentation) {
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  for (let i = 0; i < pos.count; i++) {
    tmpC.copy(ca).lerp(cb, Math.random());
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);

/** A tapering branch from the origin along `dir`, `len` long. */
function bough(dir: THREE.Vector3, len: number, r0: number, r1: number, mat: THREE.Material) {
  const g = new THREE.CylinderGeometry(r1, r0, len, 8, 1);
  g.translate(0, len / 2, 0);
  const m = new THREE.Mesh(g, mat);
  m.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
  return m;
}

/** A faceted, flattened clump of foliage. */
function clump(r: number, mat: THREE.Material, dark = 0x557a3a, light = 0x86a856) {
  const g = mottle(new THREE.IcosahedronGeometry(r, 1), dark, light);
  g.scale(1, 0.6, 1);
  return new THREE.Mesh(g, mat);
}

const leafMat = () => new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.9, flatShading: true});

/**
 * A great kauri, after Tāne Mahuta: a clean, barely tapering column of grey
 * bark for a third of its height, then a few massive limbs holding up a
 * broad crown that stands clear of the forest, hung with perching lilies.
 * About 1.5 units tall; the crown (part `crown`) can sway.
 */
export function kauri(): Jointed {
  const root = new THREE.Group();
  const bark = new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.95});
  const leaves = leafMat();
  const lily = flat(0x8aa556, {roughness: 0.8});
  const top = 0.52;
  const prof: Key[] = [[0.15, 0], [0.12, 0.02], [0.1, 0.06], [0.092, 0.14], [0.088, 0.3], [0.083, top], [0.07, top + 0.06]];
  const trunk = mottle(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 20), 0x8c877b, 0xaba596);
  root.add(new THREE.Mesh(trunk, bark));

  const crown = new THREE.Group();
  crown.position.y = top;
  root.add(crown);
  // [bearing, elevation, length] of each main limb; the last is the leader.
  const limbs: [number, number, number][] = [[0.3, 0.95, 0.62], [1.4, 0.8, 0.58], [2.5, 1.0, 0.6], [3.6, 0.85, 0.66], [4.8, 0.9, 0.56], [5.7, 1.05, 0.6], [0.9, 1.4, 0.72]];
  const dirOf = (az: number, el: number) => new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  limbs.forEach(([az, el, len], i) => {
    const d = dirOf(az, el);
    crown.add(bough(d, len, 0.05, 0.026, bark));
    const end = d.clone().multiplyScalar(len);
    const c = clump(0.15 + (i % 3) * 0.015, leaves);
    c.position.copy(end).add(new THREE.Vector3(0, 0.04, 0));
    c.rotation.y = az;
    crown.add(c);
    for (const side of [-1, 1]) {
      const td = dirOf(az + side * 0.55, el + 0.2);
      const tw = bough(td, len * 0.42, 0.024, 0.012, bark);
      tw.position.copy(end);
      const tc = clump(0.12 + Math.random() * 0.04, leaves);
      tc.position.copy(end).addScaledVector(td, len * 0.42).add(new THREE.Vector3(0, 0.03, 0));
      crown.add(tw, tc);
    }
    // Perching lilies (kahakaha) sitting in the crook of the limb.
    const at = d.clone().multiplyScalar(len * 0.35);
    for (let k = 0; k < 5; k++) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.07, 4), lily);
      blade.position.copy(at).add(new THREE.Vector3(0, 0.04, 0));
      blade.rotation.set(Math.cos(k * 1.3) * 0.6, 0, Math.sin(k * 1.3) * 0.6);
      crown.add(blade);
    }
  });
  return {root, parts: {crown}};
}

/** A broadleaf or podocarp of the forest canopy, `h` units tall. */
export function forestTree(h: number): THREE.Group {
  const root = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.022, h * 0.45, 6), flat(0x6b5a48, {roughness: 0.95}));
  trunk.position.y = h * 0.225;
  root.add(trunk);
  const leaves = leafMat();
  const n = 3 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const c = clump(h * (0.3 + Math.random() * 0.1), leaves, 0x44692f, 0x739a48);
    const a = (i / n) * Math.PI * 2 + Math.random();
    c.position.set(Math.cos(a) * h * 0.2, h * (0.55 + Math.random() * 0.2), Math.sin(a) * h * 0.2);
    root.add(c);
  }
  return root;
}

/** A tree fern (ponga): a slim trunk and a crown of arching fronds. */
export function treeFern(): THREE.Group {
  const root = new THREE.Group();
  const h = 0.18 + Math.random() * 0.1;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, h, 6), flat(0x3b2c22, {roughness: 1}));
  trunk.position.y = h / 2;
  root.add(trunk);
  const frond = fin([[0, 0], [0.06, 0.022], [0.17, 0], [0.06, -0.022]], 0.002).rotateX(Math.PI / 2);
  const mat = flat(0x6a9a3e, {side: THREE.DoubleSide, roughness: 0.8});
  for (let k = 0; k < 9; k++) {
    const pivot = new THREE.Group();
    pivot.position.y = h;
    pivot.rotation.y = (k / 9) * Math.PI * 2;
    const m = new THREE.Mesh(frond, mat);
    m.rotation.z = -0.35 - Math.random() * 0.2;
    pivot.add(m);
    root.add(pivot);
  }
  return root;
}

/** Kawarau-style suspension footbridge with a jump platform at mid-span. */
export function bridge(span: number, height: number): Jointed {
  const root = new THREE.Group();
  const stone = flat(0x8b8070, {roughness: 0.95});
  const steel = flat(0x5e6062, {metalness: 0.6, roughness: 0.4});
  const H = height;
  for (const x of [-span / 2, span / 2]) {
    for (const z of [0.12, -0.12]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.1, H + 0.35, 0.08), stone);
      tower.position.set(x, (H + 0.35) / 2 - 0.4, z);
      root.add(tower);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.32), stone);
    lintel.position.set(x, H - 0.05 + 0.0, 0);
    root.add(lintel);
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 0.03, 0.2), flat(0x6b5a45));
  deck.position.y = H - 0.25;
  root.add(deck);
  // Cables: catenaries from tower tops, with hangers down to the deck.
  const verts: number[] = [];
  for (const z of [0.12, -0.12]) {
    let prev: THREE.Vector3 | null = null;
    for (let i = 0; i <= 20; i++) {
      const x = -span / 2 + (span * i) / 20;
      const y = H - 0.25 + 0.03 + 0.25 * ((2 * x) / span) ** 2;
      const p = new THREE.Vector3(x, y, z);
      if (prev) verts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      verts.push(x, y, z, x, H - 0.25, z);
      prev = p;
    }
  }
  const cableGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const cables = new THREE.LineSegments(cableGeo, new THREE.LineBasicMaterial({color: 0x2a2a2a}));
  const platform = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.32), steel);
  platform.position.set(0, H - 0.24, 0.0);
  root.add(cables, platform);
  return {root, parts: {deck}};
}
