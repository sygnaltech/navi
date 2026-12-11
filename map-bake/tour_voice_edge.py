"""
Narration for the /explore3 tour from Microsoft Edge's online neural voices
(cloud; nothing local). The free route for choosing and trying a voice; see
the licensing note in the project docs before shipping it on a live site.

    python map-bake/tour_voice_edge.py            (or: npm run tour:voice:edge)

Optional: TOUR_EDGE_VOICE (default en-US-ChristopherNeural), TOUR_EDGE_RATE
(default -6%), --force to redo every stop. Needs `pip install edge-tts`.

Writes web/public/map3d/tour/<stop id>.mp3 and manifest.json, the same files
tour_voice.mjs (OpenAI) writes, so the page plays either. A stop whose text
and voice are unchanged since its MP3 was made is skipped.
"""
import asyncio
import hashlib
import json
import os
import sys

import edge_tts

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
SCRIPT = os.path.join(ROOT, "web", "src", "data", "map-tour.json")
OUT = os.path.join(ROOT, "web", "public", "map3d", "tour")
VOICE = os.environ.get("TOUR_EDGE_VOICE", "en-US-ChristopherNeural")
RATE = os.environ.get("TOUR_EDGE_RATE", "-6%")
FORCE = "--force" in sys.argv
# The progress marks are not in the Windows console's default code page.
sys.stdout.reconfigure(encoding="utf-8")


async def main():
    stops = json.load(open(SCRIPT, encoding="utf-8"))["stops"]
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, "manifest.json")
    old = json.load(open(manifest_path, encoding="utf-8")) if os.path.exists(manifest_path) else {"stops": {}}
    manifest = {"model": "edge-neural", "voice": VOICE, "rate": RATE, "stops": {}}
    for stop in stops:
        key = f"edge|{VOICE}|{RATE}|{stop['text']}"
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
        name = f"{stop['id']}.mp3"
        path = os.path.join(OUT, name)
        prev = old.get("stops", {}).get(stop["id"])
        if not FORCE and prev and prev.get("hash") == digest and os.path.exists(path):
            manifest["stops"][stop["id"]] = prev
            print("=", stop["id"], "(unchanged)")
            continue
        await edge_tts.Communicate(stop["text"], VOICE, rate=RATE).save(path)
        manifest["stops"][stop["id"]] = {"file": name, "hash": digest}
        print("✓", stop["id"], os.path.getsize(path))
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(f"manifest: {len(manifest['stops'])} stops, {VOICE} {RATE}")


asyncio.run(main())
