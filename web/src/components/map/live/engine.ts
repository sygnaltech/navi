/**
 * Client side of /explore3: New Zealand as a live 3D map with animated life.
 *
 * Terrain: 64 km chunks at five levels of detail over a 250 m heightmap
 * (map-bake/export_live.py), shaded in shaders.ts from data — no imagery.
 * Around it, an ocean and sky that run to the horizon, and islands too small
 * for the heightmap from their own finer data (islands.ts). On it, vignettes
 * (life/vignettes.ts): whales, dolphins, birds, volcanoes and people, each
 * with a synthesised soundscape heard while it is hovered.
 *
 * Pins, labels and popups are HTML laid over the canvas, shared with /explore
 * and /explore2.
 */
import * as THREE from 'three';
import {MapControls} from 'three/addons/controls/MapControls.js';

import {HEIGHT, RES, WIDTH, toPixel} from '../../../lib/map/grid';
import type {Place, ThemeId} from '../../../data/map-places';
import type {MapPayload} from '../../../lib/map/places';
import {chipsHtml, esc, niceDistance, popupHtml, svg} from '../ui';
import {islandGroups, loadIslands, prepareTerrain, type IslandGroup} from './islands';
import {oceanFragment, oceanVertex, skyFragment, skyVertex, terrainFragment, terrainVertex} from './shaders';
import {Soundscape} from './life/audio';
import {Particles} from './life/particles';
import {LIFE, createVignette, type LifeWorld, type Vignette} from './life/vignettes';
import {Tour, type TourStop} from './tour';
import {initialLang, rememberLang} from './tour-langs';
import {mountLangMenu} from './lang-menu';

const KM = RES / 1000;
const W_KM = WIDTH * KM;
const H_KM = HEIGHT * KM;
const HASH: Record<ThemeId, string> = {nz: '#new-zealand', me: '#middle-earth'};
const DATA = '/map3d/live';
const CHUNK = 64;
/** Camera distance (km) at which every scene's size is the same whatever its `grow`. */
const LIFE_REF = 4.5;

/** Lat/lon -> world kilometres (x east, z south), relative to the map centre. */
function toWorld(lat: number, lon: number) {
  const [x, y] = toPixel(lat, lon);
  return {x: x * KM - W_KM / 2, z: y * KM - H_KM / 2};
}

const LOOK = {
  nz: {horizon: [0.66, 0.79, 0.93], zenith: [0.17, 0.39, 0.74]},
  me: {horizon: [0.21, 0.14, 0.07], zenith: [0.1, 0.06, 0.03]},
};

// ── data ─────────────────────────────────────────────────────────────────

async function loadPixels(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  // No premultiplication or colour management: these pixels are data.
  const bmp = await createImageBitmap(await res.blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true})!;
  ctx.drawImage(bmp, 0, 0);
  const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  bmp.close();
  return {w: canvas.width, h: canvas.height, px};
}

/** Box-filter mip chain of a float image, as half floats. */
function halfMips(data: Float32Array, w: number, h: number) {
  const levels: {data: Uint16Array; width: number; height: number}[] = [];
  const toHalf = (a: Float32Array) => {
    const out = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = THREE.DataUtils.toHalfFloat(a[i]);
    return out;
  };
  levels.push({data: toHalf(data), width: w, height: h});
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const out = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      const y0 = Math.min(h - 1, y * 2);
      const y1 = Math.min(h - 1, y * 2 + 1);
      for (let x = 0; x < nw; x++) {
        const x0 = Math.min(w - 1, x * 2);
        const x1 = Math.min(w - 1, x * 2 + 1);
        out[y * nw + x] = (data[y0 * w + x0] + data[y0 * w + x1] + data[y1 * w + x0] + data[y1 * w + x1]) * 0.25;
      }
    }
    levels.push({data: toHalf(out), width: nw, height: nh});
    data = out;
    w = nw;
    h = nh;
  }
  return levels;
}

async function loadTerrain(maxAniso: number, small: boolean, islands: IslandGroup[]) {
  const [hm, cv, ex, sky] = await Promise.all([
    loadPixels(`${DATA}/${small ? 'height-lo' : 'height'}.webp`),
    loadPixels(`${DATA}/cover.webp`),
    loadPixels(`${DATA}/extra.webp`),
    loadPixels(`${DATA}/sky.webp`),
  ]);
  const {w, h} = hm;
  // Rows are flipped on the way in: images run north to south, textures
  // (and the shaders' v) run south to north.
  const heights = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w;
    const dst = y * w;
    for (let x = 0; x < w; x++) {
      const s = (src + x) * 4;
      heights[dst + x] = hm.px[s] * 256 + hm.px[s + 1] - 8000;
    }
  }
  prepareTerrain(islands, heights, w, h);
  const cw = cv.w;
  const ch = cv.h;
  const cover = new Uint8Array(cw * ch * 4);
  const extra = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const src = (ch - 1 - y) * cw;
    const dst = y * cw;
    for (let x = 0; x < cw; x++) {
      const s = (src + x) * 4;
      const d = (dst + x) * 4;
      cover[d] = cv.px[s];
      cover[d + 1] = cv.px[s + 1];
      cover[d + 2] = cv.px[s + 2];
      cover[d + 3] = sky.px[s];
      extra[d] = ex.px[s];
      extra[d + 1] = ex.px[s + 1];
      extra[d + 2] = ex.px[s + 2];
      extra[d + 3] = 255;
    }
  }

  // Half floats with a hand-built mip chain: WebGL cannot generate mipmaps
  // for float textures on most devices, and without them slopes shimmer.
  const heightTex = new THREE.DataTexture(null, w, h, THREE.RedFormat, THREE.HalfFloatType);
  heightTex.mipmaps = halfMips(heights, w, h) as unknown as typeof heightTex.mipmaps;
  heightTex.generateMipmaps = false;
  heightTex.minFilter = THREE.LinearMipmapLinearFilter;
  heightTex.magFilter = THREE.LinearFilter;
  heightTex.wrapS = heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.needsUpdate = true;

  const rgba = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, cw, ch, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = maxAniso;
    t.needsUpdate = true;
    return t;
  };

  /** Bilinear height in metres at world km. */
  const heightAt = (xKm: number, zKm: number) => {
    const fx = THREE.MathUtils.clamp(((xKm + W_KM / 2) / W_KM) * w - 0.5, 0, w - 1.001);
    const fy = THREE.MathUtils.clamp((1 - (zKm + H_KM / 2) / H_KM) * h - 0.5, 0, h - 1.001);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const i = y0 * w + x0;
    const a = heights[i] + (heights[i + 1] - heights[i]) * tx;
    const b = heights[i + w] + (heights[i + w + 1] - heights[i + w]) * tx;
    return a + (b - a) * ty;
  };
  const isLake = (xKm: number, zKm: number) => {
    const x = Math.round(((xKm + W_KM / 2) / W_KM) * cw - 0.5);
    const y = Math.round((1 - (zKm + H_KM / 2) / H_KM) * ch - 0.5);
    if (x < 0 || y < 0 || x >= cw || y >= ch) return false;
    return cover[(y * cw + x) * 4] > 128;
  };

  return {w, h, cellM: (W_KM * 1000) / w, heightTex, coverTex: rgba(cover), extraTex: rgba(extra), heightAt, isLake};
}

