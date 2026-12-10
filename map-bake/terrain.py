"""
Stage 2: everything both themes derive from the elevation.

    python map-bake/terrain.py

Reads .cache/grid_dem.npy (from reproject.py) and .cache/lakes.geojson.
Writes .cache/terrain.npz (clean elevation, land, lakes, flow accumulation)
and .cache/rivers.json (river centrelines as pixel polylines).
"""
import json
import os
import subprocess

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import nztm

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")

# Aoraki / Mount Cook is 3,724 m. Terrarium tiles carry the odd spike far above
# that (one reaches 14.5 km); anything over this is a defect, not a summit.
MAX_REAL_ELEV = 3760.0

# A river is drawn where its upstream catchment exceeds this many cells
# (one cell = 250 m x 250 m = 0.0625 km², so 320 cells ≈ 20 km²).
RIVER_MIN_CELLS = 320


def clean_dem(dem):
    dem = dem.copy()
    for _ in range(3):
        bad = dem > MAX_REAL_ELEV
        if not bad.any():
            break
        med = ndimage.median_filter(dem, size=9)
        dem[bad] = med[bad]
    dem = np.minimum(dem, MAX_REAL_ELEV)
    # Deep seafloor: soften. The source has striping near 180°E and tile seams
    # in abyssal data, and nothing down there needs to be sharp.
    deep = np.clip((-dem - 150) / 600, 0, 1).astype(np.float32)
    blurred = ndimage.gaussian_filter(dem, 5)
    return (dem * (1 - deep) + blurred * deep).astype(np.float32)


def raster_lakes():
    """Natural Earth lake polygons -> {name: bool mask}."""
    d = json.load(open(os.path.join(CACHE, "lakes.geojson"), encoding="utf-8"))
    out = {}
    for f in d["features"]:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        ring0 = polys[0][0]
        lon = sum(p[0] for p in ring0) / len(ring0)
        lat = sum(p[1] for p in ring0) / len(ring0)
        if not (165 < lon < 180 and -48 < lat < -34):
            continue
        img = Image.new("L", (nztm.WIDTH, nztm.HEIGHT), 0)
        dr = ImageDraw.Draw(img)
        for poly in polys:
            for k, ring in enumerate(poly):
                xs, ys = nztm.to_pixel(np.array([p[1] for p in ring]), np.array([p[0] for p in ring]))
                dr.polygon(list(zip(xs.tolist(), ys.tolist())), fill=0 if k else 255)
        name = f["properties"].get("name") or "lake"
        m = np.asarray(img) > 0
        out[name] = out[name] | m if name in out else m
    return out


def refine_lakes(dem, land, ne):
    """
    Natural Earth outlines are coarse. SRTM flattened every lake surface, so a
    lake is the connected flat at its surface level: grow each NE polygon into
    the flat it sits on. Then add smaller lakes NE does not carry, found purely
    by flatness.
    """
    lakes = np.zeros(dem.shape, bool)
    rng = ndimage.maximum_filter(dem, 3) - ndimage.minimum_filter(dem, 3)
    for name, poly in ne.items():
        core = ndimage.binary_erosion(poly, iterations=1) & land
        if core.sum() < 4:
            core = poly & land
        if not core.any():
            continue
        level = float(np.median(dem[core]))
        near = ndimage.binary_dilation(poly, iterations=10)
        flat = near & (np.abs(dem - level) < 1.5) & land
        lab, _ = ndimage.label(flat)
        ids = np.unique(lab[core & flat])
        grown = np.isin(lab, ids[ids > 0])
        if grown.sum() < 0.5 * poly.sum():
            # Shallow lowland lakes (Wairarapa) are not flattened cleanly in
            # the source; trust the published outline instead.
            grown = poly & land
        lakes |= grown | (core & (np.abs(dem - level) < 12))
        print(f"  {name:22s} surface {level:7.1f} m  NE {int(poly.sum()):6d} px -> {int((grown | core).sum()):6d} px")

    # Unlisted lakes: exactly flat, above sea level, at least ~1.5 km².
    flat = land & (rng < 0.05) & (dem > 2)
    flat = ndimage.binary_opening(flat, iterations=1)
    lab, n = ndimage.label(flat)
    sizes = ndimage.sum(flat, lab, range(1, n + 1))
    keep = np.isin(lab, np.nonzero(sizes >= 24)[0] + 1)
    extra = keep & ~lakes
    print(f"  + {int(ndimage.label(extra)[1])} unlisted flat-water bodies ({int(extra.sum())} px)")
    lakes |= keep
    lakes = ndimage.binary_closing(lakes, iterations=1) & land
    return lakes


