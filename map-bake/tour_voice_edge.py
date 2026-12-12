"""
Narration for the /explore3 tours from Microsoft Edge's online neural voices
(cloud; nothing local). The free route for choosing and trying a voice; see
the licensing note in the project docs before shipping it on a live site.

    python map-bake/tour_voice_edge.py                       New Zealand, English
    python map-bake/tour_voice_edge.py --lang ja             New Zealand, Japanese
    python map-bake/tour_voice_edge.py --tour me             Middle-earth, English
    python map-bake/tour_voice_edge.py --tour me --lang ja   Middle-earth, Japanese

(or the matching `npm run tour:voice:edge…` scripts).

A tour is written in English in web/src/data/<file>.json and translated in
<file>.<lang>.json (stop id -> title and text). English is recorded into the
tour's folder under web/public/map3d/, other languages into <lang>/ beneath
it. A stop a translation leaves out is not recorded, and the page falls back
to the English text for it.

A script file may carry `say`: words respelled for the voice only (a name it
would misread), applied before recording. The page shows the text as written.

Optional: TOUR_EDGE_VOICE (default per tour and language, below),
TOUR_EDGE_RATE (default -6%), --force to redo every stop.
Needs `pip install edge-tts`.

Writes <stop id>.mp3 and manifest.json, the same files tour_voice.mjs (OpenAI)
writes for the English New Zealand tour, so the page plays either. A stop
whose spoken text and voice are unchanged since its MP3 was made is skipped.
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
PUBLIC = os.path.join(ROOT, "web", "public", "map3d")

# Each tour's script and where its recordings go.
TOURS = {
    "nz": {"script": "map-tour", "out": "tour"},
    "me": {"script": "map-tour-me", "out": "tour-me"},
}

# The narrator when TOUR_EDGE_VOICE is not set: by (tour, language), then
# by language.
VOICES = {
    ("me", "en"): "en-GB-RyanNeural",
    "en": "en-US-ChristopherNeural",
    "ja": "ja-JP-KeitaNeural",
}


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


TOUR = arg("--tour", "nz")
LANG = arg("--lang", "en")
if TOUR not in TOURS:
    sys.exit(f"Unknown tour '{TOUR}': one of {', '.join(TOURS)}.")
VOICE = os.environ.get("TOUR_EDGE_VOICE") or VOICES.get((TOUR, LANG)) or VOICES.get(LANG)
if not VOICE:
    sys.exit(f"No default voice for '{LANG}': set TOUR_EDGE_VOICE or add it to VOICES.")
RATE = os.environ.get("TOUR_EDGE_RATE", "-6%")
FORCE = "--force" in sys.argv
SCRIPT = TOURS[TOUR]["script"]
OUT = os.path.join(PUBLIC, TOURS[TOUR]["out"], *([] if LANG == "en" else [LANG]))
# The progress marks are not in the Windows console's default code page.
sys.stdout.reconfigure(encoding="utf-8")


def read(name):
    return json.load(open(os.path.join(DATA, name), encoding="utf-8"))


def load_stops():
    """The stops to record in LANG, and the respellings for the voice."""
    base = read(f"{SCRIPT}.json")
    if LANG == "en":
        return base["stops"], base.get("say", {})
    tr = read(f"{SCRIPT}.{LANG}.json")
    words = tr["stops"]
    missing = [s["id"] for s in base["stops"] if s["id"] not in words]
    if missing:
        print("! not translated, left in English:", ", ".join(missing))
    stops = [{**s, **words[s["id"]]} for s in base["stops"] if s["id"] in words]
    return stops, tr.get("say", {})


def spoken(text, say):
    # Longest first, so a respelling inside a longer one cannot cut it short.
    for word in sorted(say, key=len, reverse=True):
        text = text.replace(word, say[word])
    return text


async def main():
    stops, say = load_stops()
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, "manifest.json")
    old = json.load(open(manifest_path, encoding="utf-8")) if os.path.exists(manifest_path) else {"stops": {}}
    manifest = {"model": "edge-neural", "tour": TOUR, "lang": LANG, "voice": VOICE, "rate": RATE, "stops": {}}
    for stop in stops:
        text = spoken(stop["text"], say)
        key = f"edge|{VOICE}|{RATE}|{text}"
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
        name = f"{stop['id']}.mp3"
        path = os.path.join(OUT, name)
        prev = old.get("stops", {}).get(stop["id"])
        if not FORCE and prev and prev.get("hash") == digest and os.path.exists(path):
            manifest["stops"][stop["id"]] = prev
            print("=", stop["id"], "(unchanged)")
            continue
        await edge_tts.Communicate(text, VOICE, rate=RATE).save(path)
        manifest["stops"][stop["id"]] = {"file": name, "hash": digest}
        print("✓", stop["id"], os.path.getsize(path))
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"manifest: {len(manifest['stops'])} stops, {TOUR} {LANG} {VOICE} {RATE}")


asyncio.run(main())
