"""
Narration for the /explore3 tour from Microsoft Edge's online neural voices
(cloud; nothing local). The free route for choosing and trying a voice; see
the licensing note in the project docs before shipping it on a live site.

    python map-bake/tour_voice_edge.py            (or: npm run tour:voice:edge)
    python map-bake/tour_voice_edge.py --lang ja  (or: npm run tour:voice:edge:ja)

English reads web/src/data/map-tour.json and writes web/public/map3d/tour/.
Another language reads its translation, web/src/data/map-tour.<lang>.json
(stop id -> title and text), and writes web/public/map3d/tour/<lang>/; a stop
the translation leaves out is not recorded, and the page falls back to the
English text for it.

Optional: TOUR_EDGE_VOICE (default per language, below), TOUR_EDGE_RATE
(default -6%), --force to redo every stop. Needs `pip install edge-tts`.

Writes <stop id>.mp3 and manifest.json, the same files tour_voice.mjs (OpenAI)
writes for English, so the page plays either. A stop whose text and voice are
unchanged since its MP3 was made is skipped.
"""
import asyncio
import hashlib
import json
import os
import sys

import edge_tts

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
DATA = os.path.join(ROOT, "web", "src", "data")
TOUR = os.path.join(ROOT, "web", "public", "map3d", "tour")

# The narrator for each language when TOUR_EDGE_VOICE is not set.
VOICES = {
    "en": "en-US-ChristopherNeural",
    "ja": "ja-JP-KeitaNeural",
}


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


LANG = arg("--lang", "en")
if LANG not in VOICES and not os.environ.get("TOUR_EDGE_VOICE"):
    sys.exit(f"No default voice for '{LANG}': set TOUR_EDGE_VOICE or add it to VOICES.")
VOICE = os.environ.get("TOUR_EDGE_VOICE", VOICES.get(LANG))
RATE = os.environ.get("TOUR_EDGE_RATE", "-6%")
FORCE = "--force" in sys.argv
OUT = TOUR if LANG == "en" else os.path.join(TOUR, LANG)
# The progress marks are not in the Windows console's default code page.
sys.stdout.reconfigure(encoding="utf-8")


def load_stops():
    stops = json.load(open(os.path.join(DATA, "map-tour.json"), encoding="utf-8"))["stops"]
    if LANG == "en":
        return stops
    path = os.path.join(DATA, f"map-tour.{LANG}.json")
    words = json.load(open(path, encoding="utf-8"))["stops"]
    missing = [s["id"] for s in stops if s["id"] not in words]
    if missing:
        print("! not translated, left in English:", ", ".join(missing))
    return [{**s, **words[s["id"]]} for s in stops if s["id"] in words]


async def main():
    stops = load_stops()
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, "manifest.json")
    old = json.load(open(manifest_path, encoding="utf-8")) if os.path.exists(manifest_path) else {"stops": {}}
    manifest = {"model": "edge-neural", "lang": LANG, "voice": VOICE, "rate": RATE, "stops": {}}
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
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"manifest: {len(manifest['stops'])} stops, {LANG} {VOICE} {RATE}")


asyncio.run(main())
