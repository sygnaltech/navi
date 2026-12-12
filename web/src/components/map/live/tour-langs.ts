/**
 * The languages the /explore3 tours are narrated in, and the tour panel's
 * own words in each.
 *
 * Each tour (see TOURS in tour.ts) is written in English and translated per
 * language in a file of stop titles and text; its recordings for a language
 * live in that tour's audio folder, under <code>/ for anything but English.
 *
 * To add a language: translate each tour (map-tour.<code>.json and
 * map-tour-me.<code>.json), record them with tour_voice_edge.py --lang
 * <code>, add the translations to TOURS and an entry here. The selector next
 * to the Play button lists whatever is in LANGS.
 */
export type TourStrings = {
  /** The big Play button in the header, and the line under it. */
  start: string;
  startSub: (stops: number, minutes: number) => string;
  /** The tour pill before it starts. */
  idle: string;
  summary: (stops: number, minutes: number) => string;
  play: string;
  pause: string;
  resume: string;
};

export type TourLang = {
  /** BCP 47 primary subtag, matched against the browser's languages. */
  code: string;
  /** The language's own name for itself, as listed in the selector. */
  label: string;
  strings: TourStrings;
};

export const LANGS: TourLang[] = [
  {
    code: 'en',
    label: 'English',
    strings: {
      start: 'Play the guided tour',
      startSub: (n, m) => `${n} stops · about ${m} minutes · sound on`,
      idle: 'Take the guided tour',
      summary: (n, m) => `${n} stops · about ${m} minutes`,
      play: 'Play the tour',
      pause: 'Pause the tour',
      resume: 'Resume the tour',
    },
  },
  {
    code: 'ja',
    label: '日本語',
    strings: {
      start: 'ガイドツアーを再生',
      startSub: (n, m) => `${n}か所 · 約${m}分 · 音声あり`,
      idle: 'ガイドツアーに出かけましょう',
      summary: (n, m) => `${n}か所 · 約${m}分`,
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
