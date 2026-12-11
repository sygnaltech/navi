/**
 * The animal recordings for /explore3: downloads each original (once, into
 * map-bake/.cache/sounds/), cuts the useful part, filters out hum and rumble,
 * levels the loudness and writes a small mono AAC file per animal into
 * web/public/map3d/sounds/.
 *
 * Some originals are supplied rather than downloaded, and live in media/audio/.
 *
 *   npm run sounds          (needs ffmpeg on PATH; --force re-downloads)
 *   npm run sounds -- --only=humpback,dolphins   (just these)
 *
 * Licences and credits are in web/src/data/map-sounds.ts — keep the two in
 * step: a recording added here must be credited there.
 */
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE = join(HERE, '.cache', 'sounds');
const OUT = join(ROOT, 'web', 'public', 'map3d', 'sounds');
const FORCE = process.argv.includes('--force');

const DOC = 'https://www.doc.govt.nz/globalassets/documents/conservation/native-animals/birds/bird-song/';
const NOAA = 'https://www.fisheries.noaa.gov/s3/2023-04/';

/** Source recordings supplied for the project, kept in the repo's media/audio/. */
const MEDIA = join(ROOT, 'media', 'audio');

/**
 * `parts` are joined with a short crossfade; `from`/`to` in seconds. A part is
 * either a `url` (downloaded once) or a local `file`; its own `filter` runs on
 * that part alone. `filter` is an ffmpeg audio filter run before levelling.
 */
