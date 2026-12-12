/**
 * The narrated tours of /explore3, played like a short film: the camera flies
 * to each stop, pushes in low over the terrain and circles the scene (or
 * follows the animal) while the narrator speaks, with the scene's own sounds
 * softly underneath.
 *
 * There is one tour per map — New Zealand and Middle-earth (TOURS) — each
 * written in English and translated per language (tour-langs.ts). The voice
 * is the tour's recorded narration in the chosen language, written with its
 * manifest by map-bake/tour_voice_edge.py. Each close shot is stretched to
 * the length of its recording, so a language that takes longer to say the
 * same thing still gets the whole shot. Stops without a recording play as
 * timed captions — never the browser's synthetic voice.
 */
import nzTour from '../../../data/map-tour.json';
import nzJa from '../../../data/map-tour.ja.json';
import meTour from '../../../data/map-tour-me.json';
import meJa from '../../../data/map-tour-me.ja.json';
import {LANGS, langFor, type TourLang} from './tour-langs';

export type TourView = {lat: number; lon: number; distance: number; polar: number; azimuth: number};
export type TourShot = {distance: number; polar: number; orbit: number};
export type TourStop = {id: string; title: string; text: string; view: TourView; close: TourShot; scene?: string};
type Words = Record<string, {title: string; text: string}>;

/** The map a tour belongs to; the same ids as the map's themes. */
export type TourId = 'nz' | 'me';

type TourDef = {
  /** The tour as written, in English. */
  stops: TourStop[];
  /** Folder of its English recordings; other languages are in <code>/ beneath. */
  audio: string;
  /** Translated titles and text, by language. */
  words: Partial<Record<string, Words>>;
  /** Narration length in minutes, by language, for the "about N minutes" labels. */
  minutes: Record<string, number>;
};

export const TOURS: Record<TourId, TourDef> = {
  nz: {
    stops: nzTour.stops as TourStop[],
    audio: '/map3d/tour/',
    words: {ja: nzJa.stops},
    minutes: {en: 5, ja: 7},
  },
  me: {
    stops: meTour.stops as TourStop[],
    audio: '/map3d/tour-me/',
    words: {ja: meJa.stops},
    minutes: {en: 6, ja: 7},
  },
};

/** One tour in one language: its shots with that language's words. */
const stopsFor = (tour: TourDef, lang: TourLang): TourStop[] =>
  tour.stops.map((s) => ({...s, ...(tour.words[lang.code]?.[s.id] ?? {})}));

const audioFor = (tour: TourDef, lang: TourLang) => (lang.code === 'en' ? tour.audio : `${tour.audio}${lang.code}/`);

const minutesFor = (tour: TourDef, lang: TourLang) => tour.minutes[lang.code] ?? tour.minutes.en;

/** What the tour needs from the map. */
export interface TourHost {
  /** Fly to a stop's establishing shot. */
  flyTo(view: TourView, ms: number): void;
  /** Start the stop's close shot, lasting about `seconds`. */
  shoot(stop: TourStop, seconds: number): void;
  /** Change the running close shot's length, keeping its progress. */
  retime(seconds: number): void;
  /** Freeze or release the shot (pause/resume). */
  hold(on: boolean): void;
  feature(sceneId: string | null): void;
  unlockAudio(): void;
}

interface Narrator {
  /**
   * Returns the expected length in seconds. `onLength` reports the real
   * length once it is known, if it differs from the estimate.
   */
  start(stop: TourStop, onEnd: () => void, onSentence: (i: number) => void, onLength: (seconds: number) => void): number;
  pause(): void;
  resume(): void;
  stop(): void;
}

/** Japanese and Chinese are written without spaces between words. */
const CJK = /[぀-ヿ㐀-鿿]/;

