"""
Bake the offshore islands that the 250 m terrain loses, for /explore3.

    python map-bake/islands.py

The live map's terrain is one sample every 250 m, and at that spacing small,
steep islands vanish or melt into lumps: the Poor Knights, two kilometres long
with 200 m cliffs, come out of the zoom-9 elevation as open sea, and of the
Bay of Islands' hundred-odd islands only the biggest survive, as blobs. Here
each group is cut from the same AWS Terrain Tiles at a finer zoom onto a small
NZTM grid and cleaned; every island in it is packed into one greyscale atlas
of metres above sea level (0 = sea), listed in a manifest the engine reads
(live/islands.ts), which builds the land from it at true size and position.

The manifest also lists, per group, the 250 m cells where the coarse terrain
smeared those islands into lumps with no mainland under them: the engine sinks
those, so the real islands stand in their place.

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
COARSE = os.path.join(HERE, "..", "web", "public", "map3d", "live", "height.webp")
UA = {"User-Agent": "map-bake/1.0 (static map renderer)"}
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

# Each group: a lat/lon box (north, south, west, east) that holds its islands.
#  zoom      tile zoom to cut from (13 is about 15 m here, 14 about 8 m)
#  cell      metres per output sample
#  land      the tiles' coast is resampled into a fringe of noise over the
#            sea; land is what stands above it
#  min_cells smaller pieces are noise, not rock
#  mainland  True if the box holds mainland coast: land touching the box's
#            edge is mainland, left to the terrain
#  deepen    the coarse terrain's ghost shallows nearby are cleared (open sea)
#  foot      metres below sea level the coast falls to: deep for sheer cliffs,
#            shallow for low islands, whose shores would otherwise sink
GROUPS = [
    {
        "id": "poor-knights",
        "name": "Poor Knights Islands",
        "box": (-35.425, -35.51, 174.705, 174.765),
        "zoom": 13, "cell": 15.0, "land": 14.0, "min_cells": 8,
        "mainland": False, "deepen": True, "foot": -40,
    },
    {
        "id": "bay-of-islands",
        "name": "Bay of Islands",
        "box": (-35.085, -35.335, 173.975, 174.36),
        "zoom": 14, "cell": 10.0, "land": 4.0, "min_cells": 6,
        "mainland": True, "deepen": False, "foot": -8,
    },
]


def tile_x(lon, z):
    return (lon + 180) / 360 * 2**z


def tile_y(lat, z):
    r = np.radians(lat)
    return (1 - np.log(np.tan(r) + 1 / np.cos(r)) / np.pi) / 2 * 2**z


def tile(x, y, z):
    os.makedirs(CACHE, exist_ok=True)
    dest = os.path.join(CACHE, f"{z}_{x}_{y}.png")
    if not os.path.exists(dest):
        req = urllib.request.Request(URL.format(z=z, x=x, y=y), headers=UA)
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        with open(dest, "wb") as f:
            f.write(data)
    px = np.asarray(Image.open(dest).convert("RGB"), dtype=np.float64)
    return px[..., 0] * 256 + px[..., 1] + px[..., 2] / 256 - 32768


def coarse_heights():
    """The live map's own 250 m heightmap, as metres (rows north to south)."""
    px = np.asarray(Image.open(COARSE).convert("RGB"), dtype=np.int32)
    return px[..., 0] * 256 + px[..., 1] - 8000


def pack(crops, width=1024):
    """Shelf-pack crops (arrays) into one atlas; returns the atlas and each crop's (x, y)."""
    order = sorted(range(len(crops)), key=lambda i: -crops[i].shape[0])
    at = [None] * len(crops)
    x = y = shelf = 0
    for i in order:
        h, w = crops[i].shape
        if x + w > width:
            x, y, shelf = 0, y + shelf + 1, 0
        at[i] = (x, y)
        x += w + 1
        shelf = max(shelf, h)
    atlas = np.zeros((y + shelf + 1, width), np.uint8)
    for i, (ax, ay) in enumerate(at):
        h, w = crops[i].shape
        atlas[ay:ay + h, ax:ax + w] = crops[i]
    return atlas, at


