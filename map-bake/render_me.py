"""
Theme 2 — "Middle-earth": the same country, drawn as an old hand-inked map.

    python map-bake/render_me.py

Same grid, coastline, relief, lakes and rivers as the New Zealand theme —
every pin lands on the same pixel — but rendered as an antique: aged
parchment, mountains engraved as hachures (short pen strokes running downhill,
weighted by steepness, the way 19th-century surveyors drew relief), forests
stamped as little inked trees wherever the Landsat imagery shows native bush,
and the coast echoed by the ripple lines of a Tolkien-era chart.

Writes .cache/theme_me.png plus previews.
"""
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import nztm
from common import (CACHE, fractal_noise, hillshade, load_terrain, river_layer, save_crop,
                    save_preview, slope_deg, smoothstep)

SS = 2  # supersampling for the pen work

PAPER = np.array([0.925, 0.865, 0.735], np.float32)
PAPER_DARK = np.array([0.80, 0.68, 0.50], np.float32)
INK = np.array([0.20, 0.14, 0.09], np.float32)
INK_BLUE = np.array([0.20, 0.27, 0.32], np.float32)
SEA_WASH = np.array([0.73, 0.735, 0.655], np.float32)
HIGHLAND = np.array([0.62, 0.50, 0.34], np.float32)
LAKE_WASH = np.array([0.66, 0.72, 0.68], np.float32)
FOREST_WASH = np.array([0.66, 0.68, 0.50], np.float32)
FOREST_FILL = np.array([0.55, 0.58, 0.40], np.float32)


def blend(base, colour, alpha):
    a = np.clip(alpha, 0, 1)[..., None]
    return base * (1 - a) + colour * a


def parchment(shape):
    h, w = shape
    stains = fractal_noise(shape, octaves=(96, 256, 640), weights=[0.5, 1.0, 0.8], seed=3)
    fibre = fractal_noise(shape, octaves=(2, 6, 18), weights=[0.6, 0.8, 0.5], seed=5)
    tone = 0.5 + 0.5 * stains
    paper = blend(np.broadcast_to(PAPER, shape + (3,)).copy(), PAPER_DARK, 0.35 * smoothstep(0.55, 1.0, tone))
    paper *= (1 + 0.035 * fibre)[..., None]
    # Foxing: a scatter of small age spots.
    rng = np.random.default_rng(9)
    spots = np.zeros(shape, np.float32)
    for _ in range(260):
        y, x = rng.integers(0, h), rng.integers(0, w)
        spots[y, x] = rng.uniform(0.4, 1.0)
    spots = ndimage.gaussian_filter(spots, 7) * 120
    paper = blend(paper, PAPER_DARK * 0.9, np.clip(spots, 0, 0.35))
    # Burnt, darkened edges.
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    edge = np.minimum.reduce([xx, yy, w - 1 - xx, h - 1 - yy])
    edge = edge + 60 * stains
    burn = 1 - smoothstep(0, 260, edge)
    paper = blend(paper, np.array([0.45, 0.31, 0.17], np.float32), 0.55 * burn ** 1.8)
    return paper


