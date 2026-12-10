"""
Stage 1: reproject the cached Web Mercator tiles onto the NZTM grid.

    python map-bake/reproject.py

Writes, all WIDTH x HEIGHT:
  .cache/grid_dem.npy   float32 metres, negative = seafloor
  .cache/grid_dem7.npy  the same from zoom 7 (clean seafloor; see fetch.py)
  .cache/grid_rgb.npy   uint8 Landsat WELD colour, gaps filled from Blue Marble
  .cache/grid_bmng.npy  uint8 Blue Marble colour (used to sanity-check the coast)
plus low-resolution previews for a quick visual check.
"""
import glob
import math
import os
import re

import numpy as np
from PIL import Image
from scipy import ndimage

import nztm

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
TILE_PX = 256


def mosaic(name, decode):
    files = glob.glob(os.path.join(CACHE, name, "*"))
    keys = [tuple(map(int, re.match(r"(\d+)_(\d+)_(\d+)\.", os.path.basename(f)).groups())) for f in files]
    z = keys[0][0]
    xs = sorted({k[1] for k in keys})
    ys = sorted({k[2] for k in keys})
    x0, y0 = xs[0], ys[0]
    first = decode(Image.open(files[0]))
    out = np.zeros((len(ys) * TILE_PX, len(xs) * TILE_PX) + first.shape[2:], dtype=first.dtype)
    for f, (_, x, y) in zip(files, keys):
        a = decode(Image.open(f))
        out[(y - y0) * TILE_PX:(y - y0 + 1) * TILE_PX, (x - x0) * TILE_PX:(x - x0 + 1) * TILE_PX] = a
    return out, z, x0, y0


def terrarium(img):
    a = np.asarray(img.convert("RGB"), dtype=np.float32)
    return (a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768).astype(np.float32)


def rgb(img):
    return np.asarray(img.convert("RGB"), dtype=np.uint8)


def mercator_px(lat, lon, z, x0, y0):
    """lat/lon -> fractional pixel in a mosaic whose top-left tile is (x0, y0)."""
    n = 2**z * TILE_PX
    px = (lon + 180) / 360 * n - x0 * TILE_PX
    phi = np.radians(lat)
    py = (1 - np.log(np.tan(phi) + 1 / np.cos(phi)) / math.pi) / 2 * n - y0 * TILE_PX
    return px - 0.5, py - 0.5


def sample(src, lat, lon, z, x0, y0, order=1):
    px, py = mercator_px(lat, lon, z, x0, y0)
    coords = np.array([py.ravel(), px.ravel()])
    if src.ndim == 2:
        return ndimage.map_coordinates(src, coords, order=order, mode="nearest").reshape(lat.shape)
    chans = [ndimage.map_coordinates(src[..., c].astype(np.float32), coords, order=order, mode="nearest")
             for c in range(src.shape[2])]
    return np.stack(chans, -1).reshape(lat.shape + (src.shape[2],))


def main():
    e, n = nztm.grid_coords()
    lat, lon = nztm.inverse(e, n)

    dem_src, z, x0, y0 = mosaic("dem", terrarium)
    print("dem mosaic", dem_src.shape, "range", dem_src.min(), dem_src.max())
    # Bilinear, not cubic: SRTM stores lake surfaces as exactly flat, and
    # terrain.py finds lakes by that flatness. A cubic spline rings across a
    # flat for several pixels from every shore and destroys it. The grid is
    # within 10% of the source resolution, so cubic buys nothing here anyway.
    dem = sample(dem_src, lat, lon, z, x0, y0, order=1).astype(np.float32)
    np.save(os.path.join(CACHE, "grid_dem.npy"), dem)

    # Zoom-7 elevation, for the live map's seafloor (see fetch.py). Cubic is
    # fine here: there are no lake flats to protect at 1 km.
    d7_src, z, x0, y0 = mosaic("dem7", terrarium)
    np.save(os.path.join(CACHE, "grid_dem7.npy"), sample(d7_src, lat, lon, z, x0, y0, order=3).astype(np.float32))
    del d7_src

    bm_src, z, x0, y0 = mosaic("bmng", rgb)
    print("bmng mosaic", bm_src.shape)
    bmng = np.clip(sample(bm_src, lat, lon, z, x0, y0, order=3), 0, 255).astype(np.uint8)
    np.save(os.path.join(CACHE, "grid_bmng.npy"), bmng)
    del bm_src

    # Landsat WELD at zoom 10 is ~115 m/px here; the grid is 250 m. Halve it
    # with a box filter first (one source pixel ≈ one grid pixel), or the
    # bilinear sample below aliases the 30 m Landsat texture into noise.
    w_src, z, x0, y0 = mosaic("weld", rgb)
    hh, ww = w_src.shape[0] // 2 * 2, w_src.shape[1] // 2 * 2
    w_src = w_src[:hh, :ww].reshape(hh // 2, 2, ww // 2, 2, 3).mean(axis=(1, 3)).astype(np.float32)
    print("weld mosaic (halved)", w_src.shape)
    col = np.zeros(lat.shape + (3,), np.float32)
    px, py = mercator_px(lat, lon, z, x0, y0)
    coords = np.array([((py + 0.5) / 2 - 0.5).ravel(), ((px + 0.5) / 2 - 0.5).ravel()])
    for c in range(3):
        col[..., c] = ndimage.map_coordinates(w_src[..., c], coords, order=1, mode="nearest").reshape(lat.shape)
    del w_src
    # WELD has no-data (black) where a tile is missing or a scene was never
    # acquired; Blue Marble fills it.
    gap = ndimage.binary_dilation(col.sum(-1) < 12, iterations=2)
    col[gap] = bmng[gap]
    print("weld gaps filled from blue marble:", int(gap.sum()), "px")
    col = np.clip(col, 0, 255).astype(np.uint8)
    np.save(os.path.join(CACHE, "grid_rgb.npy"), col)

    # previews at 1/8
    shade = np.clip((dem[::8, ::8] + 6000) / 9000 * 255, 0, 255).astype(np.uint8)
    Image.fromarray(shade).save(os.path.join(CACHE, "preview_dem.png"))
    Image.fromarray(col[::8, ::8]).save(os.path.join(CACHE, "preview_rgb.png"))
    print("grid", dem.shape, "elev", float(dem.min()), float(dem.max()))


if __name__ == "__main__":
    main()
