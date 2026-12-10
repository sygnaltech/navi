"""
Data for the WebGL map at /explore2 — terrain and land cover as DATA, not pictures.

    python map-bake/export3d.py     (after terrain.py; also run by run.py)

The 3D map draws no photographs and no pre-rendered images: every pixel is
synthesised live in a shader from the layers written here. They are on the
same NZTM grid as everything else (nztm.py), at half its resolution (500 m).

Writes web/public/map3d/, all lossless WebP, RGB only — no alpha channel,
because browsers premultiply image alpha and would zero the other channels
wherever a layer stored in alpha is 0:
  height.webp  R,G  elevation, metres = R*256 + G - 8000 (1 m steps; seafloor
                    included). 1 m is finer than the GPU keeps it anyway: the
                    browser holds heights as half floats, ~2 m steps at altitude.
               B    land fraction (antialiased coastline)
  cover.webp   R    lake fraction
               G    native forest density
               B    river strength
  extra.webp   R    dryness: 0 green pasture .. 1 tussock and dry grass
               G    distance from the coast over the sea, in 500 m cells x 2
               B    on land: permanent snow and glacier ice;
                    in lakes: 0 clear and deep .. 1 milky glacial turquoise

The land-cover classes (forest, dryness, ice, glacial lakes) are classified
from the Landsat composite; the classes, not its colours, are what ships.
"""
import os

import numpy as np
from PIL import Image
from scipy import ndimage

import nztm
from common import CACHE, load_terrain, river_layer, smoothstep

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "web", "public", "map3d")


def half(a):
    """2x2 box downsample."""
    h, w = a.shape[:2]
    return a[: h // 2 * 2, : w // 2 * 2].reshape(h // 2, 2, w // 2, 2, *a.shape[2:]).mean(axis=(1, 3))


def u8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def main():
    os.makedirs(OUT, exist_ok=True)
    dem, land, lakes, acc, rivers = load_terrain()
    sat = np.load(os.path.join(CACHE, "grid_rgb.npy")).astype(np.float32)
    landf = land.astype(np.float32)

    h = half(dem)

    # ── land cover ────────────────────────────────────────────────────────
    lum = sat @ np.array([0.299, 0.587, 0.114], np.float32)
    r, g, b = sat[..., 0], sat[..., 1], sat[..., 2]
    forest = ((lum < 62) & (g > r * 1.12) & land & ~lakes & (dem < 1300)).astype(np.float32)
    forest = ndimage.gaussian_filter(forest, 1.5)
    gr = g / np.maximum(r, 1)
    dry = smoothstep(1.32, 1.05, gr) * smoothstep(55, 105, lum) * land
    dry = ndimage.gaussian_filter(dry, 1.5)
    ice = (smoothstep(150, 200, lum) * smoothstep(900, 1600, dem) * land).astype(np.float32)
    ice = ndimage.gaussian_filter(ice, 1.0)

    riv = river_layer(
        rivers,
        width_fn=lambda a: np.clip(0.6 + 0.8 * np.log10(a / 600), 0.6, 3.0),
        min_acc=600, lakes=lakes)

    lake_h = half(lakes.astype(np.float32))
    land_frac = half(landf)

    v = np.clip(np.round(h + 8000.0), 0, 65535).astype(np.uint32)
    height = np.stack([(v >> 8).astype(np.uint8), (v & 255).astype(np.uint8), u8(land_frac)], -1)
    cover = np.stack([u8(lake_h), u8(half(forest)), u8(half(riv))], -1)

    coast = ndimage.distance_transform_edt(~(land_frac > 0.5)).astype(np.float32)  # 500 m cells
    lab, n = ndimage.label(lakes)
    mean_b = ndimage.mean(b, lab, range(1, n + 1))
    glacial = np.concatenate([[0], np.clip((np.nan_to_num(mean_b) - 30) / 100, 0, 1)])[lab]
    glacial = half(ndimage.grey_dilation(glacial, size=5))  # reaches the antialiased shore
    in_lake = ndimage.binary_dilation(lake_h > 0.02, iterations=2)
    ice_or_glacial = np.where(in_lake, glacial, half(ice))
    extra = np.stack([u8(half(dry)), np.clip(coast * 2, 0, 255).astype(np.uint8), u8(ice_or_glacial)], -1)

    for name, arr in (("height", height), ("cover", cover), ("extra", extra)):
        path = os.path.join(OUT, f"{name}.webp")
        Image.fromarray(arr, "RGB").save(path, "WEBP", lossless=True, method=6)
        print(f"{name}.webp {os.path.getsize(path) / 1e6:.1f} MB", h.shape[::-1])


if __name__ == "__main__":
    main()
