"""
Data for the live map at /explore3 — terrain, seafloor and land cover as DATA.

    python map-bake/export_live.py     (after terrain.py; also run by run.py)

Like export3d.py (which feeds /explore2 and is left as it is), nothing written
here is a picture: the browser synthesises every pixel from these layers. What
is different:

  * Elevation at the grid's full 250 m — the source's own resolution — instead
    of 500 m, for sharper ridges and valleys. A 500 m copy is kept for phones.
  * A clean seafloor. The zoom-9 source has a corrupt tile column east of
    178.59°E (a false shallow shelf and a ghost island off East Cape, seen as
    a hard vertical seam in the sea) and tile striping in the abyss. Sea
    deeper than a few hundred metres, and all sea in that column, comes from
    the zoom-7 grid instead (fetch.py), feathered so no join is visible.
  * Soft land cover. Classes are continuous scores, blurred, never hard
    patches, so forest, grass and tussock blend the way they do on the ground.
  * Sky visibility (ambient occlusion), traced through the terrain here once
    so the browser does not have to.

Writes web/public/map3d/live/, all lossless WebP, RGB only (browsers
premultiply alpha, which would zero data stored beside a 0 alpha):
  height.webp     250 m  R,G elevation, metres = R*256 + G - 8000 (1 m steps)
                         B   land fraction (soft-edged coastline)
  height-lo.webp  500 m  the same, for small screens
  cover.webp      500 m  R lake, G native forest, B river
  extra.webp      500 m  R dryness (0 green pasture .. 1 tussock / dry grass)
                         G distance from the coast over the sea, 500 m cells x 2
                         B on land: snow and glacier ice;
                           in lakes: 0 clear and deep .. 1 milky glacial blue
  sky.webp        500 m  R sky visibility, 0 enclosed .. 1 open sky
                         G,B  unused (zero)
"""
import os

import numpy as np
from PIL import Image
from scipy import ndimage

import nztm
from common import CACHE, load_terrain, river_layer, smoothstep

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "web", "public", "map3d", "live")
OFFSET = 8000.0


def half(a):
    """2x2 box downsample."""
    h, w = a.shape[:2]
    return a[: h // 2 * 2, : w // 2 * 2].reshape(h // 2, 2, w // 2, 2, *a.shape[2:]).mean(axis=(1, 3))


def u8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def encode_height(h, land_frac):
    v = np.clip(np.round(h + OFFSET), 0, 65535).astype(np.uint32)
    return np.stack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), u8(land_frac)], -1)


