"""
Bake the offshore islands that the 250 m terrain loses, for /explore3.

    python map-bake/islands.py

The live map's terrain is one sample every 250 m, and at that spacing small,
steep islands vanish: the Poor Knights, two kilometres long with 200 m cliffs,
come out of the zoom-9 elevation as open sea. Here each island group is cut
from the same AWS Terrain Tiles at zoom 13 (about 15 m at this latitude) onto
a small NZTM grid, cleaned, and written as a greyscale PNG of metres above sea
level (0 = sea) plus a manifest the engine reads (live/islands.ts), which
builds the land from it at true size and position.

CPU only. Tiles are downloaded once into map-bake/.cache/islands/.

SOURCE: AWS Terrain Tiles, "terrarium" encoding (SRTM, GMTED, ETOPO1 and LINZ
data). https://registry.opendata.aws/terrain-tiles/ -- the same source as the
rest of the map, already credited.
"""
import json
import math
import os
import urllib.request

import numpy as np
from PIL import Image
from scipy import ndimage

import nztm

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache", "islands")
OUT = os.path.join(HERE, "..", "web", "public", "map3d", "live", "islands")
UA = {"User-Agent": "map-bake/1.0 (static map renderer)"}
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
Z = 13

# Each group: a lat/lon box that holds every island in it, with sea around.
GROUPS = [
    {
        "id": "poor-knights",
        "name": "Poor Knights Islands",
        "box": (-35.425, -35.51, 174.705, 174.765),  # north, south, west, east
    },
]

CELL = 15.0       # metres per output sample
LAND = 14.0       # the tiles' coast is resampled into a 0-14 m fringe of noise over the sea
MIN_CELLS = 8     # land smaller than this (about 0.2 ha) is noise, not a rock


def tile_x(lon):
    return (lon + 180) / 360 * 2**Z


def tile_y(lat):
    r = math.radians(lat)
    return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2**Z


def tile(x, y):
    os.makedirs(CACHE, exist_ok=True)
    dest = os.path.join(CACHE, f"{Z}_{x}_{y}.png")
    if not os.path.exists(dest):
        req = urllib.request.Request(URL.format(z=Z, x=x, y=y), headers=UA)
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        with open(dest, "wb") as f:
            f.write(data)
    px = np.asarray(Image.open(dest).convert("RGB"), dtype=np.float64)
    return px[..., 0] * 256 + px[..., 1] + px[..., 2] / 256 - 32768


def bake(group):
    north, south, west, east = group["box"]
    x0, x1 = int(tile_x(west)), int(tile_x(east))
    y0, y1 = int(tile_y(north)), int(tile_y(south))
    mosaic = np.block([[tile(x, y) for x in range(x0, x1 + 1)] for y in range(y0, y1 + 1)])

    # An NZTM grid over the box, sampled bilinearly from the Web Mercator mosaic.
    corners = [nztm.forward(la, lo) for la in (north, south) for lo in (west, east)]
    e_min = math.floor(min(c[0] for c in corners) / CELL) * CELL
    e_max = math.ceil(max(c[0] for c in corners) / CELL) * CELL
    n_min = math.floor(min(c[1] for c in corners) / CELL) * CELL
    n_max = math.ceil(max(c[1] for c in corners) / CELL) * CELL
    w = int((e_max - e_min) / CELL)
    h = int((n_max - n_min) / CELL)
    e, n = np.meshgrid(e_min + (np.arange(w) + 0.5) * CELL, n_max - (np.arange(h) + 0.5) * CELL)
    lat, lon = nztm.inverse(e, n)
    fx = (lon + 180) / 360 * 2**Z * 256 - x0 * 256 - 0.5
    r = np.radians(lat)
    fy = (1 - np.log(np.tan(r) + 1 / np.cos(r)) / np.pi) / 2 * 2**Z * 256 - y0 * 256 - 0.5
    hts = ndimage.map_coordinates(mosaic, [fy, fx], order=1, mode="nearest")

    # Land: above the noise fringe, in pieces big enough to be real rock.
    land = ndimage.binary_fill_holes(hts > LAND)
    # One-sample fingers and notches are resampling, not headlands and coves;
    # left in, each stands up as a spike of cliff.
    disc = ndimage.generate_binary_structure(2, 1)
    land = ndimage.binary_closing(ndimage.binary_opening(land, disc, iterations=1), disc, iterations=1)
    labels, count = ndimage.label(land)
    sizes = ndimage.sum(land, labels, range(1, count + 1))
    keep = np.isin(labels, [i + 1 for i, s in enumerate(sizes) if s >= MIN_CELLS])
    # The coast of the tiles carries single-sample spikes and pits; hold each
    # sample to within 25 m of its neighbourhood's median.
    med = ndimage.median_filter(hts, size=5)
    hts = np.clip(hts, med - 25, med + 25)
    # A light blur over the land alone (normalised, so the sea does not pull
    # the coast down) takes the 15 m grid's stair-steps out of the slopes.
    wt = ndimage.gaussian_filter(keep.astype(np.float64), 0.8)
    soft = ndimage.gaussian_filter(np.where(keep, hts, 0), 0.8) / np.maximum(wt, 1e-6)
    hts = np.where(keep, np.clip(soft, 1, 255), 0)

    # Crop to the land with a margin of sea, so the cliffs have somewhere to fall.
    rows = np.where(keep.any(axis=1))[0]
    cols = np.where(keep.any(axis=0))[0]
    pad = 3
    r0, r1 = max(rows[0] - pad, 0), min(rows[-1] + pad + 1, h)
    c0, c1 = max(cols[0] - pad, 0), min(cols[-1] + pad + 1, w)
    hts = hts[r0:r1, c0:c1]

    os.makedirs(OUT, exist_ok=True)
    file = f"{group['id']}.png"
    Image.fromarray(np.round(hts).astype(np.uint8), "L").save(os.path.join(OUT, file), optimize=True)
    pieces = ndimage.label(hts > 0)[1]
    print(f"{group['id']}: {hts.shape[1]} x {hts.shape[0]} at {CELL:g} m, {pieces} islands, "
          f"{(hts > 0).sum() * CELL * CELL / 1e4:.0f} ha, highest {hts.max():.0f} m")
    return {
        "id": group["id"],
        "name": group["name"],
        "file": file,
        # NZTM metres of the grid's north-west corner; samples are cell centres.
        "west": e_min + c0 * CELL,
        "north": n_max - r0 * CELL,
        "cell": CELL,
        "width": int(hts.shape[1]),
        "height": int(hts.shape[0]),
    }


def main():
    manifest = [bake(g) for g in GROUPS]
    with open(os.path.join(OUT, "islands.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
