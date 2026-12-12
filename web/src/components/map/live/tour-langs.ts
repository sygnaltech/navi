/**
 * The languages the /explore3 tour is narrated in.
 *
 * English is the tour as written in map-tour.json, recorded into
 * /map3d/tour/. Every other language is a translation file of stop titles and
 * text (map-tour.<code>.json), recorded into /map3d/tour/<code>/ by
 * `python map-bake/tour_voice_edge.py --lang <code>`. The camera, scenes and
 * stop order are shared, so a language only ever changes the words.
 *
 * To add a language: write its translation file, record it, and add an entry
 * here. The selector next to the Play button lists whatever is in LANGS.
 */
import ja from '../../../data/map-tour.ja.json';

export type TourStrings = {
  /** The big Play button in the header, and the line under it. */
  start: string;
  startSub: string;
  /** The tour pill before it starts. */
  idle: string;
  summary: (stops: number) => string;
  play: string;
  pause: string;
  resume: string;
};

export type TourLang = {
  /** BCP 47 primary subtag, matched against the browser's languages. */
  code: string;
  /** The language's own name for itself, as listed in the selector. */
  label: string;
  /** Where its recordings and manifest.json live. */
  audio: string;
  /** Translated title and text per stop id; absent for English. */
  stops?: Record<string, {title: string; text: string}>;
  strings: TourStrings;
};

export const LANGS: TourLang[] = [
  {
    code: 'en',
    label: 'English',
    audio: '/map3d/tour/',
    strings: {
      start: 'Play the guided tour',
      startSub: '14 stops · about 5 minutes · sound on',
      idle: 'Take the guided tour',
      summary: (n) => `${n} stops · about 5 minutes`,
      play: 'Play the tour',
      pause: 'Pause the tour',
      resume: 'Resume the tour',
    },
  },
  {
    code: 'ja',
    label: '日本語',
    audio: '/map3d/tour/ja/',
    stops: ja.stops,
    strings: {
      start: 'ガイドツアーを再生',
      startSub: '14か所 · 約6分 · 音声あり',
      idle: 'ガイドツアーに出かけましょう',
      summary: (n) => `${n}か所 · 約6分`,
      play: 'ツアーを再生',
      pause: 'ツアーを一時停止',
      resume: 'ツアーを再開',
    },
  },
];

const STORAGE_KEY = 'navi.tourLang';

export const langFor = (code: string) => LANGS.find((l) => l.code === code) ?? LANGS[0];

/** The visitor's last choice, else the browser's language, else English. */
export function initialLang(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && LANGS.some((l) => l.code === saved)) return saved;
  } catch {
    // Storage blocked: fall through to the browser's languages.
  }
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const pref of prefs) {
    const code = pref?.toLowerCase().split('-')[0];
    if (code && LANGS.some((l) => l.code === code)) return code;
  }
  return 'en';
}

export function rememberLang(code: string) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Not remembered; the browser's language is used next visit.
  }
}