def bake(group, coarse):
    north, south, west, east = group["box"]
    z, cell = group["zoom"], group["cell"]
    x0, x1 = int(tile_x(west, z)), int(tile_x(east, z))
    y0, y1 = int(tile_y(north, z)), int(tile_y(south, z))
    mosaic = np.block([[tile(x, y, z) for x in range(x0, x1 + 1)] for y in range(y0, y1 + 1)])

    # An NZTM grid over the box, sampled bilinearly from the Web Mercator mosaic.
    corners = [nztm.forward(la, lo) for la in (north, south) for lo in (west, east)]
    e_min = math.floor(min(c[0] for c in corners) / cell) * cell
    e_max = math.ceil(max(c[0] for c in corners) / cell) * cell
    n_min = math.floor(min(c[1] for c in corners) / cell) * cell
    n_max = math.ceil(max(c[1] for c in corners) / cell) * cell
    w = int((e_max - e_min) / cell)
    h = int((n_max - n_min) / cell)
    e, n = np.meshgrid(e_min + (np.arange(w) + 0.5) * cell, n_max - (np.arange(h) + 0.5) * cell)
    lat, lon = nztm.inverse(e, n)
    fx = tile_x(lon, z) * 256 - x0 * 256 - 0.5
    fy = tile_y(lat, z) * 256 - y0 * 256 - 0.5
    hts = ndimage.map_coordinates(mosaic, [fy, fx], order=1, mode="nearest")

    # Land: above the noise fringe, in pieces big enough to be real rock.
    land = ndimage.binary_fill_holes(hts > group["land"])
    # Mainland: whatever reaches the edge of the box. Found before the clean-up
    # below, which can cut a peninsula's narrow neck and set it adrift.
    raw, _ = ndimage.label(land)
    edge = set(np.unique(np.concatenate([raw[0], raw[-1], raw[:, 0], raw[:, -1]]))) - {0}
    mainland = np.isin(raw, list(edge)) if group["mainland"] else np.zeros_like(land)
    # One-sample fingers and notches are resampling, not headlands and coves;
    # left in, each stands up as a spike of cliff.
    disc = ndimage.generate_binary_structure(2, 1)
    land = ndimage.binary_closing(ndimage.binary_opening(land & ~mainland, disc, iterations=1), disc, iterations=1) & ~mainland
    labels, count = ndimage.label(land)
    sizes = ndimage.sum(land, labels, range(1, count + 1))
    islands = [i + 1 for i, s in enumerate(sizes) if s >= group["min_cells"]]
    keep = np.isin(labels, islands)
    # The coast of the tiles carries single-sample spikes and pits; hold each
    # sample to within 25 m of its neighbourhood's median.
    med = ndimage.median_filter(hts, size=5)
    hts = np.clip(hts, med - 25, med + 25)
    # A light blur over the land alone (normalised, so the sea does not pull
    # the coast down) takes the grid's stair-steps out of the slopes.
    wt = ndimage.gaussian_filter(keep.astype(np.float64), 0.8)
    soft = ndimage.gaussian_filter(np.where(keep, hts, 0), 0.8) / np.maximum(wt, 1e-6)
    hts = np.where(keep, np.clip(soft, 1, 255), 0)

    # One crop per island, with a margin of sea for its cliffs to fall into.
    # Islands closer than the margin share a crop; that is harmless.
    pad = 3
    near, _ = ndimage.label(ndimage.binary_dilation(keep, iterations=pad))
    crops, rects = [], []
    for idx, sl in enumerate(ndimage.find_objects(near), start=1):
        r0, r1 = max(sl[0].start, 0), min(sl[0].stop, h)
        c0, c1 = max(sl[1].start, 0), min(sl[1].stop, w)
        # Only this piece's land: a neighbour inside its box has its own crop.
        crop = np.round(np.where(near[r0:r1, c0:c1] == idx, hts[r0:r1, c0:c1], 0)).astype(np.uint8)
        if crop.max() == 0:
            continue
        crops.append(crop)
        rects.append((r0, c0))
    atlas, at = pack(crops)
    os.makedirs(OUT, exist_ok=True)
    file = f"{group['id']}.png"
    Image.fromarray(atlas, "L").save(os.path.join(OUT, file), optimize=True)

    # The coarse terrain's smears: 250 m cells it has as land where the fine
    # data has no mainland, close to an island drawn here. Sunk, the islands
    # stand in their place. (Further from the islands, coarse land with no
    # high ground under it is low mainland, estuary flats and mangroves: kept.)
    near_island = ndimage.binary_dilation(keep, iterations=int(300 / cell))
    sink = []
    gx0 = int((e_min - nztm.WEST) // nztm.RES)
    gx1 = int((e_max - nztm.WEST) // nztm.RES)
    gy0 = int((nztm.NORTH - n_max) // nztm.RES)
    gy1 = int((nztm.NORTH - n_min) // nztm.RES)
    k = int(nztm.RES / cell)
    for gy in range(gy0, gy1 + 1):
        for gx in range(gx0, gx1 + 1):
            if coarse[gy, gx] <= 0:
                continue
            # The fine samples inside this coarse cell (and a sample's margin).
            c0 = int((nztm.WEST + gx * nztm.RES - e_min) / cell) - 1
            r0 = int((n_max - (nztm.NORTH - gy * nztm.RES)) / cell) - 1
            if c0 + k + 2 <= 0 or r0 + k + 2 <= 0 or c0 >= w or r0 >= h:
                continue
            block = mainland[max(r0, 0):max(r0 + k + 2, 0), max(c0, 0):max(c0 + k + 2, 0)]
            inside = 0 <= c0 and c0 + k + 2 <= w and 0 <= r0 and r0 + k + 2 <= h
            if inside and not block.any() and near_island[r0:r0 + k + 2, c0:c0 + k + 2].any():
                sink.append([gx, gy])

    print(f"{group['id']}: {len(crops)} pieces ({len(islands)} islands) in a {atlas.shape[1]} x {atlas.shape[0]} atlas at {cell:g} m, "
          f"{keep.sum() * cell * cell / 1e4:.0f} ha, highest {hts.max():.0f} m; {len(sink)} coarse cells sunk")
    return {
        "id": group["id"],
        "name": group["name"],
        "file": file,
        "cell": cell,
        "deepen": group["deepen"],
        "foot": group["foot"],
        # Full-resolution 250 m heightmap cells (x, y) to sink below the sea.
        "sink": sink,
        # NZTM metres of each piece's north-west corner (samples are cell
        # centres), its size in samples, and where it sits in the atlas.
        "pieces": [
            {"west": e_min + c0 * cell, "north": n_max - r0 * cell, "width": int(c.shape[1]), "height": int(c.shape[0]), "ax": ax, "ay": ay}
            for (r0, c0), c, (ax, ay) in zip(rects, crops, at)
        ],
    }


def main():
    coarse = coarse_heights()
    manifest = [bake(g, coarse) for g in GROUPS]
    with open(os.path.join(OUT, "islands.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