def hachures(dem, land, lakes, shade):
    """Short downhill strokes on a jittered grid, drawn at SS x supersampling.
    Returns the ink coverage at grid resolution."""
    h, w = dem.shape
    sm = ndimage.gaussian_filter(dem, 1.2)
    gy, gx = np.gradient(sm, nztm.RES)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    rng = np.random.default_rng(21)
    spacing = 2.5
    ys, xs = np.mgrid[0:h:spacing, 0:w:spacing].astype(np.float32)
    ys += rng.uniform(-0.9, 0.9, ys.shape)
    xs += rng.uniform(-0.9, 0.9, xs.shape)
    ys, xs = np.clip(ys, 0, h - 1).ravel(), np.clip(xs, 0, w - 1).ravel()
    iy, ix = ys.astype(int), xs.astype(int)
    s = slope[iy, ix]
    keep = land[iy, ix] & ~lakes[iy, ix] & (s > 4)
    # Fewer, finer strokes on gentle ground: thin out by slope.
    keep &= rng.uniform(0, 1, keep.shape) < smoothstep(4, 15, s)
    ys, xs, s = ys[keep], xs[keep], s[keep]
    # np.gradient is per pixel axis, so (gx, gy) already points uphill in
    # pixel space; the stroke runs along it (it is drawn centred, so sign is moot).
    ddx, ddy = -gx[iy[keep], ix[keep]], -gy[iy[keep], ix[keep]]
    n = np.hypot(ddx, ddy) + 1e-9
    ddx, ddy = ddx / n, ddy / n
    shadow = 1 - shade[iy[keep], ix[keep]]
    length = (1.3 + 2.4 * smoothstep(5, 30, s)) * SS
    width = np.where((s > 20) | (shadow > 0.4), 2, 1)
    img = Image.new("L", (w * SS, h * SS), 0)
    dr = ImageDraw.Draw(img)
    for x, y, dx, dy, L, wd in zip(xs * SS, ys * SS, ddx, ddy, length, width):
        dr.line([(x - dx * L * 0.5, y - dy * L * 0.5), (x + dx * L * 0.5, y + dy * L * 0.5)], fill=255, width=int(wd))
    print(f"  hachures: {len(xs):,} strokes")
    return np.asarray(img.resize((w, h), Image.Resampling.BOX), dtype=np.float32) / 255


