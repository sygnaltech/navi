/**
 * Pins for the interactive map at /explore — phase 1, static.
 *
 * Phase 2 will add the tours from the dataset; until then these are curated
 * points of interest. Coordinates are WGS84 decimal degrees (south negative).
 * Track lengths and durations are the Department of Conservation's published
 * figures.
 *
 * `area` is the slug of a region page (`/area/<slug>`) the place sits in, and
 * is only ever one of the slugs in REGION_PINS below — a pin must never link to
 * a region page that does not exist.
 */

export type ThemeId = 'nz' | 'me';

export type Category = {
  id: string;
  label: string;
  /** Plural label for the filter chips and drawer headings. */
  plural: string;
  /** Marker glyph — a key into the icon set in MapExplorer. */
  icon: 'boot' | 'peak' | 'star' | 'region' | 'ring' | 'clapper' | 'eye';
};

export type Place = {
  id: string;
  theme: ThemeId;
  category: string;
  name: string;
  /** Secondary line: the real place for a Middle-earth pin, the region otherwise. */
  sub?: string;
  lat: number;
  lon: number;
  blurb: string;
  /** Short facts row: distance, duration, height. */
  facts?: string[];
  area?: string;
};

export const CATEGORIES: Record<ThemeId, Category[]> = {
  nz: [
    {id: 'great-walk', label: 'Great Walk', plural: 'Great Walks', icon: 'boot'},
    {id: 'day-walk', label: 'Iconic walk', plural: 'Iconic walks', icon: 'star'},
    {id: 'summit', label: 'Summit', plural: 'Summits', icon: 'peak'},
    {id: 'region', label: 'Region', plural: 'Regions', icon: 'region'},
  ],
  me: [
    {id: 'realm', label: 'Filming location', plural: 'Filming locations', icon: 'clapper'},
    {id: 'experience', label: 'Experience', plural: 'Experiences', icon: 'ring'},
    {id: 'peril', label: 'Dark place', plural: 'Dark places', icon: 'eye'},
  ],
};

