/**
 * Client side of /explore2: New Zealand as a live WebGL terrain.
 *
 * Loads three small data images (map-bake/export3d.py) — elevation and
 * land-cover classes, never a photograph — builds a mesh displaced by the
 * elevation and lets terrain-shaders.ts paint every pixel. Pins, labels and
 * popups are HTML laid over the canvas and re-projected each frame, so they
 * share their look with the Leaflet map at /explore.
 *
 * Same NZTM grid and projection as /explore (lib/map/grid.ts), so a pin is at
 * the same spot on both maps.
 */
import * as THREE from 'three';
import {MapControls} from 'three/addons/controls/MapControls.js';

import {HEIGHT, RES, WIDTH, toPixel} from '../../lib/map/grid';
import type {Place, ThemeId} from '../../data/map-places';
import type {MapPayload} from '../../lib/map/places';
import {chipsHtml, esc, niceDistance, popupHtml, svg} from './ui';
import {fragmentShader, oceanFragmentShader, oceanVertexShader, vertexShader} from './terrain-shaders';

const KM = RES / 1000;
const W_KM = WIDTH * KM;
const H_KM = HEIGHT * KM;
const HASH: Record<ThemeId, string> = {nz: '#new-zealand', me: '#middle-earth'};

/** Lat/lon -> world kilometres (x east, z south), relative to the map centre. */
function toWorld(lat: number, lon: number) {
  const [x, y] = toPixel(lat, lon);
  return {x: x * KM - W_KM / 2, z: y * KM - H_KM / 2};
}

type Look = {sky: [number, number, number]; horizon: [number, number, number]; fog: [number, number, number]; fogDensity: number};
const LOOKS: Record<ThemeId, Look> = {
  nz: {sky: [0.3, 0.52, 0.82], horizon: [0.72, 0.82, 0.92], fog: [0.7, 0.79, 0.88], fogDensity: 0.00034},
  me: {sky: [0.16, 0.1, 0.05], horizon: [0.17, 0.11, 0.05], fog: [0.17, 0.11, 0.05], fogDensity: 0.00042},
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

/** Box-filter mip chain of a float image. */
function mipChain(data: Float32Array, w: number, h: number) {
  const levels = [{data, w, h}];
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
    levels.push({data: out, w: nw, h: nh});
    data = out;
    w = nw;
    h = nh;
  }
  return levels;
}

async function loadTerrain(maxAniso: number) {
  const [hm, cv, ex] = await Promise.all([
    loadPixels('/map3d/height.webp'),
    loadPixels('/map3d/cover.webp'),
    loadPixels('/map3d/extra.webp'),
  ]);
  const {w, h} = hm;
  const n = w * h;
  // Rows are flipped on the way in: the images run north to south, textures
  // (and the mesh's uv) run south to north.
  const heights = new Float32Array(n); // texture orientation, row 0 = south
  const cover = new Uint8Array(n * 4);
  const extra = new Uint8Array(n * 4);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w;
    const dst = y * w;
    for (let x = 0; x < w; x++) {
      const s = (src + x) * 4;
      const d = dst + x;
      heights[d] = hm.px[s] * 256 + hm.px[s + 1] - 8000;
      cover[d * 4] = cv.px[s];
      cover[d * 4 + 1] = cv.px[s + 1];
      cover[d * 4 + 2] = cv.px[s + 2];
      cover[d * 4 + 3] = hm.px[s + 2]; // land fraction rides in the height image's blue
      extra[d * 4] = ex.px[s];
      extra[d * 4 + 1] = ex.px[s + 1];
      extra[d * 4 + 2] = ex.px[s + 2];
      extra[d * 4 + 3] = 255;
    }
  }

  // Half-float heights with a hand-built mip chain: WebGL cannot generate
  // mipmaps for float textures without an extension many devices lack, and
  // without them distant slopes shimmer.
  const heightTex = new THREE.DataTexture(null, w, h, THREE.RedFormat, THREE.HalfFloatType);
  const levels = mipChain(heights, w, h).map((l) => {
    const half = new Uint16Array(l.data.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(l.data[i]);
    return {data: half, width: l.w, height: l.h};
  });
  // three uploads each {data, width, height} level of a DataTexture as-is.
  heightTex.mipmaps = levels as unknown as typeof heightTex.mipmaps;
  heightTex.generateMipmaps = false;
  heightTex.minFilter = THREE.LinearMipmapLinearFilter;
  heightTex.magFilter = THREE.LinearFilter;
  heightTex.needsUpdate = true;

  const rgba = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = maxAniso;
    t.needsUpdate = true;
    return t;
  };

  /** Elevation in metres at a full-resolution map pixel (for placing pins). */
  const sample = (px: number, py: number) => {
    const x = Math.min(w - 1, Math.max(0, Math.round(px / 2)));
    const y = Math.min(h - 1, Math.max(0, h - 1 - Math.round(py / 2)));
    return heights[y * w + x];
  };

  return {w, h, heightTex, coverTex: rgba(cover), extraTex: rgba(extra), sample};
}