def trees(forest, slope, w, h):
    """Little inked trees stamped over the forests, back to front."""
    rng = np.random.default_rng(33)
    spacing = 6.2
    ys, xs = np.mgrid[0:h:spacing, 0:w:spacing].astype(np.float32)
    ys += rng.uniform(-1.8, 1.8, ys.shape)
    xs += rng.uniform(-1.8, 1.8, xs.shape)
    ys, xs = np.clip(ys, 0, h - 1).ravel(), np.clip(xs, 0, w - 1).ravel()
    iy, ix = ys.astype(int), xs.astype(int)
    keep = forest[iy, ix] & (slope[iy, ix] < 26)
    ys, xs = ys[keep], xs[keep]
    order = np.argsort(ys)          # draw top to bottom so nearer trees overlap
    img = Image.new("L", (w * SS, h * SS), 0)   # 0 none, 1 canopy, 2 ink
    dr = ImageDraw.Draw(img)
    for k in order:
        x, y = xs[k] * SS, ys[k] * SS
        r = rng.uniform(1.5, 2.1) * SS
        dr.line([(x, y + r * 0.4), (x, y + r * 1.5)], fill=2, width=max(1, SS // 2))
        dr.ellipse([x - r, y - r * 1.15, x + r, y + r * 0.6], fill=1, outline=2, width=max(1, SS // 2))
    a = np.asarray(img)
    canopy = np.asarray(Image.fromarray((a == 1).astype(np.uint8) * 255).resize((w, h), Image.Resampling.BOX),
                        dtype=np.float32) / 255
    ink = np.asarray(Image.fromarray((a == 2).astype(np.uint8) * 255).resize((w, h), Image.Resampling.BOX),
                     dtype=np.float32) / 255
    print(f"  trees: {len(xs):,}")
    return canopy, ink


def main():
    dem, land, lakes, acc, rivers = load_terrain()
    sat = np.load(os.path.join(CACHE, "grid_rgb.npy")).astype(np.float32)
    h, w = dem.shape
    landf = land.astype(np.float32)

    rgb = parchment(dem.shape)

    # ── sea: a faint wash, then ripple lines that echo the coast ─────────
    lm = ndimage.gaussian_filter(landf, 1.0)
    sea_a = (1 - lm) * 0.7
    rgb = blend(rgb, SEA_WASH * (rgb / PAPER), sea_a)
    d = ndimage.distance_transform_edt(~land).astype(np.float32)
    ripples = np.zeros_like(d)
    for i, di in enumerate([3.5, 8, 13.5, 20, 28, 38]):
        ripples += np.exp(-((d - di) / 0.6) ** 2) * (0.62 - 0.09 * i)
    rgb = blend(rgb, INK_BLUE, ripples * (1 - lm))

    # ── land: parchment, lightly lifted, with a sepia relief wash ────────
    shade = (0.6 * hillshade(dem, 315, 40, 1.4) + 0.4 * hillshade(dem, 280, 55, 1.4))
    shade = np.clip(shade / (0.6 * np.sin(np.radians(40)) + 0.4 * np.sin(np.radians(55))), 0, 1.3)
    land_rgb = rgb * 1.03
    # Ranges carry a sepia wash that deepens with height, so they read as
    # ranges even zoomed right out, where the pen strokes average to a tone.
    land_rgb = blend(land_rgb, HIGHLAND * (rgb / PAPER), smoothstep(150, 1800, dem) * 0.42)
    wash = np.clip(1 - shade, 0, 1)
    land_rgb = blend(land_rgb, INK * 1.5, wash * 0.5)
    # The very highest country goes back to bright paper, like snow on an old map.
    land_rgb = blend(land_rgb, PAPER * 1.06, smoothstep(2000, 2700, dem) * 0.55)

    slope = slope_deg(dem)
    lum = sat @ np.array([0.299, 0.587, 0.114], np.float32)
    forest = (lum < 62) & (sat[..., 1] > sat[..., 0] * 1.12) & land & ~lakes & (dem < 1100)
    forest = ndimage.gaussian_filter(forest.astype(np.float32), 2.0) > 0.5
    land_rgb = blend(land_rgb, FOREST_WASH * (rgb / PAPER), ndimage.gaussian_filter(forest.astype(np.float32), 1.5) * 0.45)

    hach = hachures(dem, land, lakes, np.clip(shade, 0, 1))
    land_rgb = blend(land_rgb, INK, hach * 0.88)

    canopy, tree_ink = trees(forest, slope, w, h)
    land_rgb = blend(land_rgb, FOREST_FILL, canopy * 0.5)
    land_rgb = blend(land_rgb, INK, tree_ink * 0.85)

    rgb = blend(rgb, land_rgb, lm)

    # ── lakes: wash, inner ripple, inked shore ───────────────────────────
    lk = ndimage.gaussian_filter(lakes.astype(np.float32), 0.8)
    rgb = blend(rgb, LAKE_WASH * (rgb / np.maximum(rgb.mean(-1, keepdims=True), 1e-3)) * 0.85 + LAKE_WASH * 0.15, lk * 0.8)
    din = ndimage.distance_transform_edt(lakes).astype(np.float32)
    rgb = blend(rgb, INK_BLUE, np.exp(-((din - 3.0) / 0.55) ** 2) * 0.45 * lakes)
    shore = 1 - smoothstep(0.0, 0.32, np.abs(lk - 0.5))
    rgb = blend(rgb, INK_BLUE * 0.8, shore * 0.85)

    # ── rivers: blue-black ink, many more than the photographic theme ────
    riv = river_layer(
        rivers,
        width_fn=lambda a: np.clip(0.45 + 0.6 * np.log10(a / 900), 0.45, 2.6),
        min_acc=900, lakes=lakes)
    rgb = blend(rgb, INK_BLUE, riv * 0.9)

    # ── coastline: a firm double line ────────────────────────────────────
    coast = 1 - smoothstep(0.0, 0.30, np.abs(lm - 0.5))
    rgb = blend(rgb, INK, coast * 0.95)
    inner = np.exp(-((ndimage.distance_transform_edt(land) - 2.6) / 0.5) ** 2) * land
    rgb = blend(rgb, INK, inner * 0.35)

    out = (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(out).save(os.path.join(CACHE, "theme_me.png"), compress_level=1)
    save_preview(out, "preview_me.png")
    for name, lat, lon in [("cook", -43.75, 170.1), ("queenstown", -45.0, 168.7), ("tongariro", -39.2, 175.6)]:
        x, y = nztm.to_pixel(lat, lon)
        save_crop(out, f"crop_me_{name}.png", int(x) - 600, int(y) - 450, 1200, 900)
    print("theme_me.png", out.shape)


if __name__ == "__main__":
    main()
