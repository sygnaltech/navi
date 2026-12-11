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

/** A tiling texture drawn on a canvas. */
function canvasTexture(size: number, repeat: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** Dry-laid fieldstone in courses, with dark mortar; tiles in both directions. */
function stoneTexture(repeat: number) {
  return canvasTexture(256, repeat, (g, s) => {
    g.fillStyle = '#5e5648';
    g.fillRect(0, 0, s, s);
    const rows = 6;
    const h = s / rows;
    for (let r = 0; r < rows; r++) {
      let x = -Math.random() * h;
      while (x < s) {
        const w = h * (1.1 + Math.random() * 0.9);
        const v = 135 + Math.random() * 55;
        g.fillStyle = `rgb(${(v + 10) | 0},${v | 0},${(v - 16) | 0})`;
        for (const dx of [-s, 0, s]) {
          g.beginPath();
          g.roundRect(x + dx + 2, r * h + 2, w - 4, h - 4, h * 0.35);
          g.fill();
        }
        x += w;
      }
    }
  });
}

/** Vertical tongue-and-groove planks for a round door of the given colour. */
function plankTexture(colour: number) {
  const base = new THREE.Color(colour);
  const css = (dl: number) => `#${base.clone().offsetHSL(0, 0, dl).getHexString()}`;
  return canvasTexture(128, 1, (g, s) => {
    g.fillStyle = css(0);
    g.fillRect(0, 0, s, s);
    // Grain, then the joints between the planks.
    g.fillStyle = css(-0.04);
    for (let i = 0; i < 40; i++) g.fillRect(Math.random() * s, Math.random() * s, 1, 6 + Math.random() * 20);
    g.fillStyle = css(-0.16);
    for (let x = 0; x < s; x += s / 7) g.fillRect(x, 0, 2, s);
    g.strokeStyle = css(0.1);
    g.lineWidth = 5;
    g.beginPath();
    g.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
    g.stroke();
  });
}

/** x of the hobbit hole's flat front, in its own units. */
export const HOLE_FACE = 0.3;

/**
 * A hobbit hole in the manner of Bag End: a grassy bank with its front cut
 * away flat and faced in fieldstone; a perfectly round green door with a
 * shiny brass knob in the exact middle; round, mullioned windows with flower
 * boxes; a chimney poking up through the turf; and a front garden of flower
 * beds, vegetable rows, stepping stones and a rustic fence and gate, all on
 * a grassy knoll. Faces +X, the door sill at (HOLE_FACE, 0, 0).
 * Parts: `door` (hinged on its edge), `chimneyTop` (where the smoke comes out).
 *
 * The door is a light, warm timber by default so it reads at a distance; a
 * neighbouring hole (`garden: false`) is just the bank, face and door.
 */
export function hobbitHole({door: doorColour = 0xd9a262, garden = true}: {door?: number; garden?: boolean} = {}): Jointed {
  const root = new THREE.Group();
  const F = HOLE_FACE;
  const timber = flat(0x5b4128, {roughness: 0.85});
  const rustic = flat(0x8b6a40, {roughness: 0.95});

  // The lawn it all sits on: flat, rolling off softly at the rim into the
  // land, and long enough either side for the neighbours' holes.
  if (garden) {
    const rim: Key[] = [[0, 0], [1.25, 0], [1.45, -0.02], [1.62, -0.07], [1.74, -0.15], [1.8, -0.26]];
    const lawn = mottle(new THREE.LatheGeometry(rim.map(([r, y]) => new THREE.Vector2(r, y)), 64), 0x8cbd42, 0xa6cf52);
    const ground = new THREE.Mesh(lawn, skin({roughness: 1, side: THREE.DoubleSide}));
    ground.position.x = 0.15;
    ground.scale.z = 1.4;
    root.add(ground);
  }

  // The bank: half an ellipsoid with its front sliced off flat at x = F.
  const cx = -0.35;
  const rx = 0.95;
  const ry = 0.78;
  const rz = 1.3;
  const surface = (x: number, z: number) => ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2 - (z / rz) ** 2));
  const hill = new THREE.SphereGeometry(1, 72, 28, 0, Math.PI * 2, 0, Math.PI / 2);
  const pos = hill.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const grassA = new THREE.Color(0x5a8c2c);
  const grassB = new THREE.Color(0x8ab846);
  const shade = new THREE.Color(0x4a4236);
  for (let i = 0; i < pos.count; i++) {
    const x = cx + pos.getX(i) * rx;
    pos.setXYZ(i, Math.min(x, F), pos.getY(i) * ry, pos.getZ(i) * rz);
    if (x > F) tmpC.copy(shade);
    else tmpC.copy(grassA).lerp(grassB, Math.random());
    col.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  }
  hill.setAttribute('color', new THREE.BufferAttribute(col, 3));
  hill.computeVertexNormals();
  root.add(new THREE.Mesh(hill, skin({roughness: 0.95})));

  // The stone face, a little inside the cut so a lip of turf overhangs it.
  const k = Math.sqrt(1 - ((F - cx) / rx) ** 2) * 0.97;
  const arch: THREE.Vector2[] = [];
  for (let i = 0; i <= 48; i++) {
    const a = Math.PI - (i / 48) * Math.PI;
    arch.push(new THREE.Vector2(Math.cos(a) * rz * k, Math.sin(a) * ry * k));
  }
  const face = new THREE.Mesh(
    new THREE.ShapeGeometry(new THREE.Shape(arch), 24).rotateY(Math.PI / 2),
    new THREE.MeshStandardMaterial({map: stoneTexture(3), roughness: 0.95}),
  );
  face.position.x = F + 0.003;
  root.add(face);
  const onFace = (o: THREE.Object3D, y: number, z: number, out = 0) => {
    o.position.set(F + out, y, z);
    root.add(o);
    return o;
  };

  // The door: a stone surround, a timber frame, the dark beyond, and the
  // door itself, hinged on its edge to swing inward.
  const R = 0.19;
  const Y = R + 0.025;
  onFace(new THREE.Mesh(new THREE.TorusGeometry(R + 0.04, 0.035, 8, 40).rotateY(Math.PI / 2), flat(0xb3a790, {roughness: 0.95})), Y, 0, 0.012);
  onFace(new THREE.Mesh(new THREE.TorusGeometry(R + 0.008, 0.014, 8, 40).rotateY(Math.PI / 2), timber), Y, 0, 0.018);
  onFace(new THREE.Mesh(new THREE.CircleGeometry(R, 40).rotateY(Math.PI / 2), flat(0x1a120b)), Y, 0, 0.006);
  const hinge = onFace(new THREE.Group(), Y, -R, 0.02);
  const plank = new THREE.MeshStandardMaterial({map: plankTexture(doorColour), roughness: 0.55});
  const edge = flat(new THREE.Color(doorColour).offsetHSL(0, 0, -0.18).getHex());
  const door = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.028, 40).rotateZ(Math.PI / 2), [edge, plank, plank]);
  door.position.z = R;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), flat(0xe0b84a, {metalness: 0.85, roughness: 0.25}));
  knob.position.set(0.022, 0, R);
  hinge.add(door, knob);
  // A stone step.
  const step = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.025, 24, 1, false, 0, Math.PI), flat(0xa89c86, {roughness: 1}));
  onFace(step, 0.012, 0, 0.0);

  // Round windows with a cross of mullions, glowing warm, each with a flower box.
  const flowers = [0xe24a4a, 0xf2c94c, 0xd96fd1, 0xffffff, 0xf28c28, 0x9b6ad6];
  const flowerMats = flowers.map((c) => flat(c, {roughness: 0.6}));
  const bloom = new THREE.SphereGeometry(1, 6, 5);
  const flower = (x: number, y: number, z: number, r = 0.02) => {
    const m = new THREE.Mesh(bloom, flowerMats[(Math.random() * flowerMats.length) | 0]);
    m.position.set(x, y, z);
    m.scale.setScalar(r);
    root.add(m);
  };
  for (const z of [0.47, -0.47]) {
    const wy = 0.25;
    onFace(new THREE.Mesh(new THREE.CircleGeometry(0.078, 28).rotateY(Math.PI / 2), flat(0xf3d58e, {emissive: 0x8a5a14, emissiveIntensity: 0.6, roughness: 0.3})), wy, z, 0.008);
    onFace(new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.013, 8, 28).rotateY(Math.PI / 2), timber), wy, z, 0.014);
    onFace(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.16, 0.012), timber), wy, z, 0.012);
    onFace(new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.16), timber), wy, z, 0.012);
    onFace(new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.035, 0.18), rustic), wy - 0.1, z, 0.025);
    for (let i = 0; i < 7; i++) flower(F + 0.03 + Math.random() * 0.02, wy - 0.075, z - 0.075 + i * 0.025, 0.016);
  }
  // A lantern by the door.
  onFace(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.045, 0.03), flat(0xffd27a, {emissive: 0xffb54a, emissiveIntensity: 0.8})), Y + 0.17, 0.27, 0.03);

  // The chimney, up through the turf, and a few shrubs and wildflowers on the bank.
  const chX = -0.2;
  const chZ = 0.42;
  const chY = surface(chX, chZ);
  const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.26, 12), new THREE.MeshStandardMaterial({map: stoneTexture(1), roughness: 0.95}));
  chimney.position.set(chX, chY + 0.07, chZ);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 12), flat(0x7d7366));
  cap.position.set(chX, chY + 0.21, chZ);
  const chimneyTop = new THREE.Object3D();
  chimneyTop.position.set(chX, chY + 0.24, chZ);
  root.add(chimney, cap, chimneyTop);
  const leaves = leafMat();
  for (const [x, z, r] of [[0.12, 0.82, 0.09], [0.15, -0.8, 0.1], [-0.05, 0.98, 0.08], [-0.6, -0.4, 0.11], [-0.75, 0.5, 0.1]] as const) {
    const c = clump(r, leaves, 0x3f6e2a, 0x6a9a3e);
    c.position.set(x, surface(x, z) + r * 0.3, z);
    root.add(c);
  }
  for (let i = 0; i < 40; i++) {
    const x = cx - 0.8 + Math.random() * (F - cx + 0.75);
    const z = (Math.random() * 2 - 1) * 1.1;
    const y = surface(x, z);
    if (y > 0.05 && x < F - 0.04) flower(x, y + 0.005, z, 0.014);
  }
  if (!garden) return {root, parts: {door: hinge, chimneyTop}};

  // The garden: stepping stones to the gate, flower beds either side,
  // vegetables on one side and a bench on the other.
  const G = F + 0.95; // fence line
  const stoneMat = flat(0xb5a88e, {roughness: 1});
  for (let x = F + 0.12; x < G - 0.05; x += 0.13) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.052, 0.015, 10), stoneMat);
    s.position.set(x, 0.007, (Math.random() - 0.5) * 0.04);
    s.scale.set(1, 1, 0.8 + Math.random() * 0.3);
    root.add(s);
  }
  for (let i = 0; i < 70; i++) {
    const side = i % 2 ? 1 : -1;
    flower(F + 0.1 + Math.random() * (G - F - 0.2), 0.025, side * (0.1 + Math.random() * 0.2), 0.02);
  }
  for (let i = 0; i < 12; i++) {
    const side = i % 2 ? 1 : -1;
    const b = clump(0.04, leaves, 0x3f6e2a, 0x6a9a3e);
    b.position.set(F + 0.12 + Math.random() * (G - F - 0.25), 0.02, side * (0.14 + Math.random() * 0.14));
    root.add(b);
  }
  const soil = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.02, 0.42), flat(0x5b4330, {roughness: 1}));
  soil.position.set(F + 0.5, 0.01, -0.62);
  root.add(soil);
  const cabbage = [flat(0x6fa64a, {roughness: 0.8}), flat(0x8fbf5a, {roughness: 0.8})];
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 6; i++) {
      const c = new THREE.Mesh(bloom, cabbage[(r + i) % 2]);
      c.position.set(F + 0.24 + i * 0.1, 0.035, -0.47 - r * 0.1);
      c.scale.set(0.034, 0.028, 0.034);
      root.add(c);
    }
  }
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.015, 0.26), rustic);
  seat.position.set(F + 0.12, 0.075, 0.62);
  root.add(seat);
  for (const z of [0.52, 0.72]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.015), rustic);
    leg.position.set(F + 0.12, 0.035, z);
    root.add(leg);
  }

  // A split-rail fence along the front, with a gate on the path.
  for (let z = -0.9; z <= 0.91; z += 0.18) {
    if (Math.abs(z) < 0.08) continue;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.03), rustic);
    post.position.set(G, 0.1, z);
    post.rotation.z = (Math.random() - 0.5) * 0.08;
    root.add(post);
  }
  for (const side of [1, -1]) {
    for (const y of [0.08, 0.15]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.018, 0.82), rustic);
      rail.position.set(G, y, side * 0.5);
      root.add(rail);
    }
    const gatepost = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.25, 0.036), rustic);
    gatepost.position.set(G, 0.125, side * 0.1);
    root.add(gatepost);
  }
  for (const y of [0.06, 0.16]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.016, 0.16), rustic);
    bar.position.set(G, y, 0);
    root.add(bar);
  }
  const brace = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.19), rustic);
  brace.position.set(G, 0.11, 0);
  brace.rotation.x = 0.6;
  root.add(brace);

  return {root, parts: {door: hinge, chimneyTop}};
}

