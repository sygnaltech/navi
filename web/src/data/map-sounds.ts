/**
 * Field recordings of the animals on /explore3, looped while a scene is
 * hovered. Files live in web/public/map3d/sounds/, cut and levelled from the
 * originals by map-bake/sounds.mjs.
 *
 * Every recording here is public domain or under a licence that allows
 * commercial use with credit (CC0, CC BY, CC BY-SA). The credits are shown in
 * the map's "Map data" panel, built from this list, which is what CC BY asks
 * for: never add a recording without its author, licence and source.
 */

export type SoundKey = 'sperm-whale' | 'humpback' | 'dolphins' | 'kiwi' | 'hoiho' | 'gannets' | 'albatross' | 'tui' | 'bellbird' | 'shire-tune';

export type Recording = {
  /** File name in /map3d/sounds/. */
  file: string;
  /** What is heard, for the credits. */
  what: string;
  author: string;
  licence: string;
  /** Page the recording and its licence were taken from. */
  source: string;
  /** Loudness relative to the other beds (1 = as cut). */
  level?: number;
  /** Play the clip whole as a call, then this many seconds' silence (min, max), instead of looping it. */
  gap?: [number, number];
};

const DOC = {
  author: 'Department of Conservation (NZ)',
  licence: 'Crown copyright, reused with credit',
  source: 'https://www.doc.govt.nz/nature/native-animals/birds/bird-songs-and-calls/',
};
const NOAA = {
  author: 'NOAA Fisheries, NEFSC Passive Acoustics Branch',
  licence: 'public domain',
  source: 'https://www.fisheries.noaa.gov/national/science-data/sounds-ocean-mammals',
};

export const SOUNDS: Partial<Record<SoundKey, Recording>> = {
  'sperm-whale': {
    file: 'sperm-whale.m4a', what: 'Sperm whale clicks', author: 'Kurzon', licence: 'CC0',
    source: 'https://commons.wikimedia.org/wiki/File:Sperm_Whale_Ordinary_Clicks.ogg',
    // Sharp clicks hit the peak limit well before the loudness target.
    level: 1.6,
  },
  humpback: {file: 'humpback.m4a', what: 'Humpback whale song', ...NOAA},
  dolphins: {file: 'dolphins.m4a', what: 'Bottlenose dolphin whistles', ...NOAA, gap: [1.5, 5]},
  kiwi: {file: 'kiwi.m4a', what: 'North Island brown kiwi, male and female', ...DOC},
  hoiho: {file: 'hoiho.m4a', what: 'Yellow-eyed penguin (hoiho)', ...DOC},
  gannets: {
    file: 'gannets.m4a', what: 'Australasian gannet colony, Cape Kidnappers',
    author: 'Mark Hauber, Cheryl Krull et al., University of Auckland', licence: 'CC BY-SA 3.0',
    source: 'https://commons.wikimedia.org/wiki/File:Australasian_Gannet_(Morus_serrator)_vocalizations_from_colony_at_Cape_Kidnappers,_New_Zealand.ogg',
  },
  tui: {file: 'tui.m4a', what: 'Tūī', ...DOC},
  bellbird: {file: 'bellbird.m4a', what: 'Bellbird (korimako)', ...DOC},
  // Music, not wildlife: a traditional tune, so the composition is public domain.
  'shire-tune': {
    file: 'shire-tune.m4a', what: 'Báidín Fheilimí (traditional Irish), tin whistle',
    author: 'Jules Grandgagnage', licence: 'CC BY-SA 4.0',
    source: 'https://commons.wikimedia.org/wiki/File:Baidin_Feidhlimidh_tinwhistleD.ogg',
    level: 0.55, gap: [3, 6],
  },
};
