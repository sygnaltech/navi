"""
Download the source data for the map bake into map-bake/.cache/ (gitignored).

    python map-bake/fetch.py

Idempotent: a tile already on disk is not fetched again.

SOURCES — all free for commercial use; the attribution line in the page footer
must name them:

  * Elevation + seafloor depth: AWS Terrain Tiles ("terrarium" encoding),
    zoom 9 (~230 m/px at NZ latitudes). Composite of SRTM, GMTED, ETOPO1 and
    LINZ data. https://registry.opendata.aws/terrain-tiles/
  * Colour imagery: Landsat Global WELD annual true-colour composite (2000),
    zoom 10, with NASA Blue Marble Next Generation (zoom 8) to fill gaps.
    Both via NASA GIBS. Public domain (USGS/NASA). https://earthdata.nasa.gov/gibs
  * Lakes: Natural Earth 1:10m lakes. Public domain. https://naturalearthdata.com

Rivers are NOT downloaded — they are derived from the elevation in bake.py,
which gives a drainage network that lines up with the relief by construction.
"""
import math
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")

# Generous lat/lon box around the grid in nztm.py (its corners reach about
# 33.6S-48.1S, 164.9E-180.4E). Beyond 180E is open ocean and is edge-clamped.
LAT_N, LAT_S = -33.2, -48.4
LON_W, LON_E = 164.4, 179.999

UA = {"User-Agent": "map-bake/1.0 (static map renderer)"}

SOURCES = {
    "dem": (9, "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", "png"),
    # The same elevation at zoom 7 (~1 km/px), used only for the seafloor of
    # the live map (export_live.py). Zooms 8 and 9 carry a corrupt tile column
    # east of 178.59°E (a ghost island and a false shallow shelf off East
    # Cape); zoom 7 is built from the clean ocean grids. The deep seafloor is
    # no sharper than ~2 km in any source, so nothing is lost.
    "dem7": (7, "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", "png"),
    "bmng": (8, "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/"
                "GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg", "jpg"),
    # The colour layer actually used. Blue Marble above is a JULY composite —
    # southern winter, half the South Island under snow — and only 500 m. The
    # Global WELD annual composite is Landsat at 30 m, cloud-free, and reads as
    # summer: snow only on the high peaks and glaciers. Blue Marble stays as
    # the gap-filler for any pixel WELD has no data for.
    "weld": (10, "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
                 "Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/2000-12-01/"
                 "GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpeg", "jpg"),
}

FILES = {
    "lakes.geojson": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_lakes.geojson",
}


def tile_x(lon, z):
    return int((lon + 180) / 360 * 2**z)


def tile_y(lat, z):
    phi = math.radians(lat)
    return int((1 - math.log(math.tan(phi) + 1 / math.cos(phi)) / math.pi) / 2 * 2**z)


def tile_range(z):
    return (range(tile_x(LON_W, z), tile_x(LON_E, z) + 1),
            range(tile_y(LAT_N, z), tile_y(LAT_S, z) + 1))


def get(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return "cached"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    tmp = dest + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, dest)
    return "ok"


def main():
    jobs = []
    for name, (z, tpl, ext) in SOURCES.items():
        xs, ys = tile_range(z)
        print(f"{name}: z{z} x {xs.start}-{xs.stop - 1}, y {ys.start}-{ys.stop - 1} ({len(xs) * len(ys)} tiles)")
        for x in xs:
            for y in ys:
                jobs.append((tpl.format(z=z, x=x, y=y), os.path.join(CACHE, name, f"{z}_{x}_{y}.{ext}")))
    for fname, url in FILES.items():
        jobs.append((url, os.path.join(CACHE, fname)))

    failed = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        for (url, dest), result in zip(jobs, pool.map(lambda j: _safe(*j), jobs)):
            if result not in ("ok", "cached"):
                failed += 1
                print("FAIL", url, result, file=sys.stderr)
    print(f"{len(jobs) - failed}/{len(jobs)} present")
    sys.exit(1 if failed else 0)


def _safe(url, dest):
    try:
        return get(url, dest)
    except Exception as e:  # noqa: BLE001 — reported per file, retried on the next run
        return repr(e)


if __name__ == "__main__":
    main()
