/**
 * Islands too small and steep for the 250 m terrain, drawn from their own
 * 15 m elevation (map-bake/islands.py): the Poor Knights, two kilometres long
 * with 200 m cliffs, which the terrain's heightmap has as open sea.
 *
 * Each group is a mesh at true size and position. Its land is the baked
 * height; every sample of sea next to land is dropped below sea level, so the
 * coast is a cliff and the terrain's sea surface cuts it at the waterline.
 * Lit and graded in shaders.ts (islandVertex / islandFragment), in step with
 * the terrain and the theme.
 */
import * as THREE from 'three';

import {HEIGHT, NORTH, RES, WEST, WIDTH} from '../../../lib/map/grid';
import {islandFragment, islandVertex} from './shaders';

const DATA = '/map3d/live/islands';
const W_KM = (WIDTH * RES) / 1000;
const H_KM = (HEIGHT * RES) / 1000;
/** Metres below sea level the cliffs fall to, out of sight under the surface. */
const FOOT = -40;

type Patch = {id: string; name: string; file: string; west: number; north: number; cell: number; width: number; height: number};

type Grid = {x0: number; z0: number; cellKm: number; w: number; h: number; hts: Float32Array};

async function loadHeights(url: string, w: number, h: number) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', {willReadFrequently: true})!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, w, h).data;
  const hts = new Float32Array(w * h);
  for (let i = 0; i < hts.length; i++) hts[i] = px[i * 4];
  return hts;
}

function buildMesh(g: Grid, material: THREE.Material) {
  const {w, h, hts, cellKm} = g;
  const land = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && hts[j * w + i] > 0;
  // Land at its height, sea at the cliff foot, then a light binomial blur: a
  // raw step from one sample to the next leaves the waterline stair-stepped
  // along the grid and the cliffs ribbed. Blurred, the sea surface cuts a
  // smooth contour, and a 15 m cell still falls 60 m or more.
  let field = new Float32Array(w * h);
  for (let k = 0; k < field.length; k++) field[k] = hts[k] > 0 ? hts[k] : FOOT;
  const taps = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const out = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let s = 0;
        for (let t = -2; t <= 2; t++) {
          const ii = THREE.MathUtils.clamp(i + dx * t, 0, w - 1);
          const jj = THREE.MathUtils.clamp(j + dy * t, 0, h - 1);
          s += field[jj * w + ii] * taps[t + 2];
        }
        out[j * w + i] = s;
      }
    }
    field = out;
  }
  const height = (i: number, j: number) => field[THREE.MathUtils.clamp(j, 0, h - 1) * w + THREE.MathUtils.clamp(i, 0, w - 1)];
  const pos = new Float32Array(w * h * 3);
  const aH = new Float32Array(w * h);
  const aGrad = new Float32Array(w * h * 2);
  const cellM = cellKm * 1000;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      pos[k * 3] = g.x0 + (i + 0.5) * cellKm;
      pos[k * 3 + 2] = g.z0 + (j + 0.5) * cellKm;
      aH[k] = height(i, j);
      aGrad[k * 2] = (height(i + 1, j) - height(i - 1, j)) / (2 * cellM);
      aGrad[k * 2 + 1] = (height(i, j + 1) - height(i, j - 1)) / (2 * cellM);
    }
  }
  // Only the cells that reach above the sea, and a ring of sea around them for
  // the cliffs to fall into: the open sea beyond is the terrain's.
  const above = (i: number, j: number) => height(i, j) > 0 || land(i, j);
  const idx: number[] = [];
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      let near = false;
      for (let b = -1; b <= 2 && !near; b++) for (let a = -1; a <= 2 && !near; a++) near = above(i + a, j + b);
      if (!near) continue;
      const a = j * w + i;
      idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  geo.setAttribute('aGrad', new THREE.BufferAttribute(aGrad, 2));
  geo.setIndex(idx);
  // The shader raises the land; bound it as if at the highest relief setting.
  const cx = g.x0 + (w * cellKm) / 2;
  const cz = g.z0 + (h * cellKm) / 2;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 0.5, cz), Math.hypot(w * cellKm, h * cellKm) / 2 + 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export type IslandPatch = Patch;

/** The island groups baked by map-bake/islands.py; none if the manifest cannot be read. */
export async function islandPatches(): Promise<Patch[]> {
  try {
    const res = await fetch(`${DATA}/islands.json`);
    if (!res.ok) throw new Error(`islands.json: ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error(err);
    return [];
  }
}

/**
 * Clear the 250 m heightmap's ghost of each island group. Where the coarse
 * data lost the islands it left smeared shallows nearby, drawn as pale shoal
 * water out in the open sea; the water within a few kilometres of each group
 * is held to at least this deep. Land is untouched.
 */
export function deepenAround(patches: Patch[], heights: Float32Array, w: number, h: number) {
  const DEPTH = -45;
  const MARGIN = 3000;
  const cell = (WIDTH * RES) / w; // the phone heightmap is coarser
  for (const p of patches) {
    // Heightmap rows run south to north here (flipped on load).
    const x0 = Math.max(0, Math.floor((p.west - MARGIN - WEST) / cell));
    const x1 = Math.min(w - 1, Math.ceil((p.west + p.width * p.cell + MARGIN - WEST) / cell));
    const top = Math.floor((NORTH - (p.north + MARGIN)) / cell);
    const bottom = Math.ceil((NORTH - (p.north - p.height * p.cell - MARGIN)) / cell);
    for (let r = Math.max(0, top); r <= Math.min(h - 1, bottom); r++) {
      const row = (h - 1 - r) * w;
      for (let x = x0; x <= x1; x++) if (heights[row + x] <= 0) heights[row + x] = Math.min(heights[row + x], DEPTH);
    }
  }
}

export async function loadIslands(patches: Patch[], uniforms: Record<string, THREE.IUniform>) {
  const material = new THREE.ShaderMaterial({vertexShader: islandVertex, fragmentShader: islandFragment, uniforms});
  const group = new THREE.Group();
  const grids = await Promise.all(
    patches.map(async (p): Promise<Grid> => ({
      x0: (p.west - WEST) / 1000 - W_KM / 2,
      z0: (NORTH - p.north) / 1000 - H_KM / 2,
      cellKm: p.cell / 1000,
      w: p.width,
      h: p.height,
      hts: await loadHeights(`${DATA}/${p.file}`, p.width, p.height),
    })),
  );
  for (const g of grids) group.add(buildMesh(g, material));

  /** Land height in metres at world km, or null where there is no island. */
  function heightAt(x: number, z: number): number | null {
    for (const g of grids) {
      const fx = (x - g.x0) / g.cellKm - 0.5;
      const fz = (z - g.z0) / g.cellKm - 0.5;
      if (fx < 0 || fz < 0 || fx >= g.w - 1 || fz >= g.h - 1) continue;
      const i = Math.floor(fx);
      const j = Math.floor(fz);
      const k = j * g.w + i;
      const a = g.hts[k];
      const b = g.hts[k + 1];
      const c = g.hts[k + g.w];
      const d = g.hts[k + g.w + 1];
      // Land only where the nearest sample is land; the sea is the terrain's.
      if ((fx - i < 0.5 ? (fz - j < 0.5 ? a : c) : fz - j < 0.5 ? b : d) <= 0) return null;
      const tx = fx - i;
      const tz = fz - j;
      return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
    }
    return null;
  }

  return {group, heightAt};
}