export const PLACES: Place[] = [
  // ── New Zealand · Great Walks ───────────────────────────────────────────
  {id: 'milford-track', theme: 'nz', category: 'great-walk', name: 'Milford Track', sub: 'Fiordland',
    lat: -44.8, lon: 167.78, facts: ['53.5 km', '4 days'], area: 'milford-sound',
    blurb: 'Rainforest valleys, the climb to Mackinnon Pass and Sutherland Falls on the way to Milford Sound.'},
  {id: 'routeburn-track', theme: 'nz', category: 'great-walk', name: 'Routeburn Track', sub: 'Fiordland & Mt Aspiring',
    lat: -44.73, lon: 168.17, facts: ['33 km', '2–4 days'], area: 'queenstown',
    blurb: 'An alpine crossing between two national parks, over Harris Saddle with views down the Hollyford.'},
  {id: 'kepler-track', theme: 'nz', category: 'great-walk', name: 'Kepler Track', sub: 'Fiordland',
    lat: -45.39, lon: 167.6, facts: ['60.1 km', '3–4 days'], area: 'te-anau',
    blurb: 'A loop from Lake Te Anau up onto open ridgelines above the Murchison Mountains.'},
  {id: 'hump-ridge-track', theme: 'nz', category: 'great-walk', name: 'Hump Ridge Track', sub: 'Southland',
    lat: -46.15, lon: 167.38, facts: ['61 km', '3 days'],
    blurb: 'Coastal forest, subalpine tops and historic viaducts on the edge of Te Waewae Bay.'},
  {id: 'rakiura-track', theme: 'nz', category: 'great-walk', name: 'Rakiura Track', sub: 'Stewart Island',
    lat: -46.86, lon: 168.08, facts: ['32 km', '3 days'],
    blurb: 'Golden beaches and podocarp forest on Stewart Island, with a good chance of kiwi.'},
  {id: 'paparoa-track', theme: 'nz', category: 'great-walk', name: 'Paparoa Track', sub: 'West Coast',
    lat: -42.21, lon: 171.45, facts: ['55.1 km', '2–3 days'], area: 'greymouth-west-coast',
    blurb: 'Along the Paparoa escarpment and down limestone gorges to Punakaiki.'},
  {id: 'heaphy-track', theme: 'nz', category: 'great-walk', name: 'Heaphy Track', sub: 'Kahurangi',
    lat: -40.93, lon: 172.3, facts: ['78.4 km', '4–6 days'], area: 'nelson-picton',
    blurb: 'Red tussock downs, nīkau palms and a wild West Coast finish through Kahurangi National Park.'},
  {id: 'abel-tasman', theme: 'nz', category: 'great-walk', name: 'Abel Tasman Coast Track', sub: 'Tasman',
    lat: -40.9, lon: 173.03, facts: ['60 km', '3–5 days'], area: 'nelson-picton',
    blurb: 'Golden bays, tidal crossings and clear water along the coast of Abel Tasman National Park.'},
  {id: 'tongariro-northern-circuit', theme: 'nz', category: 'great-walk', name: 'Tongariro Northern Circuit', sub: 'Tongariro',
    lat: -39.17, lon: 175.62, facts: ['43.1 km', '3–4 days'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'A circuit of Mt Ngauruhoe through craters, lava fields and the Emerald Lakes.'},
  {id: 'whanganui-journey', theme: 'nz', category: 'great-walk', name: 'Whanganui Journey', sub: 'Whanganui',
    lat: -39.45, lon: 175.05, facts: ['145 km', '5 days by canoe'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'The Great Walk you paddle: down the Whanganui River through deep, bush-clad gorges.'},
  {id: 'lake-waikaremoana', theme: 'nz', category: 'great-walk', name: 'Lake Waikaremoana', sub: 'Te Urewera',
    lat: -38.76, lon: 177.08, facts: ['46 km', '3–4 days'], area: 'hawkes-bay',
    blurb: 'Around the shores of the "sea of rippling waters" and over the Panekiri Bluff.'},

  // ── New Zealand · iconic walks ──────────────────────────────────────────
  {id: 'tongariro-alpine-crossing', theme: 'nz', category: 'day-walk', name: 'Tongariro Alpine Crossing', sub: 'Tongariro',
    lat: -39.138, lon: 175.66, facts: ['19.4 km', '1 day'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'New Zealand’s best-known day walk, past Red Crater and the Emerald Lakes.'},
  {id: 'hooker-valley', theme: 'nz', category: 'day-walk', name: 'Hooker Valley Track', sub: 'Aoraki / Mount Cook',
    lat: -43.7, lon: 170.1, facts: ['10 km return', '3 hours'],
    blurb: 'Swing bridges up to an iceberg lake at the foot of Aoraki.'},
  {id: 'mueller-hut', theme: 'nz', category: 'day-walk', name: 'Mueller Hut Route', sub: 'Aoraki / Mount Cook',
    lat: -43.7206, lon: 170.0646, facts: ['10.4 km return', 'overnight'],
    blurb: 'A steep climb to a hut on the Sealy Range, face to face with the Mueller Glacier.'},
  {id: 'roys-peak', theme: 'nz', category: 'day-walk', name: 'Roys Peak', sub: 'Wānaka',
    lat: -44.685, lon: 169.034, facts: ['16 km return', '5–6 hours'], area: 'queenstown',
    blurb: 'The ridge-top view over Lake Wānaka and Mt Aspiring.'},
  {id: 'ben-lomond', theme: 'nz', category: 'day-walk', name: 'Ben Lomond', sub: 'Queenstown',
    lat: -45.0, lon: 168.62, facts: ['11 km return', '6–8 hours'], area: 'queenstown',
    blurb: 'A summit climb straight out of Queenstown, above Lake Wakatipu and the Remarkables.'},
  {id: 'key-summit', theme: 'nz', category: 'day-walk', name: 'Key Summit', sub: 'Fiordland',
    lat: -44.81, lon: 168.12, facts: ['6.8 km return', '3 hours'], area: 'milford-sound',
    blurb: 'A short side trip off the Routeburn onto an alpine wetland with views over three valleys.'},
  {id: 'franz-josef', theme: 'nz', category: 'day-walk', name: 'Franz Josef Glacier', sub: 'Westland Tai Poutini',
    lat: -43.43, lon: 170.19, facts: ['5.4 km return', '1.5 hours'], area: 'greymouth-west-coast',
    blurb: 'Through a glacier-carved valley to a view of Kā Roimata o Hine Hukatere.'},
  {id: 'milford-sound', theme: 'nz', category: 'day-walk', name: 'Milford Sound / Piopiotahi', sub: 'Fiordland',
    lat: -44.65, lon: 167.88, area: 'milford-sound',
    blurb: 'Sheer walls, Mitre Peak and waterfalls dropping straight into the fiord.'},
  {id: 'queen-charlotte', theme: 'nz', category: 'day-walk', name: 'Queen Charlotte Track', sub: 'Marlborough Sounds',
    lat: -41.17, lon: 174.1, facts: ['73.5 km', '3–5 days'], area: 'nelson-picton',
    blurb: 'Ridges and bays between Ship Cove and Anakiwa, with boat-carried packs.'},
  {id: 'cathedral-cove', theme: 'nz', category: 'day-walk', name: 'Cathedral Cove', sub: 'Coromandel',
    lat: -36.8282, lon: 175.7905, facts: ['2.6 km return', '1.5 hours'], area: 'coromandel',
    blurb: 'A coastal walk to the great sea arch at Mautohe.'},
  {id: 'rangitoto', theme: 'nz', category: 'day-walk', name: 'Rangitoto Summit', sub: 'Hauraki Gulf',
    lat: -36.7864, lon: 174.86, facts: ['7 km return', '2 hours'], area: 'auckland',
    blurb: 'Lava fields and pōhutukawa forest to the crater rim of Auckland’s youngest volcano.'},

  // ── New Zealand · summits ───────────────────────────────────────────────
  {id: 'aoraki', theme: 'nz', category: 'summit', name: 'Aoraki / Mount Cook', sub: 'Southern Alps',
    lat: -43.595, lon: 170.1418, facts: ['3,724 m'],
    blurb: 'New Zealand’s highest mountain, at the heart of a national park of glaciers.'},
  {id: 'tititea', theme: 'nz', category: 'summit', name: 'Tititea / Mount Aspiring', sub: 'Mt Aspiring National Park',
    lat: -44.3819, lon: 168.73, facts: ['3,033 m'], area: 'queenstown',
    blurb: 'The "Matterhorn of the South", the highest peak outside the Aoraki massif.'},
  {id: 'tapuae-o-uenuku', theme: 'nz', category: 'summit', name: 'Tapuae-o-Uenuku', sub: 'Inland Kaikōura Range',
    lat: -41.98, lon: 173.67, facts: ['2,885 m'],
    blurb: 'The highest peak in the South Island outside the Southern Alps.'},
  {id: 'ruapehu', theme: 'nz', category: 'summit', name: 'Mount Ruapehu', sub: 'Tongariro',
    lat: -39.2817, lon: 175.5685, facts: ['2,797 m'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'The North Island’s highest point: an active volcano with a crater lake.'},
  {id: 'taranaki', theme: 'nz', category: 'summit', name: 'Taranaki Maunga', sub: 'Egmont National Park',
    lat: -39.2968, lon: 174.0634, facts: ['2,518 m'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'A near-perfect cone ringed by forest, visible from across the west coast.'},
  {id: 'ngauruhoe', theme: 'nz', category: 'summit', name: 'Mount Ngāuruhoe', sub: 'Tongariro',
    lat: -39.1569, lon: 175.6321, facts: ['2,291 m'], area: 'tongariro-ruapehu-taranaki',
    blurb: 'The youngest vent of the Tongariro volcano, a steep cone of scoria.'},

  // ── Middle-earth · filming locations ────────────────────────────────────
  {id: 'me-shire', theme: 'me', category: 'experience', name: 'The Shire', sub: 'Hobbiton Movie Set, Matamata',
    lat: -37.8721, lon: 175.6829, area: 'hobbiton-and-waikato',
    blurb: 'Hobbit holes, the Party Tree and the Green Dragon Inn on a working sheep farm.'},
  {id: 'me-mount-doom', theme: 'me', category: 'peril', name: 'Mount Doom', sub: 'Mt Ngāuruhoe, Tongariro',
    lat: -39.1569, lon: 175.6321, area: 'tongariro-ruapehu-taranaki',
    blurb: 'The volcano that stood in for Orodruin, seen up close from the Tongariro Alpine Crossing.'},
  {id: 'me-emyn-muil', theme: 'me', category: 'peril', name: 'Emyn Muil & Mordor', sub: 'Whakapapa, Mt Ruapehu',
    lat: -39.23, lon: 175.56, area: 'tongariro-ruapehu-taranaki',
    blurb: 'The jagged lava slopes where Frodo and Sam first met Gollum.'},
  {id: 'me-weathertop', theme: 'me', category: 'realm', name: 'Weathertop', sub: 'Port Waikato',
    lat: -37.39, lon: 174.73, area: 'hobbiton-and-waikato',
    blurb: 'Limestone country near the Waikato river mouth, used for the hills around Amon Sûl.'},
  {id: 'me-trollshaws', theme: 'me', category: 'realm', name: 'The Trollshaws', sub: 'Waitarere Forest',
    lat: -40.55, lon: 175.2,
    blurb: 'Pine forest near the Manawatū coast, where the hobbits were chased through the woods.'},
  {id: 'me-rivendell', theme: 'me', category: 'realm', name: 'Rivendell', sub: 'Kaitoke Regional Park',
    lat: -41.075, lon: 175.18,
    blurb: 'The forest river valley where Elrond’s house was built.'},
  {id: 'me-isengard-gardens', theme: 'me', category: 'realm', name: 'The Gardens of Isengard', sub: 'Harcourt Park, Upper Hutt',
    lat: -41.1, lon: 175.1,
    blurb: 'Parkland by the Hutt River, before Saruman cut it down.'},
  {id: 'me-outer-shire', theme: 'me', category: 'realm', name: 'Outer Shire', sub: 'Mount Victoria, Wellington',
    lat: -41.2963, lon: 174.7942,
    blurb: 'The wooded slope where the hobbits hid from the first Black Rider.'},
  {id: 'me-weta', theme: 'me', category: 'experience', name: 'Wētā Workshop', sub: 'Miramar, Wellington',
    lat: -41.3168, lon: 174.8211,
    blurb: 'The workshop that made the armour, weapons and creatures, open for tours.'},
  {id: 'me-dimholt', theme: 'me', category: 'peril', name: 'The Paths of the Dead', sub: 'Putangirua Pinnacles',
    lat: -41.452, lon: 175.238,
    blurb: 'Eroded earth pillars in the Aorangi range, used for the Dimholt Road.'},
  {id: 'me-ring-maker', theme: 'me', category: 'experience', name: 'The One Ring', sub: 'Jens Hansen, Nelson',
    lat: -41.2716, lon: 173.284, area: 'nelson-picton',
    blurb: 'The Nelson goldsmith who made the One Ring for the films.'},
  {id: 'me-edoras', theme: 'me', category: 'realm', name: 'Edoras', sub: 'Mount Sunday, Rangitata',
    lat: -43.6, lon: 171.0, area: 'christchurch',
    blurb: 'The rocky knoll in a high-country valley where Meduseld was built.'},
  {id: 'me-pelennor', theme: 'me', category: 'realm', name: 'Pelennor Fields', sub: 'Twizel',
    lat: -44.23, lon: 170.08,
    blurb: 'The Mackenzie Basin grassland where the battle for Minas Tirith was fought.'},
  {id: 'me-rohan', theme: 'me', category: 'realm', name: 'Rohan', sub: 'Poolburn, Central Otago',
    lat: -45.35, lon: 169.66, area: 'dunedin',
    blurb: 'Tussock and schist tors around Poolburn Reservoir, the plains of the Horse-lords.'},
  {id: 'me-lothlorien', theme: 'me', category: 'realm', name: 'Lothlórien & Isengard', sub: 'Paradise, Glenorchy',
    lat: -44.76, lon: 168.32, area: 'queenstown',
    blurb: 'Beech forest at the head of Lake Wakatipu, beneath the peaks around the Dart River.'},
  {id: 'me-bruinen', theme: 'me', category: 'realm', name: 'Ford of Bruinen', sub: 'Arrow River, Arrowtown',
    lat: -44.94, lon: 168.83, area: 'queenstown',
    blurb: 'Where Arwen outran the Ringwraiths and the river rose against them.'},
  {id: 'me-argonath', theme: 'me', category: 'realm', name: 'The Anduin & the Argonath', sub: 'Kawarau Gorge',
    lat: -45.02, lon: 168.95, area: 'queenstown',
    blurb: 'The river gorge where the Fellowship’s boats passed the Pillars of the Kings.'},
  {id: 'me-dimrill-dale', theme: 'me', category: 'realm', name: 'Dimrill Dale', sub: 'The Remarkables',
    lat: -45.064, lon: 168.81, area: 'queenstown',
    blurb: 'The mountainside the Fellowship stumbled down after leaving Moria.'},
  {id: 'me-fangorn', theme: 'me', category: 'realm', name: 'Fangorn & the Silverlode', sub: 'Mavora Lakes',
    lat: -45.27, lon: 168.17, area: 'te-anau',
    blurb: 'Red beech forest and two lakes, used for Fangorn’s edge and the Fellowship’s river.'},
  {id: 'me-dead-marshes', theme: 'me', category: 'peril', name: 'The Dead Marshes', sub: 'Kepler Mire, Te Anau',
    lat: -45.45, lon: 167.66, area: 'te-anau',
    blurb: 'A Fiordland bog where Gollum led the hobbits past the faces in the water.'},
];

/**
 * Where each region page sits, for its pin and the "Show on map" buttons.
 * Keyed by area slug. A region in the dataset with no entry here simply has no
 * pin — it still lists below the map.
 */
export const REGION_PINS: Record<string, {lat: number; lon: number}> = {
  northland: {lat: -35.28, lon: 174.09},
  auckland: {lat: -36.85, lon: 174.76},
  coromandel: {lat: -36.95, lon: 175.68},
  'hobbiton-and-waikato': {lat: -37.79, lon: 175.4},
  waitomo: {lat: -38.26, lon: 175.1},
  rotorua: {lat: -38.14, lon: 176.25},
  'hawkes-bay': {lat: -39.49, lon: 176.91},
  'tongariro-ruapehu-taranaki': {lat: -39.18, lon: 175.4},
  'nelson-picton': {lat: -41.27, lon: 173.28},
  'greymouth-west-coast': {lat: -42.45, lon: 171.21},
  christchurch: {lat: -43.53, lon: 172.64},
  queenstown: {lat: -45.03, lon: 168.66},
  'te-anau': {lat: -45.41, lon: 167.72},
  'milford-sound': {lat: -44.67, lon: 167.92},
  dunedin: {lat: -45.87, lon: 170.5},
};

/** Large lettering painted across the map, shown when zoomed out. */
export type MapLabel = {
  text: string;
  sub?: string;
  lat: number;
  lon: number;
  kind: 'land' | 'sea' | 'minor';
  /** Degrees clockwise. */
  rotate?: number;
};

export const LABELS: Record<ThemeId, MapLabel[]> = {
  nz: [
    {text: 'North Island', sub: 'Te Ika-a-Māui', lat: -38.35, lon: 176.0, kind: 'land', rotate: -32},
    {text: 'South Island', sub: 'Te Waipounamu', lat: -43.3, lon: 171.6, kind: 'land', rotate: -38},
    {text: 'Stewart Island', sub: 'Rakiura', lat: -47.15, lon: 167.6, kind: 'minor'},
    {text: 'Tasman Sea', lat: -40.6, lon: 169.4, kind: 'sea'},
    {text: 'Pacific Ocean', lat: -42.2, lon: 177.6, kind: 'sea'},
    {text: 'Cook Strait', lat: -41.45, lon: 174.35, kind: 'minor', rotate: -40},
  ],
  me: [
    {text: 'The Shire', lat: -37.62, lon: 175.95, kind: 'land'},
    {text: 'Mordor', lat: -39.42, lon: 175.95, kind: 'land'},
    {text: 'Rohan', lat: -43.85, lon: 171.15, kind: 'land', rotate: -30},
    {text: 'The Misty Mountains', lat: -43.05, lon: 170.85, kind: 'minor', rotate: -40},
    {text: 'Gondor', lat: -44.55, lon: 170.35, kind: 'land', rotate: -30},
    {text: 'Belegaer', sub: 'the Great Sea', lat: -40.6, lon: 169.4, kind: 'sea'},
    {text: 'The Eastern Sea', lat: -42.2, lon: 177.6, kind: 'sea'},
  ],
};