const SOUNDS = [
  // The 15-20 s loops the map plays, cut from the supplied recordings.
  {key: 'sperm-whale', filter: 'highpass=f=60',
    // The densest run of clicks, over the sea's own low rumble.
    parts: [{file: join(MEDIA, 'sperm-whales.m4a'), from: 28, to: 46}]},
  {key: 'humpback', filter: 'highpass=f=90',
    // From 10 s: a loud splash just before. The source has its own edit at 24.6 s.
    parts: [{file: join(MEDIA, 'humpback-whales.m4a'), from: 10, to: 24.5}, {file: join(MEDIA, 'humpback-whales.m4a'), from: 24.8, to: 30}]},
  {key: 'dolphins',
    // A compilation with people talking over parts of it: only the two runs
    // of whistles with no speech under them, and everything below 1 kHz cut
    // (the water and boat rumble; the whistles all sit above it).
    parts: [
      {file: join(MEDIA, 'bottlenose-dolphins.m4a'), from: 35.5, to: 44.3, filter: 'highpass=f=1000,highpass=f=1000,highpass=f=1000'},
      {file: join(MEDIA, 'bottlenose-dolphins.m4a'), from: 105.7, to: 113.8, filter: 'highpass=f=1000,highpass=f=1000,highpass=f=1000'},
    ]},
  {key: 'hectors', filter: 'highpass=f=60',
    parts: [{file: join(MEDIA, 'hectors-dolphins.m4a'), from: 1, to: 19.5}]},
  {key: 'surf-break', filter: 'highpass=f=40',
    // Three sets breaking; the source has edits from 22 s on.
    parts: [{file: join(MEDIA, 'surfing.mp3'), from: 0.3, to: 19.5}]},
  // The previous whale and dolphin recordings, kept should we want them back.
  {key: 'sperm-whale-old', filter: 'highpass=f=150',
    parts: [{url: 'https://upload.wikimedia.org/wikipedia/commons/c/ca/Sperm_Whale_Ordinary_Clicks.ogg'}]},
  {key: 'humpback-old', filter: 'highpass=f=90',
    parts: [{url: `${NOAA}Meno-song-NOAA-PAGroup-13-humpback-clip.mp3`}]},
  {key: 'dolphins-old', filter: 'highpass=f=400',
    parts: [{url: `${NOAA}Tutr-multisound-NOAA-PAGroup-03-bottlenose-dolphin-clip.mp3`}]},
  {key: 'kiwi', filter: 'highpass=f=300',
    parts: [{url: `${DOC}male-ni-brown-kiwi.mp3`, from: 0.3, to: 34.5}, {url: `${DOC}female-ni-brown-kiwi.mp3`, from: 38, to: 110}]},
  {key: 'hoiho', filter: 'highpass=f=250',
    // From 32 s: a handling thump just before.
    parts: [{url: `${DOC}yellow-eyed-penguin.mp3`, from: 32, to: 125}]},
  {key: 'gannets', filter: 'highpass=f=200',
    parts: [{url: 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Australasian_Gannet_%28Morus_serrator%29_vocalizations_from_colony_at_Cape_Kidnappers%2C_New_Zealand.ogg'}]},
  {key: 'tui', filter: 'highpass=f=300',
    // After the dropout at ~51 s; the opening has a handling burst.
    parts: [{url: `${DOC}tui-song-50.mp3`, from: 53, to: 140}]},
  // The Shire's tune: the traditional Irish air Báidín Fheilimí on tin whistle.
  {key: 'shire-tune', filter: 'highpass=f=200',
    parts: [{url: 'https://upload.wikimedia.org/wikipedia/commons/7/71/Baidin_Feidhlimidh_tinwhistleD.ogg', from: 1.5, to: 51.3}]},
  {key: 'bellbird', filter: 'highpass=f=300',
    parts: [{url: `${DOC}bellbird-06.mp3`, from: 0.5, to: 90}]},
];

function run(cmd, args) {
  const r = spawnSync(cmd, args, {stdio: ['ignore', 'inherit', 'inherit']});
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status})`);
}

const LOUD = 'I=-20:TP=-2:LRA=20';

/**
 * Measure a filter graph's loudness, so the second pass can apply one fixed
 * gain: single-pass loudnorm rides the gain and blows up the first seconds.
 */
function measure(inputs, graph) {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', ...inputs.flatMap((f) => ['-i', f]),
    '-filter_complex', `${graph},loudnorm=${LOUD}:print_format=json[out]`, '-map', '[out]', '-f', 'null', '-',
  ], {encoding: 'utf8'});
  if (r.status !== 0) throw new Error(`ffmpeg measure failed (${r.status})`);
  const from = r.stderr.lastIndexOf('{');
  const m = JSON.parse(r.stderr.slice(from, r.stderr.indexOf('}', from) + 1));
  return `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
}

async function fetchOnce(url) {
  const name = decodeURIComponent(url.split('/').pop()).replace(/[^\w.-]+/g, '_');
  const path = join(CACHE, name);
  if (FORCE || !existsSync(path)) {
    const res = await fetch(url, {headers: {'User-Agent': 'map-bake/1.0 (sound loops for a map)'}});
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
    console.log(`  fetched ${name}`);
  }
  return path;
}

mkdirSync(CACHE, {recursive: true});
mkdirSync(OUT, {recursive: true});

// --only=key[,key]: cut just these, leaving every other file as it is.
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const todo = only ? SOUNDS.filter((s) => only.includes(s.key)) : SOUNDS;
if (only && todo.length !== only.length) throw new Error(`unknown sound in --only: ${only.join(', ')}`);

for (const s of todo) {
  console.log(s.key);
  const inputs = [];
  for (const p of s.parts) inputs.push(p.file ?? (await fetchOnce(p.url)));
  const chains = s.parts.map((p, i) => {
    const trim = p.from !== undefined || p.to !== undefined ? `atrim=${p.from ?? 0}${p.to !== undefined ? `:${p.to}` : ''},asetpts=PTS-STARTPTS,` : '';
    return `[${i}:a]${trim}aformat=channel_layouts=mono,aresample=44100${p.filter ? `,${p.filter}` : ''}[p${i}]`;
  });
  let last = 'p0';
  for (let i = 1; i < s.parts.length; i++) {
    chains.push(`[${last}][p${i}]acrossfade=d=1.5[x${i}]`);
    last = `x${i}`;
  }
  const graph = `${chains.join(';')};[${last}]${s.filter ?? 'anull'}`;
  const level = measure(inputs, graph);
  run('ffmpeg', [
    '-v', 'error', '-y',
    ...inputs.flatMap((f) => ['-i', f]),
    '-filter_complex', `${graph},loudnorm=${LOUD}:${level},aresample=44100[out]`,
    '-map', '[out]', '-ac', '1', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart',
    join(OUT, `${s.key}.m4a`),
  ]);
}
console.log(`wrote ${todo.length} files to ${OUT}`);
