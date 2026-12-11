/**
 * Islands too small and steep for the 250 m terrain, drawn from their own
 * 10-15 m elevation (map-bake/islands.py): the Poor Knights, two kilometres
 * long with 200 m cliffs, which the terrain's heightmap has as open sea, and
 * the Bay of Islands' hundred and fifty, which it melts into a few lumps.
 *
 * Each island is a mesh at true size and position. Its land is the baked
 * height; every sample of sea next to land is dropped below sea level, so the
 * coast falls away and the terrain's sea surface cuts it at the waterline.
 * Lit and graded in shaders.ts (islandVertex / islandFragment), in step with
 * the terrain and the theme.
 */
import * as THREE from 'three';

import {HEIGHT, NORTH, RES, WEST, WIDTH} from '../../../lib/map/grid';
import {islandFragment, islandVertex} from './shaders';

const DATA = '/map3d/live/islands';
const W_KM = (WIDTH * RES) / 1000;
const H_KM = (HEIGHT * RES) / 1000;

/** One island (or a few close together): its place, its size in samples, and where it sits in the group's atlas. */
type Piece = {west: number; north: number; width: number; height: number; ax: number; ay: number};

/** A group as map-bake/islands.py writes it. */
export type IslandGroup = {
  id: string;
  name: string;
  /** The atlas of every piece's heights, metres above sea (0 = sea). */
  file: string;
  /** Metres per sample. */
  cell: number;
  /** Clear the coarse terrain's ghost shallows around the group. */
  deepen: boolean;
  /** Metres below sea level the coast falls to. */
  foot: number;
  /** Full-resolution 250 m heightmap cells (x, y, from the north-west) where the coarse terrain smeared these islands. */
  sink: [number, number][];
  pieces: Piece[];
};

type Grid = {x0: number; z0: number; cellKm: number; w: number; h: number; hts: Float32Array; foot: number};

/** Every pixel of a greyscale atlas, as metres. */
async function loadAtlas(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true})!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return {w: canvas.width, px: ctx.getImageData(0, 0, canvas.width, canvas.height).data};
}

function buildMesh(g: Grid, material: THREE.Material) {
  const {w, h, hts, cellKm} = g;
  const land = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && hts[j * w + i] > 0;
  // Land at its height, sea at the foot, then a light binomial blur: a raw
  // step from one sample to the next leaves the waterline stair-stepped along
  // the grid and the cliffs ribbed. Blurred, the sea surface cuts a smooth
  // contour, and a cliff still falls steeply.
  let field = new Float32Array(w * h);
  for (let k = 0; k < field.length; k++) field[k] = hts[k] > 0 ? hts[k] : g.foot;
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
  // the coast to fall into: the open sea beyond is the terrain's.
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

/** The island groups baked by map-bake/islands.py; none if the manifest cannot be read. */
export async function islandGroups(): Promise<IslandGroup[]> {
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
 * Make room in the 250 m heightmap for the islands drawn here, before it is
 * turned into the terrain:
 *  - sink the cells where the coarse data smeared islands into lumps, so the
 *    real islands stand in their place;
 *  - for groups far out at sea, clear the ghost shallows the lost islands
 *    left nearby (drawn as pale shoal water on open sea), holding the water
 *    within a few kilometres to at least moderately deep.
 * Mainland is never touched.
 */
export function prepareTerrain(groups: IslandGroup[], heights: Float32Array, w: number, h: number) {
  const scale = w / WIDTH; // the phone heightmap is coarser
  const cell = RES / scale;
  for (const g of groups) {
    // Heightmap rows run south to north here (flipped on load).
    for (const [x, y] of g.sink) {
      const i = (h - 1 - Math.floor(y * scale)) * w + Math.floor(x * scale);
      heights[i] = Math.min(heights[i], -3);
    }
    if (!g.deepen) continue;
    const MARGIN = 3000;
    const west = Math.min(...g.pieces.map((p) => p.west));
    const east = Math.max(...g.pieces.map((p) => p.west + p.width * g.cell));
    const north = Math.max(...g.pieces.map((p) => p.north));
    const south = Math.min(...g.pieces.map((p) => p.north - p.height * g.cell));
    const x0 = Math.max(0, Math.floor((west - MARGIN - WEST) / cell));
    const x1 = Math.min(w - 1, Math.ceil((east + MARGIN - WEST) / cell));
    const top = Math.max(0, Math.floor((NORTH - (north + MARGIN)) / cell));
    const bottom = Math.min(h - 1, Math.ceil((NORTH - (south - MARGIN)) / cell));
    for (let r = top; r <= bottom; r++) {
      const row = (h - 1 - r) * w;
      for (let x = x0; x <= x1; x++) if (heights[row + x] <= 0) heights[row + x] = Math.min(heights[row + x], -45);
    }
  }
}

export async function loadIslands(groups: IslandGroup[], uniforms: Record<string, THREE.IUniform>) {
  const material = new THREE.ShaderMaterial({vertexShader: islandVertex, fragmentShader: islandFragment, uniforms});
  const root = new THREE.Group();
  /** Each group's pieces, and the box round them all for a quick miss. */
  const sets: {grids: Grid[]; x0: number; x1: number; z0: number; z1: number}[] = [];
  for (const g of groups) {
    const atlas = await loadAtlas(`${DATA}/${g.file}`);
    const grids = g.pieces.map((p): Grid => {
      const hts = new Float32Array(p.width * p.height);
      for (let j = 0; j < p.height; j++) {
        for (let i = 0; i < p.width; i++) hts[j * p.width + i] = atlas.px[((p.ay + j) * atlas.w + p.ax + i) * 4];
      }
      return {
        x0: (p.west - WEST) / 1000 - W_KM / 2,
        z0: (NORTH - p.north) / 1000 - H_KM / 2,
        cellKm: g.cell / 1000,
        w: p.width,
        h: p.height,
        hts,
        foot: g.foot,
      };
    });
    for (const grid of grids) root.add(buildMesh(grid, material));
    sets.push({
      grids,
      x0: Math.min(...grids.map((q) => q.x0)),
      x1: Math.max(...grids.map((q) => q.x0 + q.w * q.cellKm)),
      z0: Math.min(...grids.map((q) => q.z0)),
      z1: Math.max(...grids.map((q) => q.z0 + q.h * q.cellKm)),
    });
  }

  /** Land height in metres at world km, or null where there is no island. */
  function heightAt(x: number, z: number): number | null {
    for (const s of sets) {
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      for (const g of s.grids) {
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
        if ((fx - i < 0.5 ? (fz - j < 0.5 ? a : c) : fz - j < 0.5 ? b : d) <= 0) continue;
        const tx = fx - i;
        const tz = fz - j;
        return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
      }
    }
    return null;
  }

  return {group: root, heightAt};
}
