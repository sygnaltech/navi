"""
Theme 1 — "New Zealand": the country as a hiker sees it from the air.

    python map-bake/render_nz.py

A photographic look: NASA Blue Marble colour for land cover, brought out with
relief from the elevation model so ridgelines, valleys and river terraces read
at every zoom; crisp snowfields on the alps; each lake in its own real colour
(the glacial turquoise of Tekapo and Pukaki comes straight from the imagery);
the seafloor shaded by depth, so the continental shelf and the Hikurangi
Trough are visible offshore.

Writes .cache/theme_nz.png (full resolution) plus previews.
"""
import os

import numpy as np
from PIL import Image
from scipy import ndimage

import nztm
from common import (CACHE, fractal_noise, hillshade, lake_colours, load_terrain, ramp,
                    river_layer, save_crop, save_preview, slope_deg, smoothstep)


SEA_RAMP = [
    (-6000, (0.020, 0.075, 0.150)),
    (-3000, (0.030, 0.105, 0.200)),
    (-1200, (0.040, 0.150, 0.265)),
    (-400, (0.050, 0.205, 0.330)),
    (-130, (0.070, 0.300, 0.420)),
    (-50, (0.095, 0.375, 0.465)),
    (-15, (0.160, 0.470, 0.520)),
    (0, (0.250, 0.560, 0.560)),
]