// ── the map ──────────────────────────────────────────────────────────────

export async function mountTerrain(root: HTMLElement) {
  const data: MapPayload = JSON.parse(root.querySelector<HTMLScriptElement>('[data-explorer-data]')!.textContent!);
  const stage = root.querySelector<HTMLElement>('.nzx-stage')!;
  const mapEl = root.querySelector<HTMLElement>('[data-map]')!;
  const pinLayer = root.querySelector<HTMLElement>('[data-pins]')!;
  const chips = root.querySelector<HTMLElement>('[data-chips]')!;
  const loading = root.querySelector<HTMLElement>('[data-loading]')!;
  const scaleBar = root.querySelector<HTMLElement>('[data-scale-bar]')!;
  const scaleText = root.querySelector<HTMLElement>('[data-scale-text]')!;
  const compass = root.querySelector<SVGElement>('[data-compass]')!;

  let theme: ThemeId = location.hash === HASH.me ? 'me' : 'nz';
  root.dataset.theme = theme;
  const hidden: Record<ThemeId, Set<string>> = {nz: new Set(), me: new Set()};

  // ── renderer ───────────────────────────────────────────────────────────
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
  } catch {
    loading.innerHTML = '<span>This 3D map needs WebGL 2, which this browser does not provide. <a href="/explore">Open the 2D map</a>.</span>';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  mapEl.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 60000);

  let terrain: Awaited<ReturnType<typeof loadTerrain>>;
  try {
    terrain = await loadTerrain(renderer.capabilities.getMaxAnisotropy());
  } catch (err) {
    loading.innerHTML = '<span>The terrain data could not be loaded. <a href="/explore">Open the 2D map</a>.</span>';
    console.error(err);
    return;
  }

  // ── terrain mesh ───────────────────────────────────────────────────────
  // One vertex per kilometre on desktop (1.8 M); lighting does not depend on
  // it — normals come from the full 500 m heightmap per pixel.
  const coarse = window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const perKm = coarse ? 0.5 : 1;
  const geometry = new THREE.PlaneGeometry(W_KM, H_KM, Math.round(W_KM * perKm), Math.round(H_KM * perKm));
  geometry.rotateX(-Math.PI / 2); // plane's +y (north) becomes world -z

  const look = LOOKS[theme];
  const uniforms = {
    uHeight: {value: terrain.heightTex},
    uCover: {value: terrain.coverTex},
    uExtra: {value: terrain.extraTex},
    uTexel: {value: new THREE.Vector2(1 / terrain.w, 1 / terrain.h)},
    uSun: {value: new THREE.Vector3()},
    uExag: {value: 2.5},
    uTheme: {value: theme === 'me' ? 1 : 0},
    uTime: {value: 0},
    uFogColor: {value: new THREE.Vector3(...look.fog)},
    uFogDensity: {value: look.fogDensity},
    uSkyZenith: {value: new THREE.Vector3(...LOOKS.nz.sky)},
    uSkyHorizon: {value: new THREE.Vector3(...LOOKS.nz.horizon)},
  };
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true, // the data fades out at its edges into the ocean below
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; // vertices move in the shader
  scene.add(mesh);

  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(40000, 40000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      vertexShader: oceanVertexShader,
      fragmentShader: oceanFragmentShader,
      uniforms: {uTheme: uniforms.uTheme, uFogColor: uniforms.uFogColor, uFogDensity: uniforms.uFogDensity},
      depthWrite: false,
      depthTest: false,
    }),
  );
  ocean.renderOrder = -1;
  scene.add(ocean);

  // ── sun ────────────────────────────────────────────────────────────────
  // 0 = morning (east), 0.5 = midday (north, high), 1 = evening (west). The
  // default is a north-westerly afternoon light, the cartographer's classic.
  const sunInput = root.querySelector<HTMLInputElement>('[data-sun]')!;
  function setSun(t: number) {
    const az = THREE.MathUtils.degToRad(80 - 160 * t); // compass bearing, + = east of north
    const alt = THREE.MathUtils.degToRad(10 + 48 * Math.sin(Math.PI * t));
    uniforms.uSun.value.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)).normalize();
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
  controls.minDistance = 6;
  controls.maxDistance = 3600;
  controls.maxPolarAngle = 1.32;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.1;

  const HOME = toWorld(-41.3, 172.9);
  const home = {target: new THREE.Vector3(HOME.x, 0, HOME.z), distance: 2350, polar: 0.62, azimuth: 0};

  const spherical = new THREE.Spherical();
  function setView(v: {target: THREE.Vector3; distance: number; polar: number; azimuth: number}) {
    controls.target.copy(v.target);
    spherical.set(v.distance, v.polar, v.azimuth);
    camera.position.setFromSpherical(spherical).add(v.target);
    camera.lookAt(v.target);
    controls.update();
  }
  function currentView() {
    spherical.setFromVector3(camera.position.clone().sub(controls.target));
    return {target: controls.target.clone(), distance: spherical.radius, polar: spherical.phi, azimuth: spherical.theta};
  }

  let anim: {from: ReturnType<typeof currentView>; to: ReturnType<typeof currentView>; t0: number; ms: number} | null = null;
  function animateTo(to: Partial<ReturnType<typeof currentView>>, ms = 1100) {
    const from = currentView();
    const target = {...from, ...to, target: to.target ?? from.target};
    // Take the short way round.
    let d = target.azimuth - from.azimuth;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    target.azimuth = from.azimuth + d;
    anim = {from, to: target, t0: performance.now(), ms};
  }
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  // Keep the view over (or near) the map.
  const LIMIT_X = W_KM / 2 + 150;
  const LIMIT_Z = H_KM / 2 + 150;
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
      e.stopPropagation(); // captured on the stage: never reaches the controls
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

  // A click on the terrain itself (not a drag) closes the popup.
  let down: {x: number; y: number} | null = null;
  renderer.domElement.addEventListener('pointerdown', (e) => (down = {x: e.clientX, y: e.clientY}));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) closePopup();
    down = null;
  });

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
  function setTheme(next: ThemeId, initial = false) {
    theme = next;
    root.dataset.theme = next;
    tabs.forEach((t) => {
      const on = t.dataset.themeTab === next;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    closePopup();
    renderChips();
    themeFrom = uniforms.uTheme.value;
    themeT0 = performance.now();
    if (!initial) history.replaceState(null, '', HASH[next]);
  }
  tabs.forEach((t) => t.addEventListener('click', () => setTheme(t.dataset.themeTab as ThemeId)));
  setTheme(theme, true);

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
  const v = new THREE.Vector3();
  const fogFrom = new THREE.Vector3();
  const fogTo = new THREE.Vector3();
  function project(world: THREE.Vector3, out: {x: number; y: number}) {
    v.copy(world).project(camera);
    out.x = (v.x * 0.5 + 0.5) * mapEl.clientWidth;
    out.y = (-v.y * 0.5 + 0.5) * mapEl.clientHeight;
    return v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.2 && v.y < 1.2;
  }
  const scr = {x: 0, y: 0};

  function overlays() {
    const exag = uniforms.uExag.value;
    const dist = camera.position.distanceTo(controls.target);
    mapEl.dataset.zoom = dist > 1500 ? 'far' : dist > 650 ? 'mid' : 'near';
    mapEl.style.setProperty('--zs', String(THREE.MathUtils.clamp(1300 / dist, 0.65, 2.6)));

    for (const pin of pins) {
      const show = pin.place.theme === theme && !hidden[theme].has(pin.place.category);
      if (show) {
        const [px, py] = toPixel(pin.place.lat, pin.place.lon);
        pin.pos.y = (Math.max(terrain.sample(px, py), 0) * exag) / 1000 + 0.2;
      }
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

    // Scale bar at the centre of the view; compass follows the bearing.
    const kmPerPx = (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / mapEl.clientHeight;
    const metres = niceDistance(kmPerPx * 1000 * 110);
    scaleBar.style.width = `${metres / (kmPerPx * 1000)}px`;
    scaleText.textContent = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
    compass.style.transform = `rotate(${THREE.MathUtils.radToDeg(controls.getAzimuthalAngle())}deg)`;
    tiltBtn.setAttribute('aria-pressed', String(currentView().polar > 0.2));
  }

  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(stage);

  const t0 = performance.now();
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;

    if (anim) {
      const k = Math.min(1, (now - anim.t0) / anim.ms);
      const e = ease(k);
      const {from, to} = anim;
      setView({
        target: from.target.clone().lerp(to.target, e),
        distance: Math.exp(THREE.MathUtils.lerp(Math.log(from.distance), Math.log(to.distance), e)),
        polar: THREE.MathUtils.lerp(from.polar, to.polar, e),
        azimuth: THREE.MathUtils.lerp(from.azimuth, to.azimuth, e),
      });
      if (k >= 1) anim = null;
    } else {
      controls.update();
    }

    // Theme cross-fade.
    const goal = theme === 'me' ? 1 : 0;
    const tk = Math.min(1, (now - themeT0) / 900);
    uniforms.uTheme.value = THREE.MathUtils.lerp(themeFrom, goal, ease(tk));
    fogFrom.set(...LOOKS.nz.fog);
    fogTo.set(...LOOKS.me.fog);
    uniforms.uFogColor.value.lerpVectors(fogFrom, fogTo, uniforms.uTheme.value);
    uniforms.uFogDensity.value = THREE.MathUtils.lerp(LOOKS.nz.fogDensity, LOOKS.me.fogDensity, uniforms.uTheme.value);
    uniforms.uTime.value = (now - t0) / 1000;

    renderer.render(scene, camera);
    overlays();
  }
  requestAnimationFrame(frame);
  loading.classList.add('is-done');
}
