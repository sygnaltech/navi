"""
NZTM2000 (EPSG:2193) — New Zealand's official Transverse Mercator — and the
one output grid every baked layer shares.

Why a real projection: the map has to be accurate in SIZE. Web Mercator, which
every slippy map uses, stretches the far south of the South Island about 20%
more than Northland, so distances and shapes are wrong by a visible amount at
this extent. NZTM is what LINZ and every NZ topo map use; at this scale its
error is far below one pixel.

The formulas are the standard series expansions (Snyder, "Map Projections — A
Working Manual", USGS PP 1395, pp. 61-64). The browser has a JavaScript twin
in web/src/lib/map/nztm.ts — keep the two in step.

The GRID is fixed here, once, and both themes are rendered onto it, which is
what guarantees the "New Zealand" and "Middle-earth" maps have the exact same
size and shape: a pin placed on one lands on the same pixel on the other.
"""
import numpy as np

# GRS80 ellipsoid
A = 6378137.0
F = 1 / 298.257222101
E2 = F * (2 - F)
EP2 = E2 / (1 - E2)

# NZTM2000 parameters
LON0 = np.radians(173.0)
K0 = 0.9996
FE = 1_600_000.0
FN = 10_000_000.0

_E4, _E6 = E2 * E2, E2 * E2 * E2
_M1 = 1 - E2 / 4 - 3 * _E4 / 64 - 5 * _E6 / 256
_M2 = 3 * E2 / 8 + 3 * _E4 / 32 + 45 * _E6 / 1024
_M3 = 15 * _E4 / 256 + 45 * _E6 / 1024
_M4 = 35 * _E6 / 3072


def _meridian_arc(phi):
    return A * (_M1 * phi - _M2 * np.sin(2 * phi) + _M3 * np.sin(4 * phi) - _M4 * np.sin(6 * phi))


def forward(lat, lon):
    """Degrees -> NZTM (easting, northing) in metres. Accepts arrays."""
    phi = np.radians(lat)
    lam = np.radians(lon)
    s, c = np.sin(phi), np.cos(phi)
    n = A / np.sqrt(1 - E2 * s * s)
    t = np.tan(phi) ** 2
    cc = EP2 * c * c
    a = (lam - LON0) * c
    m = _meridian_arc(phi)
    x = K0 * n * (a + (1 - t + cc) * a**3 / 6 + (5 - 18 * t + t * t + 72 * cc - 58 * EP2) * a**5 / 120)
    y = K0 * (m + n * np.tan(phi) * (a * a / 2 + (5 - t + 9 * cc + 4 * cc * cc) * a**4 / 24
                                    + (61 - 58 * t + t * t + 600 * cc - 330 * EP2) * a**6 / 720))
    return FE + x, FN + y


_E1 = (1 - np.sqrt(1 - E2)) / (1 + np.sqrt(1 - E2))


def inverse(east, north):
    """NZTM metres -> (lat, lon) degrees. Accepts arrays."""
    x = np.asarray(east, dtype=np.float64) - FE
    m = (np.asarray(north, dtype=np.float64) - FN) / K0
    mu = m / (A * _M1)
    e1 = _E1
    phi1 = (mu + (3 * e1 / 2 - 27 * e1**3 / 32) * np.sin(2 * mu)
            + (21 * e1**2 / 16 - 55 * e1**4 / 32) * np.sin(4 * mu)
            + (151 * e1**3 / 96) * np.sin(6 * mu)
            + (1097 * e1**4 / 512) * np.sin(8 * mu))
    s1, c1 = np.sin(phi1), np.cos(phi1)
    c1_ = EP2 * c1 * c1
    t1 = np.tan(phi1) ** 2
    n1 = A / np.sqrt(1 - E2 * s1 * s1)
    r1 = A * (1 - E2) / (1 - E2 * s1 * s1) ** 1.5
    d = x / (n1 * K0)
    phi = phi1 - (n1 * np.tan(phi1) / r1) * (
        d * d / 2
        - (5 + 3 * t1 + 10 * c1_ - 4 * c1_ * c1_ - 9 * EP2) * d**4 / 24
        + (61 + 90 * t1 + 298 * c1_ + 45 * t1 * t1 - 252 * EP2 - 3 * c1_ * c1_) * d**6 / 720)
    lam = LON0 + (d - (1 + 2 * t1 + c1_) * d**3 / 6
                  + (5 - 2 * c1_ + 28 * t1 - 3 * c1_ * c1_ + 8 * EP2 + 24 * t1 * t1) * d**5 / 120) / c1
    return np.degrees(phi), np.degrees(lam)


# ── the shared output grid ────────────────────────────────────────────────────
#
# 250 m per pixel at full resolution, 18 x 25 tiles of 256 px. Mainland NZ
# (North Cape to Stewart Island, Cape Egmont to East Cape) plus a sea margin.
# The Chathams are deliberately out: they would double the canvas for ocean.
#
# TILE, WIDTH and HEIGHT are mirrored in web/src/lib/map/grid.ts.
RES = 250.0
TILE = 256
WIDTH = 18 * TILE    # 4608 px = 1152 km
HEIGHT = 25 * TILE   # 6400 px = 1600 km
WEST = 1_009_000.0   # NZTM easting of the left edge
NORTH = 6_270_000.0  # NZTM northing of the top edge


def grid_coords(scale=1):
    """Easting/northing of every pixel CENTRE, for the grid at 1/scale resolution."""
    w, h, r = WIDTH // scale, HEIGHT // scale, RES * scale
    e = WEST + (np.arange(w) + 0.5) * r
    n = NORTH - (np.arange(h) + 0.5) * r
    return np.meshgrid(e, n)


def to_pixel(lat, lon):
    """Degrees -> full-resolution pixel (x, y)."""
    e, n = forward(lat, lon)
    return (e - WEST) / RES, (NORTH - n) / RES


if __name__ == "__main__":
    # Round-trip self-test and the corners in lat/lon, for the fetch bounds.
    for lat, lon in [(-34.43, 172.68), (-47.29, 167.54), (-37.69, 178.55), (-45.0, 166.4), (-41.29, 174.78)]:
        e, n = forward(lat, lon)
        la, lo = inverse(e, n)
        print(f"{lat:8.3f} {lon:8.3f} -> E{e:12.1f} N{n:12.1f} -> {la:9.5f} {lo:9.5f}  px {to_pixel(lat, lon)}")
    # Wellington check against LINZ: Beehive ≈ E1748900 N5428400
    corners = [(WEST, NORTH), (WEST + WIDTH * RES, NORTH), (WEST, NORTH - HEIGHT * RES), (WEST + WIDTH * RES, NORTH - HEIGHT * RES)]
    print("corners:", [tuple(np.round(inverse(e, n), 3)) for e, n in corners])
