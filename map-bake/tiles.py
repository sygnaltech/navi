"""
Stage 4: cut each rendered theme into a WebP tile pyramid for the browser.

    python map-bake/tiles.py [nz] [me]

Writes web/public/map/<theme>/<z>/<x>/<y>.webp and web/public/map/<theme>/poster.webp.

Zoom MAX_Z is the full 250 m/px render; each level below halves it. Tiles on
the right and bottom edges are padded with transparency to the full 256 px,
because Leaflet stretches every tile image to the tile size.
"""
import os
import sys

from PIL import Image

import nztm

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
OUT = os.path.join(HERE, "..", "web", "public", "map")

MAX_Z = 4  # mirrored as MAX_NATIVE_ZOOM in web/src/lib/map/grid.ts
QUALITY = {"nz": 80, "me": 80}

Image.MAX_IMAGE_PIXELS = None


def cut(theme):
    src = Image.open(os.path.join(CACHE, f"theme_{theme}.png")).convert("RGB")
    assert src.size == (nztm.WIDTH, nztm.HEIGHT), src.size
    total = 0
    count = 0
    for z in range(MAX_Z, -1, -1):
        scale = 2 ** (MAX_Z - z)
        w, h = -(-nztm.WIDTH // scale), -(-nztm.HEIGHT // scale)
        level = src if scale == 1 else src.resize((w, h), Image.Resampling.LANCZOS)
        for tx in range(-(-w // nztm.TILE)):
            d = os.path.join(OUT, theme, str(z), str(tx))
            os.makedirs(d, exist_ok=True)
            for ty in range(-(-h // nztm.TILE)):
                box = (tx * nztm.TILE, ty * nztm.TILE, min(w, (tx + 1) * nztm.TILE), min(h, (ty + 1) * nztm.TILE))
                tile = level.crop(box)
                if tile.size != (nztm.TILE, nztm.TILE):
                    pad = Image.new("RGBA", (nztm.TILE, nztm.TILE), (0, 0, 0, 0))
                    pad.paste(tile, (0, 0))
                    tile = pad
                path = os.path.join(d, f"{ty}.webp")
                tile.save(path, "WEBP", quality=QUALITY[theme], method=6)
                total += os.path.getsize(path)
                count += 1
        print(f"  {theme} z{z}: {w}x{h}")
    poster = src.resize((nztm.WIDTH // 4, nztm.HEIGHT // 4), Image.Resampling.LANCZOS)
    poster.save(os.path.join(OUT, theme, "poster.webp"), "WEBP", quality=78, method=6)
    print(f"{theme}: {count} tiles, {total / 1e6:.1f} MB")


if __name__ == "__main__":
    for t in sys.argv[1:] or ["nz", "me"]:
        cut(t)