def run_flow(dem, land):
    h, w = dem.shape
    z = np.where(land, dem, -np.inf).astype(np.float32)
    with open(os.path.join(CACHE, "flow_in.bin"), "wb") as f:
        f.write(np.array([w, h], np.int32).tobytes())
        f.write(z.tobytes())
    subprocess.run(["node", os.path.join(HERE, "flow.mjs")], check=True)
    raw = np.fromfile(os.path.join(CACHE, "flow_out.bin"), dtype=np.uint8)
    n = w * h
    receiver = raw[: n * 4].view(np.int32).reshape(h, w)
    acc = raw[n * 4:].view(np.float32).reshape(h, w)
    return receiver, acc


def trace_rivers(receiver, acc, lakes):
    """River cells -> polylines, each running from a source or confluence down
    to the next confluence, the sea, or a lake shore."""
    w = receiver.shape[1]
    rec = receiver.ravel()
    a = acc.ravel()
    lk = lakes.ravel()
    river = (a >= RIVER_MIN_CELLS) & ~lk
    idx = np.nonzero(river)[0]
    # In-degree among river cells
    tgt = rec[idx]
    ok = tgt >= 0
    indeg = np.bincount(tgt[ok][river[tgt[ok]]], minlength=a.size)
    starts = idx[indeg[idx] != 1]           # sources (0) and confluences (2+)
    lines = []
    seen = np.zeros(a.size, bool)
    for s in starts.tolist():
        if seen[s] and indeg[s] == 1:
            continue
        pts = [s]
        seen[s] = True
        c = s
        while True:
            r = int(rec[c])
            if r < 0:
                break
            pts.append(r)
            if not river[r] or indeg[r] != 1 or seen[r]:
                break
            seen[r] = True
            c = r
        if len(pts) >= 2:
            lines.append({
                "x": [p % w for p in pts],
                "y": [p // w for p in pts],
                "acc": [float(a[p]) for p in pts],
            })
    return lines


def remove_east_cape_ghost(dem):
    """
    The terrarium tiles east of 178.59°E (the zoom-9 tile seam just past East
    Cape) carry a false strip of land ~22 km x 110 km in open sea. Nothing in
    NZ lies east of East Cape at 178.55°E, so east of the seam, wherever the
    Blue Marble imagery clearly shows open water, it IS water. Confined to the
    seam on purpose: elsewhere the two sources agree and the elevation is the
    sharper coastline.
    """
    rgb = np.load(os.path.join(CACHE, "grid_bmng.npy")).astype(np.int16)
    water = (rgb[..., 2] > rgb[..., 1] + 4) & (rgb.sum(-1) < 200)
    water = ndimage.binary_erosion(water, iterations=2)
    e, n = nztm.grid_coords()
    _, lon = nztm.inverse(e, n)
    ghost = water & (lon > 178.58) & (dem > -30)
    print("east cape ghost land removed:", int((ghost & (dem > 0)).sum()), "px")
    dem = dem.copy()
    dem[ghost] = -60.0
    return dem


def main():
    dem = clean_dem(remove_east_cape_ghost(np.load(os.path.join(CACHE, "grid_dem.npy"))))
    land = dem > 0
    # Drop single-pixel islands and speckle; keep real islands (>= 3 cells).
    lab, n = ndimage.label(land)
    sizes = ndimage.sum(land, lab, range(1, n + 1))
    land = np.isin(lab, np.nonzero(sizes >= 3)[0] + 1)
    print("land cells:", int(land.sum()), f"({land.sum() * 0.0625:,.0f} km²)")

    lakes = refine_lakes(dem, land, raster_lakes())
    receiver, acc = run_flow(dem, land)
    rivers = trace_rivers(receiver, acc, lakes)
    print("river polylines:", len(rivers), "vertices:", sum(len(r["x"]) for r in rivers))

    np.savez_compressed(os.path.join(CACHE, "terrain.npz"), dem=dem, land=land, lakes=lakes, acc=acc)
    with open(os.path.join(CACHE, "rivers.json"), "w") as f:
        json.dump(rivers, f)

    # Previews
    s = 6
    pv = np.zeros(land[::s, ::s].shape + (3,), np.uint8)
    pv[land[::s, ::s]] = (90, 110, 70)
    pv[lakes[::s, ::s]] = (40, 120, 200)
    riv = ndimage.maximum_filter(acc, s) >= RIVER_MIN_CELLS * 4
    pv[(riv & land)[::s, ::s] & ~lakes[::s, ::s]] = (120, 200, 255)
    Image.fromarray(pv).save(os.path.join(CACHE, "preview_terrain.png"))


if __name__ == "__main__":
    main()