// ── terrain chunks ───────────────────────────────────────────────────────

/**
 * A square grid of `segs` x `segs` cells over one chunk, plus a skirt around
 * its edge that drops below the surface to hide cracks between chunks drawn
 * at different levels of detail.
 */
function chunkGeometry(segs: number, lod: number) {
  const n = segs + 1;
  const pos: number[] = [];
  const skirt: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      pos.push((i / segs) * CHUNK, 0, (j / segs) * CHUNK);
      skirt.push(0);
    }
  }
  for (let j = 0; j < segs; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  // Skirt: a second ring of the edge vertices, dropped in the shader.
  const ring: number[] = [];
  for (let i = 0; i < segs; i++) ring.push(i);
  for (let j = 0; j < segs; j++) ring.push(j * n + segs);
  for (let i = segs; i > 0; i--) ring.push(segs * n + i);
  for (let j = segs; j > 0; j--) ring.push(j * n);
  const base = pos.length / 3;
  for (const v of ring) {
    pos.push(pos[v * 3], 0, pos[v * 3 + 2]);
    skirt.push(1);
  }
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const a2 = base + k;
    const b2 = base + ((k + 1) % ring.length);
    idx.push(a, b, a2, b, b2, a2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSkirt', new THREE.Float32BufferAttribute(skirt, 1));
  g.setAttribute('aLod', new THREE.Float32BufferAttribute(new Array(skirt.length).fill(lod), 1));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, 8, CHUNK / 2), CHUNK * 0.85);
  return g;
}

// ── the map ──────────────────────────────────────────────────────────────