/**
 * A hobbit: short, curly-haired, in a mustard waistcoat over a white shirt,
 * brown breeches and big bare feet. Jointed like person().
 */
export function hobbit(): Jointed {
  const j = person({shirt: 0xc08a2e, legs: 0x6b5233, hair: 0x5a3519, bare: true, short: true, skin: 0xeab896});
  const sleeve = flat(0xf3eee2, {roughness: 0.8});
  for (const arm of [j.parts.armL, j.parts.armR]) (arm.children[0] as THREE.Mesh).material = sleeve;
  const hair = flat(0x5a3519, {roughness: 1});
  const curl = new THREE.SphereGeometry(0.032, 8, 6);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    if (Math.cos(a) > 0.55) continue; // leave the face clear
    const c = new THREE.Mesh(curl, hair);
    c.position.set(Math.cos(a) * 0.082 - 0.01, 0.02 + (i % 3) * 0.022, Math.sin(a) * 0.082);
    j.parts.head.add(c);
  }
  for (const leg of [j.parts.legL, j.parts.legR]) {
    const foot = leg.children[1];
    foot.scale.set(1.6, 1.2, 1.5);
    foot.position.x += 0.03;
  }
  const brass = flat(0xd9b24a, {metalness: 0.8, roughness: 0.3});
  for (const y of [0.13, 0.2, 0.27]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 5), brass);
    b.position.set(0.092, y, 0);
    j.parts.hips.add(b);
  }
  return j;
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
