/**
 * Stage 2b: drainage. Priority-flood flow routing + flow accumulation.
 *
 *   node map-bake/flow.mjs
 *
 * Reads .cache/flow_in.bin (written by terrain.py): a little header
 * [width:int32, height:int32] then width*height float32 elevations, with every
 * sea cell set to -Infinity.
 *
 * Writes .cache/flow_out.bin: width*height int32 receivers (the cell each cell
 * drains into, -1 for sea) followed by width*height float32 accumulations
 * (upstream area in cells, including the cell itself).
 *
 * The flood starts from the sea and climbs inland, so every land cell is
 * reached from the lowest possible spill point and closed depressions are
 * routed through rather than trapping water (Barnes, Lehman & Mulla 2014).
 * Ties are broken first-in-first-out, which routes water across a flat — a lake
 * surface — along the shortest path to its outlet instead of in raster order.
 *
 * In Node rather than Python because it is 30M cells of heap work: a few
 * seconds with typed arrays, many minutes as a Python loop.
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const CACHE = join(dirname(fileURLToPath(import.meta.url)), '.cache');

const buf = readFileSync(join(CACHE, 'flow_in.bin'));
const head = new Int32Array(buf.buffer, buf.byteOffset, 2);
const W = head[0];
const H = head[1];
const N = W * H;
const elev = new Float32Array(buf.buffer.slice(buf.byteOffset + 8, buf.byteOffset + 8 + N * 4));

// Binary min-heap keyed on (level, seq).
let cap = 1 << 20;
let hLevel = new Float64Array(cap);
let hSeq = new Float64Array(cap);
let hIdx = new Int32Array(cap);
let size = 0;
let seq = 0;

const less = (a, b) => hLevel[a] < hLevel[b] || (hLevel[a] === hLevel[b] && hSeq[a] < hSeq[b]);
const swap = (a, b) => {
  let t = hLevel[a]; hLevel[a] = hLevel[b]; hLevel[b] = t;
  t = hSeq[a]; hSeq[a] = hSeq[b]; hSeq[b] = t;
  const u = hIdx[a]; hIdx[a] = hIdx[b]; hIdx[b] = u;
};
function push(level, idx) {
  if (size === cap) {
    cap *= 2;
    const l = new Float64Array(cap); l.set(hLevel); hLevel = l;
    const s = new Float64Array(cap); s.set(hSeq); hSeq = s;
    const i = new Int32Array(cap); i.set(hIdx); hIdx = i;
  }
  let k = size++;
  hLevel[k] = level; hSeq[k] = seq++; hIdx[k] = idx;
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (!less(k, p)) break;
    swap(k, p); k = p;
  }
}
function pop() {
  const idx = hIdx[0];
  const level = hLevel[0];
  size--;
  if (size > 0) {
    hLevel[0] = hLevel[size]; hSeq[0] = hSeq[size]; hIdx[0] = hIdx[size];
    let k = 0;
    for (;;) {
      const l = 2 * k + 1, r = l + 1;
      let m = k;
      if (l < size && less(l, m)) m = l;
      if (r < size && less(r, m)) m = r;
      if (m === k) break;
      swap(k, m); k = m;
    }
  }
  popped.level = level;
  return idx;
}
const popped = {level: 0};

const receiver = new Int32Array(N).fill(-1);
const visited = new Uint8Array(N);
const order = new Int32Array(N);
let nOrder = 0;

const DX = [-1, 0, 1, -1, 1, -1, 0, 1];
const DY = [-1, -1, -1, 0, 0, 1, 1, 1];

// Seeds: every land cell touching the sea (or the canvas edge) drains to it.
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (elev[i] === -Infinity) { visited[i] = 1; continue; }
    let coast = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    for (let k = 0; k < 8 && !coast; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (elev[ny * W + nx] === -Infinity) coast = true;
    }
    if (coast) { visited[i] = 1; push(elev[i], i); }
  }
}

while (size > 0) {
  const c = pop();
  const level = popped.level;
  order[nOrder++] = c;
  const cx = c % W, cy = (c - cx) / W;
  for (let k = 0; k < 8; k++) {
    const nx = cx + DX[k], ny = cy + DY[k];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const n = ny * W + nx;
    if (visited[n]) continue;
    visited[n] = 1;
    receiver[n] = c;
    push(Math.max(elev[n], level), n);
  }
}

// Accumulate in reverse flood order: every cell is popped after its receiver.
const acc = new Float32Array(N);
for (let k = nOrder - 1; k >= 0; k--) {
  const c = order[k];
  acc[c] += 1;
  const r = receiver[c];
  if (r >= 0) acc[r] += acc[c];
}

const out = Buffer.alloc(N * 8);
Buffer.from(receiver.buffer).copy(out, 0);
Buffer.from(acc.buffer).copy(out, N * 4);
writeFileSync(join(CACHE, 'flow_out.bin'), out);

let max = 0;
for (let i = 0; i < N; i++) if (acc[i] > max) max = acc[i];
console.log(`flow: ${nOrder} land cells routed, largest catchment ${max} cells (${(max * 0.0625).toFixed(0)} km²)`);
