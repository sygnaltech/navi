/**
 * The baked map's geometry, and lat/lon -> map pixel.
 *
 * The map tiles in `public/map/<theme>/` are rendered by `map-bake/` onto ONE
 * fixed grid in NZTM2000 (EPSG:2193), New Zealand's official Transverse
 * Mercator. Every constant here mirrors `map-bake/nztm.py`; if the grid there
 * changes, the tiles are re-cut and these must change with them, or every pin
 * lands in the wrong place.
 *
 * Forward projection only: the browser places pins, it never needs to read a
 * coordinate back off the map.
 */

/** Metres per pixel at the full-resolution zoom. */
export const RES = 250;
export const TILE = 256;
export const WIDTH = 18 * TILE;
export const HEIGHT = 25 * TILE;
/** NZTM easting of the left edge and northing of the top edge, in metres. */
export const WEST = 1_009_000;
export const NORTH = 6_270_000;
/** Zoom level at which one map pixel is one tile pixel (the full render). */
export const MAX_NATIVE_ZOOM = 4;

// GRS80 / NZTM2000
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const LON0 = (173 * Math.PI) / 180;
const K0 = 0.9996;
const FE = 1_600_000;
const FN = 10_000_000;

const E4 = E2 * E2;
const E6 = E4 * E2;
const M1 = 1 - E2 / 4 - (3 * E4) / 64 - (5 * E6) / 256;
const M2 = (3 * E2) / 8 + (3 * E4) / 32 + (45 * E6) / 1024;
const M3 = (15 * E4) / 256 + (45 * E6) / 1024;
const M4 = (35 * E6) / 3072;

/** Degrees -> NZTM [easting, northing] in metres (Snyder, USGS PP 1395). */
export function toNztm(lat: number, lon: number): [number, number] {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const n = A / Math.sqrt(1 - E2 * s * s);
  const t = Math.tan(phi) ** 2;
  const cc = EP2 * c * c;
  const a = (lam - LON0) * c;
  const m = A * (M1 * phi - M2 * Math.sin(2 * phi) + M3 * Math.sin(4 * phi) - M4 * Math.sin(6 * phi));
  const x = K0 * n * (a + ((1 - t + cc) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * cc - 58 * EP2) * a ** 5) / 120);
  const y =
    K0 *
    (m +
      n *
        Math.tan(phi) *
        ((a * a) / 2 +
          ((5 - t + 9 * cc + 4 * cc * cc) * a ** 4) / 24 +
          ((61 - 58 * t + t * t + 600 * cc - 330 * EP2) * a ** 6) / 720));
  return [FE + x, FN + y];
}

/** Degrees -> full-resolution map pixel [x, y]. */
export function toPixel(lat: number, lon: number): [number, number] {
  const [e, n] = toNztm(lat, lon);
  return [(e - WEST) / RES, (NORTH - n) / RES];
}