const sentences = (text: string) =>
  text.match(/[^.!?。！？]+[.!?。！？]+["”’」』]?\s*/g)?.map((s) => s.trim()) ?? [text];

/** Seconds to say `text` aloud: by words, or by characters where there are none. */
const readingTime = (text: string) =>
  CJK.test(text) ? 1.2 + text.replace(/\s/g, '').length / 7 : 1.2 + text.split(/\s+/).length * 0.4;

/** Recorded narration, one file per stop. */
class RecordedNarrator implements Narrator {
  private audio = new Audio();
  private onEnd: (() => void) | null = null;
  constructor(private base: string, private files: Record<string, string>) {
    this.audio.preload = 'auto';
    this.audio.addEventListener('ended', () => this.onEnd?.());
  }
  has(id: string) {
    return !!this.files[id];
  }
  start(stop: TourStop, onEnd: () => void, onSentence: (i: number) => void, onLength: (seconds: number) => void) {
    this.onEnd = onEnd;
    this.audio.onloadedmetadata = () => {
      if (Number.isFinite(this.audio.duration)) onLength(this.audio.duration);
    };
    this.audio.src = `${this.base}${this.files[stop.id]}`;
    // Follow the sentence being spoken from the playback position.
    const lengths = sentences(stop.text).map((p) => p.length);
    const total = lengths.reduce((a, b) => a + b, 0);
    this.audio.ontimeupdate = () => {
      if (!this.audio.duration) return;
      let at = (this.audio.currentTime / this.audio.duration) * total;
      let i = 0;
      while (i < lengths.length - 1 && at > lengths[i]) at -= lengths[i++];
      onSentence(i);
    };
    void this.audio.play().catch(() => onEnd());
    return readingTime(stop.text);
  }
  pause() {
    this.audio.pause();
  }
  resume() {
    void this.audio.play();
  }
  stop() {
    this.onEnd = null;
    this.audio.onloadedmetadata = null;
    this.audio.pause();
  }
  mute(on: boolean) {
    this.audio.muted = on;
  }
}

/** No recording: each caption held for its reading time. */
class CaptionNarrator implements Narrator {
  private parts: string[] = [];
  private i = 0;
  private timer = 0;
  private onEnd: (() => void) | null = null;
  private onSentence: (i: number) => void = () => {};
  start(stop: TourStop, onEnd: () => void, onSentence: (i: number) => void) {
    this.parts = sentences(stop.text);
    this.i = 0;
    this.onEnd = onEnd;
    this.onSentence = onSentence;
    this.step();
    return readingTime(stop.text);
  }
  private step() {
    window.clearTimeout(this.timer);
    if (this.i >= this.parts.length) {
      this.onEnd?.();
      return;
    }
    this.onSentence(this.i);
    this.timer = window.setTimeout(() => {
      this.i++;
      this.step();
    }, readingTime(this.parts[this.i]) * 1000);
  }
  pause() {
    window.clearTimeout(this.timer);
  }
  resume() {
    this.step(); // the interrupted caption, from its start
  }
  stop() {
    window.clearTimeout(this.timer);
    this.onEnd = null;
  }
}

export class Tour {
  index = -1;
  playing = false;
  private tourId: TourId;
  private lang: TourLang = LANGS[0];
  private stops: TourStop[] = [];
  private narrator: Narrator | null = null;
  private recorded: RecordedNarrator | null = null;
  private captions = new CaptionNarrator();
  private timer = 0;
  private pending: (() => void) | null = null;
  private narrating = false;
  private muted = false;

  constructor(private host: TourHost, private ui: {
    root: HTMLElement;
    play: HTMLButtonElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    title: HTMLElement;
    text: HTMLElement;
    count: HTMLElement;
    dots: HTMLElement;
    close: HTMLButtonElement;
    /** The header's Play button label and the line under it. */
    startLabel?: HTMLElement | null;
    startSub?: HTMLElement | null;
  }, tourId: TourId = 'nz', lang = 'en') {
    this.tourId = tourId;
    ui.dots.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-i]');
      if (b) this.go(Number(b.dataset.i));
    });
    ui.play.addEventListener('click', () => (this.playing ? this.pause() : this.play()));
    ui.prev.addEventListener('click', () => this.go(Math.max(0, this.index - 1)));
    ui.next.addEventListener('click', () => this.go(Math.min(this.stops.length - 1, this.index + 1)));
    ui.close.addEventListener('click', () => this.end());
    this.setLang(lang);
  }

  get active() {
    return this.index >= 0;
  }

  /** Which map's tour is loaded. */
  get theme(): TourId {
    return this.tourId;
  }

  /**
   * Load the other map's tour. A tour already running ends: it belongs to
   * the map the visitor has just left.
   */
  setTour(id: TourId) {
    if (id === this.tourId) return;
    if (this.active) this.end();
    this.tourId = id;
    this.load();
  }

  /**
   * Switch the narration language. Mid-tour, the current stop starts again
   * in the new language from where the camera already is.
   */
  setLang(code: string) {
    this.lang = langFor(code);
    const resume = this.active && this.playing;
    if (this.active) {
      this.narrator?.stop();
      this.narrator = null;
      this.narrating = false;
      this.pending = null;
    }
    this.load();
    if (resume) this.go(this.index);
  }

  /** Words, recordings and labels for the current tour and language. */
  private load() {
    const tour = TOURS[this.tourId];
    const lang = this.lang;
    this.stops = stopsFor(tour, lang);
    this.recorded = null;
    const audio = audioFor(tour, lang);
    void fetch(`${audio}manifest.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: {stops?: Record<string, {file: string}>} | null) => {
        if (!m?.stops || this.lang !== lang || TOURS[this.tourId] !== tour) return;
        const files: Record<string, string> = {};
        for (const [id, s] of Object.entries(m.stops)) files[id] = s.file;
        this.recorded = new RecordedNarrator(audio, files);
        this.recorded.mute(this.muted);
      })
      .catch(() => {});
    for (const el of [this.ui.title, this.ui.text, this.ui.startLabel, this.ui.startSub]) if (el) el.lang = lang.code;
    if (this.ui.startLabel) this.ui.startLabel.textContent = lang.strings.start;
    if (this.ui.startSub) this.ui.startSub.textContent = lang.strings.startSub(this.stops.length, minutesFor(tour, lang));
    this.ui.dots.innerHTML = this.stops
      .map((s, i) => `<button type="button" class="lv-tour__dot" data-i="${i}" aria-label="${s.title.replace(/"/g, '&quot;')}"></button>`)
      .join('');
    this.render();
  }

  /** The map's sound button silences the narration too. */
  setMuted(on: boolean) {
    this.muted = on;
    this.recorded?.mute(on);
  }

  play() {
    this.host.unlockAudio();
    if (this.index < 0) {
      this.go(0);
      return;
    }
    this.playing = true;
    this.host.hold(false);
    if (this.narrating) this.narrator?.resume();
    else if (this.pending) this.pending();
    else this.go(this.index);
    this.render();
  }

  /** Pause: the camera holds, the voice stops and resumes mid-stop. */
  pause() {
    if (!this.playing) return;
    this.playing = false;
    window.clearTimeout(this.timer);
    this.narrator?.pause();
    this.host.hold(true);
    this.render();
  }

  end() {
    window.clearTimeout(this.timer);
    this.narrator?.stop();
    this.narrating = false;
    this.pending = null;
    this.playing = false;
    this.index = -1;
    this.host.hold(true);
    this.host.feature(null);
    this.render();
  }

  /** Fly to a stop, then push in and narrate it. */
  go(i: number) {
    window.clearTimeout(this.timer);
    this.narrator?.stop();
    this.narrating = false;
    this.index = i;
    this.playing = true;
    const stop = this.stops[i];
    const first = i === 0;
    this.host.hold(true);
    this.host.feature(stop.scene ?? null);
    this.host.flyTo(stop.view, first ? 2600 : 5200);
    this.render();
    this.pending = () => {
      this.pending = null;
      const recorded = this.recorded?.has(stop.id);
      this.narrator = recorded ? this.recorded! : this.captions;
      this.narrating = true;
      const seconds = this.narrator.start(
        stop,
        () => {
          this.narrating = false;
          if (!this.playing) return;
          this.pending = () => {
            this.pending = null;
            if (this.index < this.stops.length - 1) this.go(this.index + 1);
            else this.end();
          };
          this.timer = window.setTimeout(() => this.pending?.(), 1200);
        },
        (s) => this.highlight(s),
        (length) => this.host.retime(length + 1.2),
      );
      this.host.shoot(stop, seconds + 1.2);
    };
    // Speak as the camera arrives.
    this.timer = window.setTimeout(() => this.pending?.(), first ? 2200 : 4600);
  }

  private highlight(i: number) {
    this.ui.text.querySelectorAll('span').forEach((el, k) => el.classList.toggle('is-now', k === i));
  }

  private render() {
    const {root, play, prev, next, title, text, count, dots} = this.ui;
    const {strings} = this.lang;
    const stops = this.stops;
    root.classList.toggle('is-touring', this.active);
    play.setAttribute('aria-pressed', String(this.playing));
    play.setAttribute('aria-label', this.playing ? strings.pause : this.active ? strings.resume : strings.play);
    const stop = stops[this.index];
    prev.disabled = this.index <= 0;
    next.disabled = !this.active || this.index >= stops.length - 1;
    title.textContent = stop ? stop.title : strings.idle;
    // Sentences are separated by a space, except in scripts that use none.
    const gap = stop && CJK.test(stop.text) ? '' : ' ';
    text.innerHTML = stop ? sentences(stop.text).map((s) => `<span>${s.replace(/</g, '&lt;')}${gap}</span>`).join('') : '';
    count.textContent = stop ? `${this.index + 1} / ${stops.length}` : strings.summary(stops.length, minutesFor(TOURS[this.tourId], this.lang));
    dots.querySelectorAll('button').forEach((d, k) => d.classList.toggle('is-on', k === this.index));
  }
}