def main():
    dem, land, lakes, acc, rivers = load_terrain()
    sat = np.load(os.path.join(CACHE, "grid_rgb.npy")).astype(np.float32)
    h, w = dem.shape
    landf = land.astype(np.float32)
    noise = fractal_noise(dem.shape, octaves=(4, 16, 64), seed=11)

    # ── relief ────────────────────────────────────────────────────────────
    ex = 1.35
    shade = (0.55 * hillshade(dem, 315, 42, ex) + 0.20 * hillshade(dem, 260, 50, ex)
             + 0.15 * hillshade(dem, 10, 55, ex) + 0.10 * hillshade(dem, 0, 88, ex))
    flat = hillshade(np.zeros_like(dem[:2, :2]), 315, 42)[0, 0] * 0.55 + 0.20 * np.sin(np.radians(50)) \
        + 0.15 * np.sin(np.radians(55)) + 0.10
    shade = shade / flat                                  # 1.0 on flat ground
    # Ambient occlusion from local relief: valleys darker, ridges lit.
    relief = dem - ndimage.gaussian_filter(dem, 6)
    relief2 = dem - ndimage.gaussian_filter(dem, 24)
    ao = 1 + np.clip(relief / 300, -0.30, 0.18) + np.clip(relief2 / 1600, -0.12, 0.10)
    slope = slope_deg(dem)

    # ── land colour ───────────────────────────────────────────────────────
    # Landsat true colour is faithful but flat. Levels, then a saturation lift.
    col = sat / 255.0
    col = np.clip((col - 0.03) / 0.70, 0, 1) ** 0.88
    lum = col @ np.array([0.299, 0.587, 0.114], np.float32)
    col = lum[..., None] + (col - lum[..., None]) * 1.02
    # WELD's greens run toward lime; pull them to the olive/bottle greens of
    # NZ bush and pasture, and warm the dry country slightly.
    col = col @ np.array([[0.92, 0.04, 0.02],
                          [0.10, 0.84, 0.04],
                          [0.00, 0.06, 0.92]], np.float32).T
    col = np.clip(col, 0, 1)
    col *= (1 + 0.03 * noise)[..., None]

    # Bare rock on the steepest high faces.
    rock = np.array([0.56, 0.53, 0.49], np.float32)
    rocky = smoothstep(34, 52, slope) * smoothstep(600, 1600, dem) * 0.3
    col = col * (1 - rocky[..., None]) + rock * rocky[..., None]

    # Snow comes from the imagery itself (summer: only the permanent snow and
    # glaciers). A light synthetic layer only above ~2,400 m sharpens the
    # névés where Landsat's 30 m snow has been averaged down to 250 m.
    gy, gx = np.gradient(dem, nztm.RES)
    north_facing = np.clip(gy / (np.hypot(gx, gy) + 1e-6), -1, 1)  # +1 faces north
    line = 2400 + 200 * north_facing + 120 * noise
    snow = smoothstep(line - 100, line + 300, dem) * (1 - smoothstep(48, 64, slope)) * 0.85
    sat_snow = smoothstep(0.66, 0.88, lum) * smoothstep(700, 1500, dem)
    snow = np.maximum(snow, sat_snow)
    snow_col = np.array([0.95, 0.97, 1.0], np.float32)
    col = col * (1 - 0.6 * snow[..., None]) + snow_col * 0.6 * snow[..., None]

    # Relief applied; snow shades more softly so glaciers keep their glow.
    k = (shade * ao)
    k = np.where(snow > 0.5, 0.45 + 0.55 * k, k)
    land_rgb = col * k[..., None]
    # Gentle aerial haze toward the lowlands keeps the image from going muddy.
    land_rgb = land_rgb * 0.94 + 0.04

    # ── rivers ────────────────────────────────────────────────────────────
    # Only the rivers a hiker would name: catchments over ~250 km². The
    # imagery already shows the smaller valleys through the relief.
    riv = river_layer(
        rivers,
        width_fn=lambda a: np.clip(0.5 + 0.7 * np.log10(a / 4000), 0.5, 2.4),
        min_acc=4000, lakes=lakes)
    river_col = np.array([0.30, 0.50, 0.58], np.float32)
    strength = np.clip(riv * 0.65, 0, 1)[..., None]
    land_rgb = land_rgb * (1 - strength) + river_col * strength

    # ── lakes ─────────────────────────────────────────────────────────────
    # Each lake keeps its own Landsat colour — Tekapo and Pukaki's glacial
    # flour turquoise, Te Anau's deep blue — with a gentle lift.
    lake_rgb, _ = lake_colours(lakes, sat)
    lake_rgb = np.nan_to_num(lake_rgb) / 255.0
    llum = lake_rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    lake_rgb = np.clip(llum[..., None] + (lake_rgb - llum[..., None]) * 1.25, 0, 1)
    lake_rgb = np.clip(lake_rgb * 1.2, 0, 1)
    # Deep lakes (Taupō) come out near-black in the imagery; floor them at a
    # deep-water blue so every lake still reads as water.
    lake_rgb = np.maximum(lake_rgb, np.array([0.07, 0.22, 0.36], np.float32))
    shore = ndimage.distance_transform_edt(lakes)
    lake_rgb = lake_rgb * (1 + 0.12 * np.exp(-shore / 2.0))[..., None]

    # ── sea ───────────────────────────────────────────────────────────────
    # Seafloor relief: sharp on the shelf, heavily softened in deep water,
    # where the source has tile seams and striping near 180°E.
    deepw = smoothstep(150, 1500, -dem)
    abyss = smoothstep(1800, 3500, -dem)
    bathy = (ndimage.gaussian_filter(dem, 4.5) * (1 - deepw)
             + ndimage.gaussian_filter(dem, 10) * deepw * (1 - abyss)
             # The source's deep-water defects are north-south stripes (tile
             # columns from different surveys), so blur mostly across them.
             + ndimage.gaussian_filter(dem, (14, 48)) * deepw * abyss)
    depth = np.minimum(bathy * smoothstep(0, 60, -dem) + dem * (1 - smoothstep(0, 60, -dem)), 0)
    sea = ramp(depth, SEA_RAMP)
    sea_shade = hillshade(bathy, 315, 45, 3.5) / np.sin(np.radians(45))
    sea = sea * (0.78 + 0.22 * np.clip(sea_shade, 0, 1.6))[..., None]
    coast_d = ndimage.distance_transform_edt(~land)
    sea = sea + np.array([0.08, 0.12, 0.10]) * np.exp(-coast_d / 2.5)[..., None] * 0.5
    sea *= (1 + 0.025 * noise)[..., None]

    # ── composite ─────────────────────────────────────────────────────────
    # Soft-edged coast: the land mask is antialiased with a light blur.
    lm = ndimage.gaussian_filter(landf, 0.7)[..., None]
    rgb = sea * (1 - lm) + land_rgb * lm
    lk = ndimage.gaussian_filter(lakes.astype(np.float32), 0.6)[..., None]
    rgb = rgb * (1 - lk) + lake_rgb * lk

    rgb = np.clip(rgb, 0, 1) ** (1 / 1.04)
    out = (rgb * 255 + 0.5).astype(np.uint8)
    Image.fromarray(out).save(os.path.join(CACHE, "theme_nz.png"), optimize=False, compress_level=1)

    save_preview(out, "preview_nz.png")
    for name, lat, lon in [("cook", -43.75, 170.1), ("queenstown", -45.0, 168.7), ("tongariro", -39.2, 175.6)]:
        x, y = nztm.to_pixel(lat, lon)
        save_crop(out, f"crop_nz_{name}.png", int(x) - 600, int(y) - 450, 1200, 900)
    print("theme_nz.png", out.shape)


if __name__ == "__main__":
    main()