def carve_inlets(dem, land):
    """
    Fiords and harbours the elevation source fills in. SRTM's voids over
    narrow water were interpolated from the walls, so Milford Sound or Akaroa
    Harbour read as low land. Their water is unmistakable in the Landsat
    colour — near-black in a fiord's shade, turquoise in a harbour — so low
    ground of that colour, connected to the open sea, becomes sea.
    """
    rgb = np.load(os.path.join(CACHE, "grid_rgb.npy")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    _, _, lakes, _, _ = load_terrain()
    look = ((b > g * 0.85) & (g > r * 1.6) & (lum < 115)) | (lum < 24)
    # Tidal flats and estuaries: the source has them as noise around 0 m,
    # which would flicker between land and water; they are drawn as sea.
    cand = ((look & (dem < 150)) | (dem < 2.5)) & ~lakes
    sea = ~land
    grown = ndimage.binary_propagation(sea, mask=cand | sea)
    # Close pinholes left by boats, wakes and mudflats.
    grown = ndimage.binary_closing(grown, iterations=2) | sea
    new = grown & land
    print("inlets carved from land:", int(new.sum()), "cells")
    return land & ~new


def seafloor(dem, land):
    """Zoom-9 near the coast, zoom-7 in deep water and east of the bad seam."""
    d7 = np.load(os.path.join(CACHE, "grid_dem7.npy"))
    e, n = nztm.grid_coords()
    _, lon = nztm.inverse(e, n)
    # The ghost island's last specks: nothing real lies east of East Island
    # (178.565°E), the easternmost land in the grid.
    land = land & (lon < 178.575)
    land = carve_inlets(dem, land)
    seam = smoothstep(178.50, 178.585, lon).astype(np.float32)
    deep = smoothstep(-150.0, -500.0, np.minimum(dem, d7)).astype(np.float32)
    w = np.maximum(seam, deep)
    sea = dem * (1 - w) + d7 * w
    # Zoom 7 is ~1 km: its coastal cells can read as land. The sea is sea.
    sea = np.minimum(sea, -2.0)
    # Carved inlets have no depth in the source: shelve them off from the
    # shore, deep in the middle of a fiord.
    carved = ~land & (dem >= -1)
    off = ndimage.distance_transform_edt(~land).astype(np.float32)
    sea = np.where(carved, np.minimum(sea, -np.clip(3 + 28 * off, 3, 250)), sea)
    # Nothing below the shelf needs to be sharp; soften what is left of the
    # source's striping, more the deeper it goes.
    soft = ndimage.gaussian_filter(sea, 6)
    k = smoothstep(-300.0, -1500.0, sea).astype(np.float32)
    sea = sea * (1 - k) + soft * k
    elev = np.where(land, dem, sea).astype(np.float32)
    # Round off the shoreline: the coast is drawn where the heightmap crosses
    # sea level, and raw 250 m cells make that a staircase up close. Blur
    # only the band within a few tens of metres of sea level.
    soft = ndimage.gaussian_filter(elev, 1.4)
    near = (1 - smoothstep(15.0, 60.0, np.abs(elev))).astype(np.float32)
    elev = elev * (1 - near) + soft * near
    return elev, land


def sky_visibility(h, cell=500.0, exaggeration=2.5):
    """
    Fraction of the sky dome each cell can see: horizon angles traced in 16
    directions out to 32 km, through terrain at the map's default relief.
    """
    h = h * exaggeration
    steps = [1, 2, 3, 4, 6, 8, 11, 16, 22, 32, 45, 64]
    pad = steps[-1]
    hp = np.pad(h, pad, mode="edge")
    rows, cols = h.shape
    occl = np.zeros_like(h)
    dirs = 16
    for k in range(dirs):
        a = 2 * np.pi * k / dirs
        best = np.zeros_like(h)
        for s in steps:
            dx, dy = int(round(s * np.cos(a))), int(round(s * np.sin(a)))
            dist = np.hypot(dx, dy) * cell
            shifted = hp[pad + dy: pad + dy + rows, pad + dx: pad + dx + cols]
            np.maximum(best, (shifted - h) / dist, out=best)
        occl += np.sin(np.arctan(best))
    return np.clip(1 - occl / dirs, 0, 1)


def main():
    os.makedirs(OUT, exist_ok=True)
    dem, land, lakes, acc, rivers = load_terrain()
    elev, land = seafloor(dem, land)
    sat = np.load(os.path.join(CACHE, "grid_rgb.npy")).astype(np.float32)
    # A soft coastline: the 0.5 contour of this is smooth at any zoom.
    land_frac = ndimage.gaussian_filter(land.astype(np.float32), 0.8)

    # ── land cover, as continuous scores ─────────────────────────────────
    lum = sat @ np.array([0.299, 0.587, 0.114], np.float32)
    r, g, b = sat[..., 0], sat[..., 1], sat[..., 2]
    gr = g / np.maximum(r, 1)
    on_land = (land & ~lakes).astype(np.float32)
    forest = smoothstep(72, 44, lum) * smoothstep(1.04, 1.22, gr) * smoothstep(1500, 1150, dem) * on_land
    forest = ndimage.gaussian_filter(forest.astype(np.float32), 2.2)
    dry = smoothstep(1.32, 1.05, gr) * smoothstep(55, 105, lum) * on_land
    dry = ndimage.gaussian_filter(dry.astype(np.float32), 3.0)
    ice = smoothstep(150, 200, lum) * smoothstep(900, 1600, dem) * on_land
    ice = ndimage.gaussian_filter(ice.astype(np.float32), 1.4)

    riv = river_layer(
        rivers,
        width_fn=lambda a: np.clip(0.6 + 0.8 * np.log10(a / 600), 0.6, 3.0),
        min_acc=600, lakes=lakes)

    lake_h = half(lakes.astype(np.float32))
    land_h = half(land_frac)
    h_lo = half(elev)

    cover = np.stack([u8(lake_h), u8(half(forest)), u8(half(riv))], -1)

    coast = ndimage.distance_transform_edt(~(land_h > 0.5)).astype(np.float32)  # 500 m cells
    lab, n = ndimage.label(lakes)
    mean_b = ndimage.mean(b, lab, range(1, n + 1))
    glacial = np.concatenate([[0], np.clip((np.nan_to_num(mean_b) - 30) / 100, 0, 1)])[lab]
    glacial = half(ndimage.grey_dilation(glacial, size=5))  # reaches the soft shore
    in_lake = ndimage.binary_dilation(lake_h > 0.02, iterations=2)
    ice_or_glacial = np.where(in_lake, glacial, half(ice))
    extra = np.stack([u8(half(dry)), np.clip(coast * 2, 0, 255).astype(np.uint8), u8(ice_or_glacial)], -1)

    sky = sky_visibility(np.maximum(h_lo, 0))
    zero = np.zeros_like(sky, np.uint8)
    sky_img = np.stack([u8(sky), zero, zero], -1)

    layers = (
        ("height", encode_height(elev, land_frac)),
        ("height-lo", encode_height(h_lo, land_h)),
        ("cover", cover),
        ("extra", extra),
        ("sky", sky_img),
    )
    for name, arr in layers:
        path = os.path.join(OUT, f"{name}.webp")
        Image.fromarray(arr, "RGB").save(path, "WEBP", lossless=True, method=6)
        print(f"{name}.webp {os.path.getsize(path) / 1e6:.1f} MB", arr.shape[1::-1])

    # Quick look for the bake log: the seafloor east of East Cape, shaded.
    crop = elev[1500:2700, 3700:4608]
    gy, gx = np.gradient(crop, 250.0)
    shade = np.clip(0.5 + (gx - gy) * 4, 0, 1)
    depth = np.clip(-crop / 3000, 0, 1)
    img = np.stack([shade * (1 - depth) * 255, shade * (1 - depth * 0.6) * 255, (0.4 + 0.6 * shade) * 255], -1)
    img[crop > 0] = (np.clip(shade[crop > 0], 0, 1)[:, None] * [180, 170, 140])
    Image.fromarray(img.astype(np.uint8)).save(os.path.join(CACHE, "preview_live_eastcape.png"))


if __name__ == "__main__":
    main()
