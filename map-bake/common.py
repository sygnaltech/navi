"""Helpers shared by the theme renderers."""
import json
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import nztm

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")


def load_terrain():
    t = np.load(os.path.join(CACHE, "terrain.npz"))
    rivers = json.load(open(os.path.join(CACHE, "rivers.json")))
    return t["dem"], t["land"], t["lakes"], t["acc"], rivers


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def hillshade(dem, azimuth, altitude, exaggeration=1.0, cell=nztm.RES):
    """Lambertian shade in [0, 1] for one light. Azimuth in compass degrees."""
    gy, gx = np.gradient(dem * exaggeration, cell)
    # Image rows grow southwards, so north-facing slopes have gy > 0 here.
    az = np.radians(azimuth)
    alt = np.radians(altitude)
    lx, ly, lz = np.sin(az) * np.cos(alt), np.cos(az) * np.cos(alt), np.sin(alt)
    # Surface normal of z = f(x, y) with y pointing north: (-dz/dx, -dz/dy_north, 1).
    nx, ny, nz = -gx, gy, np.ones_like(dem)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.clip((nx * lx + ny * ly + nz * lz) / norm, 0, 1)


def slope_deg(dem, cell=nztm.RES):
    gy, gx = np.gradient(dem, cell)
    return np.degrees(np.arctan(np.hypot(gx, gy)))


def fractal_noise(shape, octaves=(8, 32, 128, 512), weights=None, seed=7):
    """Cheap value noise: random grids at several scales, upsampled and summed. ~[-1, 1]."""
    rng = np.random.default_rng(seed)
    h, w = shape
    weights = weights or [1.0 / (i + 1) for i in range(len(octaves))]
    out = np.zeros(shape, np.float32)
    for cell, wt in zip(octaves, weights):
        gh, gw = h // cell + 3, w // cell + 3
        g = rng.standard_normal((gh, gw)).astype(np.float32)
        up = ndimage.zoom(g, cell, order=3)[:h, :w]
        out += wt * up
    return out / (np.abs(out).max() + 1e-6)


def chaikin(xs, ys, iterations=2):
    pts = np.stack([xs, ys], 1).astype(np.float64)
    for _ in range(iterations):
        if len(pts) < 3:
            break
        q = 0.75 * pts[:-1] + 0.25 * pts[1:]
        r = 0.25 * pts[:-1] + 0.75 * pts[1:]
        mid = np.empty((len(q) * 2, 2))
        mid[0::2], mid[1::2] = q, r
        pts = np.vstack([pts[:1], mid, pts[-1:]])
    return pts


def river_layer(rivers, width_fn, min_acc, supersample=3, lakes=None):
    """
    Rasterise river centrelines to a float alpha layer at grid resolution.

    Lines are Chaikin-smoothed (D8 routing moves in 45° steps, which reads as a
    staircase), drawn at `supersample`x with round joins, then downsampled —
    that is the anti-aliasing. width_fn(acc) -> width in output pixels.
    """
    s = supersample
    img = Image.new("L", (nztm.WIDTH * s, nztm.HEIGHT * s), 0)
    dr = ImageDraw.Draw(img)
    for r in rivers:
        acc = np.asarray(r["acc"])
        if acc.max() < min_acc:
            continue
        pts = chaikin(np.asarray(r["x"]) + 0.5, np.asarray(r["y"]) + 0.5)
        # Acc per smoothed vertex: interpolate along the index.
        a = np.interp(np.linspace(0, len(acc) - 1, len(pts)), np.arange(len(acc)), acc)
        w = width_fn(a)
        # Draw in runs of near-constant width so the line tapers downstream.
        start = 0
        for i in range(1, len(pts) + 1):
            if i == len(pts) or abs(w[i] - w[start]) > 0.25:
                seg = pts[start:i + 1] * s if i < len(pts) else pts[start:i] * s
                if len(seg) >= 2 and w[start] > 0:
                    dr.line([tuple(p) for p in seg], fill=255, width=max(1, int(round(w[start] * s))), joint="curve")
                start = i
    alpha = np.asarray(img.resize((nztm.WIDTH, nztm.HEIGHT), Image.Resampling.BOX), dtype=np.float32) / 255
    if lakes is not None:
        alpha = alpha * ~lakes
    return alpha


def lake_colours(lakes, rgb):
    """Each lake gets the mean imagery colour of its own interior."""
    lab, n = ndimage.label(lakes)
    inner = ndimage.binary_erosion(lakes, iterations=2)
    col = np.zeros(lakes.shape + (3,), np.float32)
    for c in range(3):
        mean_in = ndimage.mean(rgb[..., c], np.where(inner, lab, 0), range(1, n + 1))
        mean_all = ndimage.mean(rgb[..., c], lab, range(1, n + 1))
        m = np.where(np.isnan(mean_in), mean_all, mean_in)
        lut = np.concatenate([[0], m])
        col[..., c] = lut[lab]
    return col, lab


def ramp(x, stops):
    """Piecewise-linear colour ramp. stops: [(value, (r, g, b)), ...] ascending."""
    vals = np.array([s[0] for s in stops], np.float32)
    out = np.zeros(x.shape + (3,), np.float32)
    for c in range(3):
        out[..., c] = np.interp(x, vals, np.array([s[1][c] for s in stops], np.float32))
    return out


def save_preview(rgb, name, step=6):
    Image.fromarray(np.clip(rgb[::step, ::step], 0, 255).astype(np.uint8)).save(os.path.join(CACHE, name))


def save_crop(rgb, name, x, y, w=1400, h=1000):
    Image.fromarray(np.clip(rgb[y:y + h, x:x + w], 0, 255).astype(np.uint8)).save(os.path.join(CACHE, name))
