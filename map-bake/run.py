"""
Rebuild the /explore map tiles from scratch, in order.

    npm run map:bake            (from the repo root)
    python map-bake/run.py      (equivalent)

CPU only: numpy, scipy, Pillow and Node. No GPU, no model weights. About two
minutes after the first run; the first run also downloads ~95 MB of source
data into map-bake/.cache/ (gitignored).

Stages:
  fetch.py       download elevation, Landsat and Blue Marble tiles, lakes
  reproject.py   resample everything onto the one NZTM grid (nztm.py)
  terrain.py     clean elevation, land/sea, lakes, rivers (runs flow.mjs)
  render_nz.py   theme "New Zealand"  -> .cache/theme_nz.png
  render_me.py   theme "Middle-earth" -> .cache/theme_me.png
  tiles.py       cut both into web/public/map/<theme>/{z}/{x}/{y}.webp
  export3d.py    height + land-cover data for the WebGL map, web/public/map3d/
  export_live.py the same at 250 m with a clean seafloor, for /explore3,
                 web/public/map3d/live/
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STAGES = ["fetch.py", "reproject.py", "terrain.py", "render_nz.py", "render_me.py", "tiles.py", "export3d.py",
          "export_live.py"]

for stage in STAGES:
    print(f"\n── {stage}", flush=True)
    subprocess.run([sys.executable, os.path.join(HERE, stage)], cwd=HERE, check=True)
print("\nmap bake complete")
