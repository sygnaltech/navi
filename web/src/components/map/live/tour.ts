/**
 * The narrated tour of /explore3, played like a short film: the camera flies
 * to each stop, pushes in low over the terrain and circles the scene (or
 * follows the animal) while the narrator speaks, with the scene's own sounds
 * softly underneath.
 *
 * The voice is the recorded narration in /map3d/tour/ (written with its
 * manifest by map-bake/tour_voice.mjs). Stops without a recording play as
 * timed captions — never the browser's synthetic voice.
 */
import tourData from '../../../data/map-tour.json';

export type TourView = {lat: number; lon: number; distance: number; polar: number; azimuth: number};
export type TourShot = {distance: number; polar: number; orbit: number};
export type TourStop = {id: string; title: string; text: string; view: TourView; close: TourShot; scene?: string};

export const STOPS: TourStop[] = tourData.stops as TourStop[];

/** What the tour needs from the map. */
export interface TourHost {
  /** Fly to a stop's establishing shot. */
  flyTo(view: TourView, ms: number): void;
  /** Start the stop's close shot, lasting about `seconds`. */
  shoot(stop: TourStop, seconds: number): void;
  /** Freeze or release the shot (pause/resume). */
  hold(on: boolean): void;
  feature(sceneId: string | null): void;
  unlockAudio(): void;
}

interface Narrator {
  /** Returns the expected length in seconds. */
  start(stop: TourStop, onEnd: () => void, onSentence: (i: number) => void): number;
  pause(): void;
  resume(): void;
  stop(): void;
}

const sentences = (text: string) => text.match(/[^.!?]+[.!?]+["”’]?\s*/g)?.map((s) => s.trim()) ?? [text];
const readingTime = (text: string) => 1.2 + text.split(/\s+/).length * 0.4;

/** Recorded narration, one file per stop. */
class RecordedNarrator implements Narrator {
  private audio = new Audio();
  private onEnd: (() => void) | null = null;
  constructor(private files: Record<string, string>) {
    this.audio.preload = 'auto';
    this.audio.addEventListener('ended', () => this.onEnd?.());
  }
  has(id: string) {
    return !!this.files[id];
  }
  start(stop: TourStop, onEnd: () => void, onSentence: (i: number) => void) {
    this.onEnd = onEnd;
    this.audio.src = `/map3d/tour/${this.files[stop.id]}`;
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
  }) {
    void fetch('/map3d/tour/manifest.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((m: {stops?: Record<string, {file: string}>} | null) => {
        if (!m?.stops) return;
        const files: Record<string, string> = {};
        for (const [id, s] of Object.entries(m.stops)) files[id] = s.file;
        this.recorded = new RecordedNarrator(files);
        this.recorded.mute(this.muted);
      })
      .catch(() => {});
    ui.dots.innerHTML = STOPS.map((s, i) => `<button type="button" class="lv-tour__dot" data-i="${i}" aria-label="${s.title}"></button>`).join('');
    ui.dots.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-i]');
      if (b) this.go(Number(b.dataset.i));
    });
    ui.play.addEventListener('click', () => (this.playing ? this.pause() : this.play()));
    ui.prev.addEventListener('click', () => this.go(Math.max(0, this.index - 1)));
    ui.next.addEventListener('click', () => this.go(Math.min(STOPS.length - 1, this.index + 1)));
    ui.close.addEventListener('click', () => this.end());
    this.render();
  }

  get active() {
    return this.index >= 0;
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
    const stop = STOPS[i];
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
            if (this.index < STOPS.length - 1) this.go(this.index + 1);
            else this.end();
          };
          this.timer = window.setTimeout(() => this.pending?.(), 1200);
        },
        (s) => this.highlight(s),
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
    root.classList.toggle('is-touring', this.active);
    play.setAttribute('aria-pressed', String(this.playing));
    play.setAttribute('aria-label', this.playing ? 'Pause the tour' : this.active ? 'Resume the tour' : 'Play the tour');
    const stop = STOPS[this.index];
    prev.disabled = this.index <= 0;
    next.disabled = !this.active || this.index >= STOPS.length - 1;
    title.textContent = stop ? stop.title : 'Take the guided tour';
    text.innerHTML = stop ? sentences(stop.text).map((s) => `<span>${s.replace(/</g, '&lt;')} </span>`).join('') : '';
    count.textContent = stop ? `${this.index + 1} / ${STOPS.length}` : `${STOPS.length} stops · about 5 minutes`;
    dots.querySelectorAll('button').forEach((d, k) => d.classList.toggle('is-on', k === this.index));
  }
}
