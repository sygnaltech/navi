/**
 * Narration for the /explore3 tour: one MP3 per stop, spoken from
 * web/src/data/map-tour.json by OpenAI's speech API (cloud; nothing local).
 *
 *   OPENAI_API_KEY=… npm run tour:voice
 *
 * Optional: TOUR_TTS_MODEL (default gpt-4o-mini-tts), TOUR_TTS_VOICE (default
 * "sage"), --force to regenerate every stop.
 *
 * Writes web/public/map3d/tour/<stop id>.mp3 and manifest.json. A stop whose
 * text has not changed since its MP3 was made is skipped. The page uses the
 * MP3s when the manifest lists them, and the browser's own speech when not,
 * so the tour works before (or without) this step.
 */
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SCRIPT = join(ROOT, 'web', 'src', 'data', 'map-tour.json');
const OUT = join(ROOT, 'web', 'public', 'map3d', 'tour');
const MODEL = process.env.TOUR_TTS_MODEL || 'gpt-4o-mini-tts';
const VOICE = process.env.TOUR_TTS_VOICE || 'sage';
const FORCE = process.argv.includes('--force');

const STYLE =
  'A warm, unhurried documentary narrator with a gentle New Zealand accent. ' +
  'Sound genuinely delighted by the places, like a well-travelled guide talking to one person. ' +
  'Pronounce Māori names correctly and naturally (Aotearoa, Tāne Mahuta, Waipoua, Kaikōura, Ngāuruhoe, Whakaari, Pōhutu, Rakiura, tokoeka, hoiho, Kia ora, Ka kite anō). ' +
  'Leave a natural pause between sentences.';

const key = process.env.OPENAI_API_KEY;
if (!key) {
  console.error('OPENAI_API_KEY is not set. Set it in this shell and run again.');
  process.exit(1);
}

const {stops} = JSON.parse(readFileSync(SCRIPT, 'utf8'));
mkdirSync(OUT, {recursive: true});
const manifestPath = join(OUT, 'manifest.json');
const old = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {stops: {}};
const manifest = {model: MODEL, voice: VOICE, stops: {}};

for (const stop of stops) {
  const hash = createHash('sha256').update(`${MODEL}|${VOICE}|${STYLE}|${stop.text}`).digest('hex').slice(0, 16);
  const file = `${stop.id}.mp3`;
  const path = join(OUT, file);
  if (!FORCE && old.stops?.[stop.id]?.hash === hash && existsSync(path)) {
    manifest.stops[stop.id] = old.stops[stop.id];
    console.log(`= ${stop.id} (unchanged)`);
    continue;
  }
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({model: MODEL, voice: VOICE, input: stop.text, instructions: STYLE, response_format: 'mp3'}),
  });
  if (!res.ok) {
    console.error(`✗ ${stop.id}: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  manifest.stops[stop.id] = {file, hash};
  console.log(`✓ ${stop.id}`);
}

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest: ${Object.keys(manifest.stops).length} stops, ${MODEL} / ${VOICE}`);