export async function mountLiveMap(root: HTMLElement) {
  const data: MapPayload = JSON.parse(root.querySelector<HTMLScriptElement>('[data-explorer-data]')!.textContent!);
  const stage = root.querySelector<HTMLElement>('.nzx-stage')!;
  const mapEl = root.querySelector<HTMLElement>('[data-map]')!;
  const pinLayer = root.querySelector<HTMLElement>('[data-pins]')!;
  const chips = root.querySelector<HTMLElement>('[data-chips]')!;
  const loading = root.querySelector<HTMLElement>('[data-loading]')!;
  const scaleBar = root.querySelector<HTMLElement>('[data-scale-bar]')!;
  const scaleText = root.querySelector<HTMLElement>('[data-scale-text]')!;
  const compass = root.querySelector<SVGElement>('[data-compass]')!;
  const card = root.querySelector<HTMLElement>('[data-life-card]')!;
  const soundBtn = root.querySelector<HTMLButtonElement>('[data-sound]')!;

  let theme: ThemeId = location.hash === HASH.me ? 'me' : 'nz';
  root.dataset.theme = theme;
  const hidden: Record<ThemeId, Set<string>> = {nz: new Set(), me: new Set()};

  // ── renderer ───────────────────────────────────────────────────────────
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: 'high-performance'});
  } catch {
    loading.innerHTML = '<span>This 3D map needs WebGL 2, which this browser does not provide. <a href="/explore">Open the 2D map</a>.</span>';
    return;
  }
  let pixelRatio = Math.min(window.devicePixelRatio, 1.5);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // The terrain, sea and sky grade themselves; this is for the 3D models.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  mapEl.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 80000);

  const small = window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  let terrain: Awaited<ReturnType<typeof loadTerrain>>;
  const islandList = await islandGroups();
  try {
    terrain = await loadTerrain(renderer.capabilities.getMaxAnisotropy(), small, islandList);
  } catch (err) {
    loading.innerHTML = '<span>The terrain data could not be loaded. <a href="/explore">Open the 2D map</a>.</span>';
    console.error(err);
    return;
  }

  const uniforms = {
    uHeight: {value: terrain.heightTex},
    uCover: {value: terrain.coverTex},
    uExtra: {value: terrain.extraTex},
    uSize: {value: new THREE.Vector2(W_KM, H_KM)},
    uTexel: {value: new THREE.Vector2(1 / terrain.w, 1 / terrain.h)},
    uCell: {value: terrain.cellM},
    uSun: {value: new THREE.Vector3()},
    uExag: {value: 3},
    uTheme: {value: theme === 'me' ? 1 : 0},
    uTime: {value: 0},
    uFogStart: {value: 2000},
    uHorizon: {value: new THREE.Vector3(...LOOK.nz.horizon)},
    uZenith: {value: new THREE.Vector3(...LOOK.nz.zenith)},
  };

  // ── terrain: chunks at five levels of detail ───────────────────────────
  const cellKm = terrain.cellM / 1000;
  // Down to half the data's cell (125 m) near the camera, where the fine
  // relief is raised in the geometry.
  const levels = [512, 256, 128, 64, 32, 16]
    .map((segs) => ({segs, spacing: CHUNK / segs}))
    .filter((l) => l.spacing >= cellKm / 2 - 1e-6)
    .map((l) => ({...l, geo: chunkGeometry(l.segs, Math.log2(l.spacing / cellKm))}));
  const terrainMat = new THREE.ShaderMaterial({vertexShader: terrainVertex, fragmentShader: terrainFragment, uniforms, side: THREE.DoubleSide});
  const chunks: {mesh: THREE.Mesh; cx: number; cz: number}[] = [];
  for (let z = 0; z < H_KM; z += CHUNK) {
    for (let x = 0; x < W_KM; x += CHUNK) {
      const mesh = new THREE.Mesh(levels[levels.length - 1].geo, terrainMat);
      mesh.position.set(x - W_KM / 2, 0, z - H_KM / 2);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      scene.add(mesh);
      chunks.push({mesh, cx: x - W_KM / 2 + CHUNK / 2, cz: z - H_KM / 2 + CHUNK / 2});
    }
  }
  function updateLod() {
    const cp = camera.position;
    for (const c of chunks) {
      const dx = Math.max(Math.abs(cp.x - c.cx) - CHUNK / 2, 0);
      const dz = Math.max(Math.abs(cp.z - c.cz) - CHUNK / 2, 0);
      const d = Math.hypot(dx, dz, cp.y);
      // Vertex spacing grows with distance: about 2.5 px per triangle edge.
      const want = d * 0.0032;
      let k = 0;
      while (k < levels.length - 1 && levels[k].spacing < want) k++;
      c.mesh.geometry = levels[k].geo;
    }
  }

  // The ocean beyond the data, and the sky above it — to the horizon.
  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(160000, 160000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({vertexShader: oceanVertex, fragmentShader: oceanFragment, uniforms, depthWrite: false}),
  );
  ocean.renderOrder = -1;
  ocean.frustumCulled = false;
  scene.add(ocean);

  // Islands the 250 m heightmap loses (the Poor Knights), from their own 15 m
  // data. Without them the map is only missing those islands, so a failure
  // here is logged rather than fatal.
  let islandHeight: (x: number, z: number) => number | null = () => null;
  try {
    const islands = await loadIslands(islandList, uniforms);
    scene.add(islands.group);
    islandHeight = islands.heightAt;
  } catch (err) {
    console.error(err);
  }
  /** Height in metres at world km: the islands where there are any, else the terrain. */
  const heightAt = (x: number, z: number) => islandHeight(x, z) ?? terrain.heightAt(x, z);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({vertexShader: skyVertex, fragmentShader: skyFragment, uniforms, side: THREE.BackSide, depthWrite: false, depthTest: false}),
  );
  sky.renderOrder = -2;
  sky.frustumCulled = false;
  scene.add(sky);

  // Light for the animated models, matched to the shader's sun and sky.
  const sunLight = new THREE.DirectionalLight(0xfff1dc, 2.6);
  const hemi = new THREE.HemisphereLight(0xb9d4f5, 0x5a5a48, 1.1);
  scene.add(sunLight, sunLight.target, hemi);

  // ── sun + relief ───────────────────────────────────────────────────────
  // 0 = morning (east), 0.5 = midday (north, high), 1 = evening (west).
  const sunInput = root.querySelector<HTMLInputElement>('[data-sun]')!;
  function setSun(t: number) {
    const az = THREE.MathUtils.degToRad(80 - 160 * t);
    const alt = THREE.MathUtils.degToRad(8 + 50 * Math.sin(Math.PI * t));
    uniforms.uSun.value.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)).normalize();
    sunLight.position.copy(uniforms.uSun.value).multiplyScalar(1000);
    sunLight.intensity = 0.4 + 2.4 * Math.min(1, uniforms.uSun.value.y * 2.2);
  }
  setSun(Number(sunInput.value));
  sunInput.addEventListener('input', () => setSun(Number(sunInput.value)));

  const exagInput = root.querySelector<HTMLInputElement>('[data-exag]')!;
  const exagOut = root.querySelector<HTMLElement>('[data-exag-out]')!;
  const setExag = () => {
    uniforms.uExag.value = Number(exagInput.value);
    exagOut.textContent = `${Number(exagInput.value).toFixed(1)}×`;
  };
  setExag();
  exagInput.addEventListener('input', setExag);

  // ── camera + controls ──────────────────────────────────────────────────
  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = false;
  controls.minDistance = 4;
  controls.maxDistance = 3400;
  controls.maxPolarAngle = 1.3;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.1;

  const HOME = toWorld(-41.0, 172.9);
  const home = {target: new THREE.Vector3(HOME.x, 0, HOME.z + 80), distance: 2000, polar: 0.78, azimuth: 0};

  const spherical = new THREE.Spherical();
  type View = {target: THREE.Vector3; distance: number; polar: number; azimuth: number};
  function setView(v: View) {
    controls.target.copy(v.target);
    spherical.set(v.distance, v.polar, v.azimuth);
    camera.position.setFromSpherical(spherical).add(v.target);
    camera.lookAt(v.target);
    controls.update();
  }
  function currentView(): View {
    spherical.setFromVector3(camera.position.clone().sub(controls.target));
    return {target: controls.target.clone(), distance: spherical.radius, polar: spherical.phi, azimuth: spherical.theta};
  }

  let anim: {from: View; to: View; t0: number; ms: number; lift: number} | null = null;
  /** The tour's current close shot: push in low, then circle the subject. */
  let cine: {
    stop: TourStop;
    place: THREE.Vector3;
    t0: number;
    ms: number;
    from: View | null;
    held: number;
    /** The orbit chosen for this shot (planOrbit): a turn added over the push-in, and which way to circle. */
    off: number;
    sign: number;
    planned: boolean;
    /** The smoothed tilt limit that keeps the subject in sight over the land. */
    cap: number;
  } | null = null;
  const follow = new THREE.Vector3();
  /** Fly to a view. Long hops arc up and over, like a plane, not a pan. */
  function animateTo(to: Partial<View>, ms = 1100) {
    const from = currentView();
    const target = {...from, ...to, target: to.target ?? from.target};
    let d = target.azimuth - from.azimuth;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    target.azimuth = from.azimuth + d;
    const hop = from.target.distanceTo(target.target);
    const high = Math.max(from.distance, target.distance);
    const lift = hop > high * 0.6 ? Math.log(Math.min(hop * 1.1, controls.maxDistance) / high) : 0;
    anim = {from, to: target, t0: performance.now(), ms, lift: Math.max(0, lift)};
  }
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  // The view's centre may go to the edge of the data and no further: the
  // map can be dragged half off screen in any direction, into open ocean.
  const LIMIT_X = W_KM / 2;
  const LIMIT_Z = H_KM / 2;
  controls.addEventListener('change', () => {
    const t = controls.target;
    const cx = THREE.MathUtils.clamp(t.x, -LIMIT_X, LIMIT_X);
    const cz = THREE.MathUtils.clamp(t.z, -LIMIT_Z, LIMIT_Z);
    if (cx !== t.x || cz !== t.z) {
      camera.position.x += cx - t.x;
      camera.position.z += cz - t.z;
      t.set(cx, 0, cz);
    }
  });

  setView(home);
  // Dev only: lets the view be driven from the console to check scenes.
  if (import.meta.env.DEV) {
    (window as unknown as {__live: unknown}).__live = {
      view: (lat: number, lon: number, distance: number, polar = 0.9, azimuth = 0) => {
        const w = toWorld(lat, lon);
        setView({target: new THREE.Vector3(w.x, 0, w.z), distance, polar, azimuth});
      },
      scenes: () => [...lifeScreen].map(([v, s]) => ({id: v.info.id, ...s})),
      /** The camera's height over the ground (km), and whether it sees its target over the land. */
      cam: () => {
        const v = currentView();
        return {above: +(camera.position.y - groundY(camera.position.x, camera.position.z)).toFixed(3), sees: sightClear(camera.position, controls.target, v.distance), polar: +v.polar.toFixed(3), dist: +v.distance.toFixed(2)};
      },
    };
  }

  root.querySelector('[data-zoom-in]')!.addEventListener('click', () => animateTo({distance: currentView().distance * 0.55}, 600));
  root.querySelector('[data-zoom-out]')!.addEventListener('click', () => animateTo({distance: Math.min(controls.maxDistance, currentView().distance / 0.55)}, 600));
  root.querySelector('[data-zoom-home]')!.addEventListener('click', () => animateTo(home));
  const tiltBtn = root.querySelector<HTMLButtonElement>('[data-tilt]')!;
  tiltBtn.addEventListener('click', () => {
    const flat = currentView().polar < 0.2;
    animateTo({polar: flat ? 0.95 : 0.001}, 900);
  });
  compass.addEventListener('click', () => animateTo({azimuth: 0}, 800));

  // ── wheel: scroll the page; Ctrl/⌘ + wheel (or a pinch) zooms ─────────
  const hint = root.querySelector<HTMLElement>('[data-wheel-hint]')!;
  hint.querySelector('[data-key]')!.textContent = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  let hintTimer = 0;
  stage.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        hint.classList.remove('is-visible');
        return;
      }
      if (e.target !== renderer.domElement && !pinLayer.contains(e.target as Node)) return;
      e.stopPropagation();
      hint.classList.add('is-visible');
      window.clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => hint.classList.remove('is-visible'), 1400);
    },
    {capture: true, passive: true},
  );

  // ── pins, labels, popup ────────────────────────────────────────────────
  type Pin = {place: Place; el: HTMLElement; pos: THREE.Vector3; half: number};
  const pins: Pin[] = [];
  const catOf = (t: ThemeId, id: string) => data.categories[t].find((c) => c.id === id)!;

  for (const p of data.places) {
    const region = p.category === 'region';
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `nzx-pin nzx-pin--${p.theme}${region ? ' nzx-pin--region' : ''} x3-pin`;
    el.style.width = el.style.height = region ? '14px' : '32px';
    el.title = p.name;
    el.innerHTML = `<span class="nzx-pin__dot" data-cat="${esc(p.category)}">${region ? '' : svg(catOf(p.theme, p.category).icon)}</span><span class="nzx-pin__label">${esc(p.name)}</span>`;
    el.addEventListener('click', () => openPopup(pin));
    const w = toWorld(p.lat, p.lon);
    const pin: Pin = {place: p, el, pos: new THREE.Vector3(w.x, 0, w.z), half: region ? 7 : 16};
    pins.push(pin);
    pinLayer.append(el);
  }

  type Label = {el: HTMLElement; pos: THREE.Vector3; theme: ThemeId};
  const labels: Label[] = [];
  for (const t of ['nz', 'me'] as ThemeId[]) {
    for (const lab of data.labels[t]) {
      const el = document.createElement('div');
      el.className = `nzx-label nzx-label--${lab.kind} nzx-label--${t} x3-label`;
      el.innerHTML = `<span class="nzx-label__in" style="--rot:${lab.rotate ?? 0}deg"><span class="nzx-label__text">${esc(lab.text)}</span>${
        lab.sub ? `<span class="nzx-label__sub">${esc(lab.sub)}</span>` : ''
      }</span>`;
      const w = toWorld(lab.lat, lab.lon);
      labels.push({el, pos: new THREE.Vector3(w.x, 0, w.z), theme: t});
      pinLayer.prepend(el);
    }
  }

  const popup = document.createElement('div');
  popup.className = 'nzx-popup x3-popup';
  popup.hidden = true;
  popup.innerHTML = `<div class="leaflet-popup-content-wrapper"><div class="leaflet-popup-content"></div></div>
    <div class="leaflet-popup-tip-container"><div class="leaflet-popup-tip"></div></div>
    <button type="button" class="leaflet-popup-close-button" aria-label="Close">×</button>`;
  pinLayer.append(popup);
  let openPin: Pin | null = null;
  function openPopup(pin: Pin) {
    openPin = pin;
    popup.className = `nzx-popup nzx-popup--${pin.place.theme} x3-popup`;
    popup.querySelector('.leaflet-popup-content')!.innerHTML = popupHtml(pin.place, catOf(pin.place.theme, pin.place.category), data.areaNames);
    popup.hidden = false;
    pins.forEach((p) => p.el.classList.toggle('is-active', p === pin));
  }
  function closePopup() {
    openPin = null;
    popup.hidden = true;
    pins.forEach((p) => p.el.classList.remove('is-active'));
  }
  popup.querySelector('.leaflet-popup-close-button')!.addEventListener('click', closePopup);

  // ── chips + theme ──────────────────────────────────────────────────────
  function renderChips() {
    chips.innerHTML = chipsHtml(data.categories[theme], data.places.filter((p) => p.theme === theme), hidden[theme]);
  }
  chips.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.nzx-chip');
    if (!btn) return;
    const id = btn.dataset.cat!;
    if (hidden[theme].has(id)) hidden[theme].delete(id);
    else hidden[theme].add(id);
    if (openPin && hidden[theme].has(openPin.place.category)) closePopup();
    renderChips();
  });

  const tabs = root.querySelectorAll<HTMLButtonElement>('[data-theme-tab]');
  let themeFrom = uniforms.uTheme.value;
  let themeT0 = 0;
  /** Set once the tour exists: each map has its own tour. */
  let onThemeChange: ((next: ThemeId) => void) | null = null;
  function setTheme(next: ThemeId, initial = false) {
    theme = next;
    onThemeChange?.(next);
    root.dataset.theme = next;
    tabs.forEach((t) => {
      const on = t.dataset.themeTab === next;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    closePopup();
    setHover(null);
    renderChips();
    themeFrom = uniforms.uTheme.value;
    themeT0 = performance.now();
    if (!initial) history.replaceState(null, '', HASH[next]);
  }
  tabs.forEach((t) => t.addEventListener('click', () => setTheme(t.dataset.themeTab as ThemeId)));

  // ── life ───────────────────────────────────────────────────────────────
  const sound = new Soundscape();
  sound.enabled = localStorage.getItem('nzx-sound') !== 'off';
  const world: LifeWorld = {
    height: heightAt,
    isLake: terrain.isLake,
    toWorld,
    get exag() {
      return uniforms.uExag.value;
    },
    sound,
    view() {
      const v = currentView();
      return {polar: v.polar, azimuth: v.azimuth};
    },
  };
  const life: Vignette[] = LIFE.map((info) => createVignette(info, world));
  life.forEach((v) => {
    v.group.visible = false;
    scene.add(v.group);
  });

  let hovered: Vignette | null = null;
  let pinned: Vignette | null = null; // tapped on touch screens
  let featured: Vignette | null = null; // shown by the tour
  function renderCard(v: Vignette) {
    const needsTap = sound.enabled && !sound.ready;
    card.innerHTML = `<span class="x3-card__what">${esc(v.info.what)}</span><span class="x3-card__name">${esc(v.info.name)}</span><span class="x3-card__blurb">${esc(v.info.blurb)}</span>${
      !sound.enabled ? '<span class="x3-card__sound">Sound is off</span>' : needsTap ? '<span class="x3-card__sound">Click the map once to hear it</span>' : '<span class="x3-card__sound is-on">Listening…</span>'
    }`;
  }
  function setHover(v: Vignette | null) {
    if (v === hovered) return;
    hovered = v;
    mapEl.classList.toggle('is-over-life', !!v && v !== featured);
    if (v) {
      renderCard(v);
      // On the tour the caption tells the story; keep the shot clear.
      card.hidden = v === featured;
      // Under the tour's narration, the scene's sounds play quietly.
      sound.play(v.info.id, v.info.beds, v === featured ? 0.6 : 1);
    } else {
      card.hidden = true;
      sound.stop();
    }
  }
  // Browsers allow sound only after a click, tap or key press on the page.
  const unlock = () => {
    sound.unlock();
    window.setTimeout(() => {
      if (hovered) {
        renderCard(hovered);
        sound.play(hovered.info.id, hovered.info.beds);
      }
    }, 60);
  };
  window.addEventListener('pointerdown', unlock, {capture: true});
  window.addEventListener('keydown', unlock, {capture: true});

  function renderSoundBtn() {
    soundBtn.setAttribute('aria-pressed', String(sound.enabled));
    soundBtn.setAttribute('aria-label', sound.enabled ? 'Turn sound off' : 'Turn sound on');
  }
  renderSoundBtn();
  soundBtn.addEventListener('click', () => {
    sound.enabled = !sound.enabled;
    localStorage.setItem('nzx-sound', sound.enabled ? 'on' : 'off');
    if (!sound.enabled) sound.stop();
    else if (hovered) sound.play(hovered.info.id, hovered.info.beds, hovered === featured ? 0.6 : 1);
    // Mute means everything, the tour's narration included.
    tour.setMuted(!sound.enabled);
    if (hovered) renderCard(hovered);
    renderSoundBtn();
  });

  // Hover: the nearest visible scene under the pointer.
  const pointer = {x: 0, y: 0, inside: false, buttons: 0};
  renderer.domElement.addEventListener('pointermove', (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    pointer.inside = true;
    pointer.buttons = e.buttons;
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    pointer.inside = false;
    if (!pinned) setHover(null);
  });

  // A click on the map (not a drag): close the popup; on touch, toggle a scene.
  let down: {x: number; y: number} | null = null;
  renderer.domElement.addEventListener('pointerdown', (e) => (down = {x: e.clientX, y: e.clientY}));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      closePopup();
      if (e.pointerType !== 'mouse') {
        const r = renderer.domElement.getBoundingClientRect();
        const hit = pick(e.clientX - r.left, e.clientY - r.top);
        pinned = hit && hit !== pinned ? hit : null;
        setHover(pinned);
      }
    }
    down = null;
  });

  setTheme(theme, true);

  // ── the narrated tour ──────────────────────────────────────────────────
  const tourEl = root.querySelector<HTMLElement>('[data-tour]')!;
  const q = <T extends HTMLElement>(sel: string) => tourEl.querySelector<T>(sel)!;
  const tour = new Tour(
    {
      flyTo(view, ms) {
        // A tour plays on its own map.
        if (theme !== tour.theme) setTheme(tour.theme);
        cine = null;
        const w = toWorld(view.lat, view.lon);
        animateTo({target: new THREE.Vector3(w.x, groundY(w.x, w.z), w.z), distance: view.distance, polar: view.polar, azimuth: view.azimuth}, ms);
      },
      shoot(stop, seconds) {
        const w = toWorld(stop.view.lat, stop.view.lon);
        cine = {stop, place: new THREE.Vector3(w.x, 0, w.z), t0: 0, ms: seconds * 1000, from: null, held: 0, off: 0, sign: 1, planned: false, cap: Infinity};
      },
      retime(seconds) {
        if (cine) cine.ms = seconds * 1000;
      },
      hold(on) {
        if (!cine) return;
        const now = performance.now();
        if (on && !cine.held) cine.held = now;
        else if (!on && cine.held) {
          // Pick the shot up from wherever the viewer left the camera.
          cine.t0 += now - cine.held;
          cine.from = null;
          cine.held = 0;
        }
      },
      feature(id) {
        featured = id ? (life.find((v) => v.info.id === id) ?? null) : null;
        if (!featured) setHover(null);
      },
      unlockAudio: unlock,
    },
    {
      root,
      play: q<HTMLButtonElement>('[data-tour-play]'),
      prev: q<HTMLButtonElement>('[data-tour-prev]'),
      next: q<HTMLButtonElement>('[data-tour-next]'),
      close: q<HTMLButtonElement>('[data-tour-close]'),
      title: q('[data-tour-title]'),
      text: q('[data-tour-text]'),
      count: q('[data-tour-count]'),
      dots: q('[data-tour-dots]'),
      startLabel: root.querySelector<HTMLElement>('[data-tour-start-label]'),
      startSub: root.querySelector<HTMLElement>('[data-tour-start-sub]'),
    },
    theme,
    initialLang(),
  );
  tour.setMuted(!sound.enabled);
  // Changing map loads that map's tour, ending one already running.
  onThemeChange = (next) => tour.setTour(next);
  // The narration language, beside the Play button.
  const langMenu = root.querySelector<HTMLElement>('[data-tour-lang]');
  if (langMenu) {
    mountLangMenu(langMenu, initialLang(), (code) => {
      rememberLang(code);
      tour.setLang(code);
    });
  }
  // The header's big Play button: bring the map into view and start.
  root.querySelector('[data-tour-start]')?.addEventListener('click', () => {
    stage.scrollIntoView({behavior: 'smooth', block: 'start'});
    tour.play();
  });
  // Taking hold of the map pauses the tour; Play picks it up again.
  renderer.domElement.addEventListener('pointerdown', () => tour.pause());

  // ── resize ─────────────────────────────────────────────────────────────
  function resize() {
    const w = mapEl.clientWidth;
    const h = mapEl.clientHeight;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = `${w}px`;
    renderer.domElement.style.height = `${h}px`;
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(mapEl);
  resize();

  // ── frame ──────────────────────────────────────────────────────────────
  const v3 = new THREE.Vector3();
  function project(world: THREE.Vector3, out: {x: number; y: number}) {
    v3.copy(world).project(camera);
    out.x = (v3.x * 0.5 + 0.5) * mapEl.clientWidth;
    out.y = (-v3.y * 0.5 + 0.5) * mapEl.clientHeight;
    return v3.z < 1 && v3.x > -1.2 && v3.x < 1.2 && v3.y > -1.2 && v3.y < 1.2;
  }
  const scr = {x: 0, y: 0};
  const lifeScreen = new Map<Vignette, {x: number; y: number; r: number}>();

  function pxPerKm(dist: number) {
    return mapEl.clientHeight / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  }

  function pick(x: number, y: number) {
    let best: Vignette | null = null;
    let bestD = Infinity;
    for (const [v, s] of lifeScreen) {
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < s.r && d < bestD) {
        best = v;
        bestD = d;
      }
    }
    return best;
  }

  function updateLife(dt: number, t: number) {
    lifeScreen.clear();
    const shown: {x: number; y: number}[] = [];
    const order = [...life].sort((a, b) => (a === featured ? -1 : b === featured ? 1 : a.info.priority - b.info.priority));
    for (const v of order) {
      const dist = camera.position.distanceTo(v.group.position.set(v.anchor.x, v.baseY, v.anchor.z));
      const star = v === featured;
      let ok = star || (v.info.theme === theme && uniforms.uTheme.value === (theme === 'me' ? 1 : 0));
      if (ok && !star && v.info.maxDistance && dist > v.info.maxDistance) ok = false;
      if (ok) {
        v3.set(v.anchor.x, v.baseY, v.anchor.z);
        ok = project(v3, scr);
      }
      // Keep scenes apart on screen; the more important one wins.
      if (ok && !star && shown.some((p) => Math.hypot(p.x - scr.x, p.y - scr.y) < 64)) ok = false;
      v.group.visible = ok;
      if (!ok) {
        if (hovered === v && pinned !== v) setHover(null);
        continue;
      }
      shown.push({x: scr.x, y: scr.y});
      // About 40 px per unit, growing a little as you zoom in; landmarks keep
      // more of their size against the land (LifeInfo.grow).
      const grow = v.info.grow ?? 0.92;
      const s = 0.075 * LIFE_REF ** 0.92 * (dist / LIFE_REF) ** grow * v.info.size;
      v.layout(s);
      v.update(Math.min(dt, 0.1), t);
      const f = v.focus();
      project(f, scr);
      lifeScreen.set(v, {x: scr.x, y: scr.y, r: Math.max(26, s * pxPerKm(dist) * 0.75)});
    }
    if (featured) setHover(featured);
    else if (!pinned) {
      const hit = pointer.inside && !pointer.buttons ? pick(pointer.x, pointer.y) : null;
      setHover(hit);
    }
    // Audio starts asynchronously after the first click: if the scene asked
    // for its sound before the browser was ready, start it now.
    if (hovered && sound.enabled && sound.ready && !sound.isPlaying(hovered.info.id)) {
      sound.play(hovered.info.id, hovered.info.beds, hovered === featured ? 0.6 : 1);
      if (!card.hidden) renderCard(hovered);
    }
    if (hovered) {
      const s = lifeScreen.get(hovered);
      if (s) {
        const w = mapEl.clientWidth;
        const left = Math.min(Math.max(s.x, 150), w - 150);
        card.style.transform = `translate3d(${left}px, ${s.y - s.r * 0.6}px, 0) translate(-50%, -100%)`;
      }
    }
  }

  function overlays() {
    const exag = uniforms.uExag.value;
    const dist = camera.position.distanceTo(controls.target);
    mapEl.dataset.zoom = dist > 1500 ? 'far' : dist > 650 ? 'mid' : 'near';
    mapEl.style.setProperty('--zs', String(THREE.MathUtils.clamp(1300 / dist, 0.65, 2.6)));

    for (const pin of pins) {
      const show = pin.place.theme === theme && !hidden[theme].has(pin.place.category);
      if (show) pin.pos.y = (Math.max(heightAt(pin.pos.x, pin.pos.z), 0) * exag) / 1000 + 0.2;
      const vis = show && project(pin.pos, scr);
      pin.el.style.display = vis ? '' : 'none';
      if (vis) pin.el.style.transform = `translate3d(${scr.x - pin.half}px, ${scr.y - pin.half}px, 0)`;
      if (pin === openPin) {
        popup.hidden = !vis;
        if (vis) popup.style.transform = `translate3d(${scr.x}px, ${scr.y - pin.half - 6}px, 0) translate(-50%, -100%)`;
      }
    }
    for (const lab of labels) {
      const vis = lab.theme === theme && project(lab.pos, scr);
      lab.el.style.display = vis ? '' : 'none';
      if (vis) lab.el.style.transform = `translate3d(${scr.x}px, ${scr.y}px, 0)`;
    }

    const kmPerPx = 1 / pxPerKm(dist);
    const metres = niceDistance(kmPerPx * 1000 * 110);
    scaleBar.style.width = `${metres / (kmPerPx * 1000)}px`;
    scaleText.textContent = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
    compass.style.transform = `rotate(${THREE.MathUtils.radToDeg(controls.getAzimuthalAngle())}deg)`;
    tiltBtn.setAttribute('aria-pressed', String(currentView().polar > 0.2));
  }

  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(stage);

  // Keep the frame rate up on slower machines by rendering fewer pixels.
  let slow = 0;
  let fast = 0;
  function adapt(dt: number) {
    if (dt > 0.034) slow++;
    else if (dt < 0.018) fast++;
    if (slow > 40 && pixelRatio > 0.75) {
      pixelRatio = Math.max(0.75, pixelRatio - 0.25);
      renderer.setPixelRatio(pixelRatio);
      resize();
      slow = fast = 0;
    } else if (fast > 240 && pixelRatio < Math.min(window.devicePixelRatio, 1.5)) {
      pixelRatio = Math.min(Math.min(window.devicePixelRatio, 1.5), pixelRatio + 0.25);
      renderer.setPixelRatio(pixelRatio);
      resize();
      slow = fast = 0;
    }
  }

  /**
   * The tour's close shot, like a film crew's: over the first third it pushes
   * in from the establishing shot and drops low toward the horizon, then it
   * keeps creeping closer while it circles. With a featured animal, the
   * camera keeps it framed, gently, the way a wildlife camera follows.
   */
  /** World y of the ground or sea surface at world km. */
  function groundY(x: number, z: number) {
    return (Math.max(heightAt(x, z), 0) * uniforms.uExag.value) / 1000;
  }

  // ── keeping the subject in sight over the land ─────────────────────────
  const eye = new THREE.Vector3();
  const sph = new THREE.Spherical();
  /** Whether a camera at `cam` sees the subject at `target` over the land, with some air to spare. */
  function sightClear(cam: THREE.Vector3, target: THREE.Vector3, distance: number) {
    const air = Math.max(0.2, distance * 0.035);
    // Aim a little above the ground, where the subject stands or flies, and
    // stop short of it.
    const ty = target.y + distance * 0.02;
    for (let i = 0; i <= 24; i++) {
      const u = (i / 24) * 0.92;
      const x = cam.x + (target.x - cam.x) * u;
      const y = cam.y + (ty - cam.y) * u;
      const z = cam.z + (target.z - cam.z) * u;
      if (groundY(x, z) + air * (1 - u) > y) return false;
    }
    return true;
  }
  /**
   * The tilt nearest the one asked for at which the camera sees its target:
   * where a ridge is in the way the camera rises (looks down more steeply)
   * until it can see over it.
   */
  function clearPolar(target: THREE.Vector3, distance: number, polar: number, azimuth: number) {
    for (let p = polar; p > 0.25; p -= 0.03) {
      sph.set(distance, p, azimuth);
      if (sightClear(eye.setFromSpherical(sph).add(target), target, distance)) return p;
    }
    return 0.25;
  }
  /**
   * Choose how to come in and circle: try turning the approach either way
   * and circling either way, and keep the one that has to climb least over
   * the land to keep the subject in sight. Down a fiord, that is along it;
   * behind a range, round its end rather than over the top.
   */
  function planOrbit(c: NonNullable<typeof cine>, goal: THREE.Vector3) {
    const at = new THREE.Vector3(goal.x, groundY(goal.x, goal.z), goal.z);
    let best = {off: 0, sign: 1, cost: Infinity};
    for (const sign of [1, -1]) {
      for (const off of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.2, -2.2, 2.8, -2.8]) {
        // A small preference for the authored shot, then for less climbing,
        // over the whole shot: the push-in as well as the circling.
        c.off = off;
        c.sign = sign;
        let cost = Math.abs(off) * 0.04 + (sign < 0 ? 0.02 : 0);
        for (let k = 0; k <= 10; k++) {
          const v = shotView(c, 0.08 + (k / 10) * 0.92, at);
          cost += v.polar - clearPolar(at, v.distance, v.polar, v.azimuth);
        }
        if (cost < best.cost) best = {off, sign, cost};
      }
    }
    c.off = best.off;
    c.sign = best.sign;
  }

  function shotView(c: NonNullable<typeof cine>, p: number, target: THREE.Vector3): View {
    const close = c.stop.close;
    const push = ease(Math.min(1, p / 0.38));
    return {
      target,
      distance: Math.exp(THREE.MathUtils.lerp(Math.log(c.from!.distance), Math.log(close.distance), push)) * (1 - 0.18 * p),
      polar: THREE.MathUtils.lerp(c.from!.polar, close.polar, push),
      azimuth: c.from!.azimuth + c.off * push + c.sign * close.orbit * (p * p * (3 - 2 * p)),
    };
  }

  function runShot(now: number, dt: number) {
    const c = cine!;
    const goal = featured ? featured.focus() : c.place;
    if (!c.from) {
      c.from = currentView();
      if (!c.t0) c.t0 = now;
      follow.copy(c.from.target);
      // Plan once per stop. Picked up after a pause, the shot starts from
      // wherever the viewer left the camera, so no further turn is added.
      if (!c.planned) planOrbit(c, goal);
      else c.off = 0;
      c.planned = true;
      c.cap = c.from.polar;
    }
    const p = THREE.MathUtils.clamp((now - c.t0) / c.ms, 0, 1);
    const push = ease(Math.min(1, p / 0.38));
    // Aim at the ground (or the sea) under the subject, not at sea level
    // inside a mountain.
    follow.lerp(v3.set(goal.x, groundY(goal.x, goal.z), goal.z), 1 - Math.exp(-dt * 1.6));
    const target = c.from.target.clone().lerp(follow, push);
    const view = shotView(c, p, target);
    // Never through a mountain, and never bouncing off one: find the tilt
    // that sees the subject now and over the next few seconds, then rise
    // toward it steadily and settle back slowly, so the camera crests a
    // range ahead of time and glides down the far side.
    const sees = clearPolar(target, view.distance, view.polar, view.azimuth);
    let need = sees;
    for (const ms of [700, 1400, 2400]) {
      const a = shotView(c, Math.min(1, p + ms / c.ms), target);
      need = Math.min(need, clearPolar(target, a.distance, a.polar, a.azimuth) + (view.polar - a.polar));
    }
    // Climb briskly if the view is blocked already, gently if only ahead.
    const rate = sees < c.cap ? 3 : need < c.cap ? 1.3 : 0.45;
    c.cap += (need - c.cap) * (1 - Math.exp(-dt * rate));
    view.polar = Math.min(view.polar, c.cap);
    setView(view);
    // A last resort, should the smoothing ever lag: not below the ground.
    const floor = groundY(camera.position.x, camera.position.z) + 0.15;
    if (camera.position.y < floor) {
      camera.position.y = floor;
      camera.lookAt(controls.target);
    }
  }

  const t0 = performance.now();
  let last = t0;
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) {
      last = now;
      return;
    }
    const dt = (now - last) / 1000;
    last = now;

    if (anim) {
      const k = Math.min(1, (now - anim.t0) / anim.ms);
      const e = ease(k);
      const {from, to} = anim;
      setView({
        target: from.target.clone().lerp(to.target, e),
        distance: Math.exp(THREE.MathUtils.lerp(Math.log(from.distance), Math.log(to.distance), e) + anim.lift * Math.sin(Math.PI * e)),
        polar: THREE.MathUtils.lerp(from.polar, to.polar, e),
        azimuth: THREE.MathUtils.lerp(from.azimuth, to.azimuth, e),
      });
      if (k >= 1) anim = null;
    } else if (cine && !cine.held && tour.playing) {
      runShot(now, dt);
    } else {
      controls.update();
    }

    // Near and far planes follow the camera, for depth precision up close.
    const dist = camera.position.distanceTo(controls.target);
    camera.near = Math.max(0.02, dist * 0.004);
    camera.far = 90000;
    camera.updateProjectionMatrix();
    sky.position.copy(camera.position);
    sky.scale.setScalar(60000);
    Particles.screen = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    uniforms.uFogStart.value = dist * 1.15;

    // Theme cross-fade.
    const goal = theme === 'me' ? 1 : 0;
    const tk = Math.min(1, (now - themeT0) / 900);
    uniforms.uTheme.value = tk >= 1 ? goal : THREE.MathUtils.lerp(themeFrom, goal, ease(tk));
    const k = uniforms.uTheme.value;
    uniforms.uHorizon.value.set(...(LOOK.nz.horizon.map((a, i) => a + (LOOK.me.horizon[i] - a) * k) as [number, number, number]));
    uniforms.uZenith.value.set(...(LOOK.nz.zenith.map((a, i) => a + (LOOK.me.zenith[i] - a) * k) as [number, number, number]));
    uniforms.uTime.value = (now - t0) / 1000;

    updateLod();
    updateLife(dt, uniforms.uTime.value);
    renderer.render(scene, camera);
    overlays();
    adapt(dt);
  }
  requestAnimationFrame(frame);
  loading.classList.add('is-done');
}
