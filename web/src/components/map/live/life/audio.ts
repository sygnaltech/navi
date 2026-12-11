/**
 * The map's sounds, played live with WebAudio.
 *
 * A vignette plays only while it is hovered (or tapped): an ambient BED for
 * its place (surf, wind, a waterfall, rotor chop, a volcano's rumble…) plus
 * one-shot EVENTS fired by the animation itself, so a splash is heard as the
 * dolphin re-enters the water and the blow as the whale surfaces.
 *
 * The animals themselves — whales, dolphins, kiwi, penguins, gannets — are
 * real field recordings (web/src/data/map-sounds.ts), fetched the first time
 * their scene is heard and looped with a crossfade. Everything else, and any
 * animal whose recording fails to load, is synthesised.
 *
 * Browsers only allow sound after the visitor has clicked, tapped or pressed
 * a key on the page; `unlock()` is wired to the first such gesture.
 */
import {SOUNDS, type SoundKey} from '../../../../data/map-sounds';

export type Bed =
  | 'sea' | 'surf' | 'wind' | 'lake' | 'underwater' | 'volcano' | 'geyser' | 'waterfall' | 'engine'
  | 'rotor' | 'night' | 'meadow' | 'fire' | 'shire' | 'snow' | 'forest'
  | SoundKey;

export type SoundEvent =
  | 'splash' | 'bigSplash' | 'blow' | 'plop' | 'bubbles' | 'breath' | 'whoosh' | 'twang' | 'cheer' | 'carve'
  | 'surge' | 'boom' | 'screech' | 'reel' | 'spin' | 'flap';

type Stop = () => void;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Soundscape {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private verb!: ConvolverNode;
  private noise: Record<'white' | 'pink' | 'brown', AudioBuffer> | null = null;
  private current: {id: string; gain: GainNode; stops: Stop[]} | null = null;
  private recordings = new Map<SoundKey, Promise<AudioBuffer | null>>();
  enabled = true;

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(comp).connect(this.ctx.destination);
      this.verb = this.ctx.createConvolver();
      this.verb.buffer = this.impulse(2.8, 2.2);
      const wet = this.ctx.createGain();
      wet.gain.value = 0.35;
      this.verb.connect(wet).connect(this.master);
      this.noise = {white: this.makeNoise('white'), pink: this.makeNoise('pink'), brown: this.makeNoise('brown')};
    }
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  /** Start a place's soundscape (stopping any other). */
  /** `level` < 1 plays it quietly, under the tour's narration. */
  play(id: string, beds: Bed[], level = 1) {
    if (!this.enabled || !this.ready || this.current?.id === id) return;
    this.stop();
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(level, ctx.currentTime, 0.18);
    gain.connect(this.master);
    const stops = beds.map((b) => this.bed(b, gain));
    this.current = {id, gain, stops};
  }

  stop() {
    if (!this.current || !this.ctx) return;
    const {gain, stops} = this.current;
    const t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, 0.2);
    window.setTimeout(() => {
      stops.forEach((s) => s());
      gain.disconnect();
    }, 1200);
    this.current = null;
  }

  isPlaying(id: string) {
    return this.current?.id === id;
  }

  /** A one-shot sound, heard only if `id` is the place playing. */
  event(id: string, name: SoundEvent, strength = 1) {
    if (!this.current || this.current.id !== id || !this.ctx) return;
    const out = this.current.gain;
    const f = EVENTS[name];
    if (f) f.call(this, out, Math.max(0.1, Math.min(1.5, strength)));
  }

  // ── building blocks ────────────────────────────────────────────────────

  private makeNoise(kind: 'white' | 'pink' | 'brown') {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.5;
      else if (kind === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  private impulse(seconds: number, decay: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** decay;
    }
    return buf;
  }

  private src(kind: 'white' | 'pink' | 'brown') {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise![kind];
    s.loop = true;
    s.start(0, Math.random() * 3.5);
    return s;
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7) {
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private lfo(freq: number, depth: number, target: AudioParam, type: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(target);
    o.start();
    return o;
  }

  /** A looping noise layer: noise -> filter -> gain(level, wobble) -> out. */
  private layer(out: AudioNode, kind: 'white' | 'pink' | 'brown', type: BiquadFilterType, freq: number, level: number, wobble = 0, rate = 0.1, q = 0.7): Stop {
    const ctx = this.ctx!;
    const s = this.src(kind);
    const f = this.filter(type, freq, q);
    const g = ctx.createGain();
    g.gain.value = level;
    s.connect(f).connect(g).connect(out);
    const l = wobble ? this.lfo(rate, level * wobble, g.gain) : null;
    return () => {
      s.stop();
      l?.stop();
      g.disconnect();
    };
  }

  /** Run `fn` at random intervals while the bed plays. */
  private every(min: number, max: number, fn: () => void, first = 0.3): Stop {
    let timer = 0;
    let alive = true;
    const tick = (wait: number) => {
      timer = window.setTimeout(() => {
        if (!alive) return;
        fn();
        tick(rand(min, max));
      }, wait * 1000);
    };
    tick(first);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }

  // ── recordings ───────────────────────────────────────────────────────

  /** Fetch and decode a recording once; null if it cannot be had. */
  private load(key: SoundKey) {
    let p = this.recordings.get(key);
    if (!p) {
      const s = SOUNDS[key];
      p = s
        ? fetch(`/map3d/sounds/${s.file}`)
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
            .then((b) => this.ctx!.decodeAudioData(b))
            .catch(() => null)
        : Promise.resolve(null);
      this.recordings.set(key, p);
    }
    return p;
  }

  /**
   * Play a recording without end: each pass starts before the last one ends
   * and the two crossfade, so any clip loops without a seam or a click. Each
   * pass starts at a random point, so the loop never falls into a cycle.
   * With `gap`, the whole clip plays as a call, then a random silence.
   */
  private loopBuffer(buf: AudioBuffer, out: AudioNode, level: number, gap?: [number, number]): Stop {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = level;
    g.connect(out);
    // Codecs pad a few ms of silence at either end; keep clear of it.
    const trim = Math.min(0.06, buf.duration / 20);
    const len = buf.duration - trim * 2;
    const fade = gap ? Math.min(0.15, len / 10) : Math.min(2.5, len / 4);
    const live = new Set<AudioBufferSourceNode>();
    let alive = true;
    let timer = 0;
    let at = ctx.currentTime + 0.03;
    const pass = () => {
      if (!alive) return;
      const skip = gap ? 0 : rand(0, len * 0.5);
      const dur = len - skip;
      const s = ctx.createBufferSource();
      s.buffer = buf;
      const e = ctx.createGain();
      e.gain.setValueAtTime(0, at);
      e.gain.linearRampToValueAtTime(1, at + fade);
      e.gain.setValueAtTime(1, at + dur - fade);
      e.gain.linearRampToValueAtTime(0, at + dur);
      s.connect(e).connect(g);
      s.start(at, trim + skip, dur);
      live.add(s);
      s.onended = () => {
        live.delete(s);
        e.disconnect();
      };
      at += gap ? dur + rand(gap[0], gap[1]) : dur - fade;
      timer = window.setTimeout(pass, Math.max(0, (at - ctx.currentTime - 1) * 1000));
    };
    pass();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      live.forEach((s) => s.stop());
      g.disconnect();
    };
  }

  /** A recording as a bed, with a synthesised stand-in if it fails to load. */
  private recording(key: SoundKey, out: AudioNode, fallback?: () => Stop, level = 1): Stop {
    let stop: Stop | null = null;
    let alive = true;
    void this.load(key).then((buf) => {
      if (!alive) return;
      const s = SOUNDS[key];
      stop = buf ? this.loopBuffer(buf, out, (s?.level ?? 1) * level, s?.gap) : (fallback?.() ?? null);
    });
    return () => {
      alive = false;
      stop?.();
    };
  }

  /** A tone with an envelope and an optional pitch glide. */
  tone(out: AudioNode, o: {type?: OscillatorType; f0: number; f1?: number; t?: number; dur: number; level: number; attack?: number; vibrato?: [number, number]; verb?: number}) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + (o.t ?? 0);
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    if (o.vibrato) {
      const v = ctx.createOscillator();
      v.frequency.value = o.vibrato[0];
      const vg = ctx.createGain();
      vg.gain.value = o.vibrato[1];
      v.connect(vg).connect(osc.frequency);
      v.start(t);
      v.stop(t + o.dur + 0.1);
    }
    const g = ctx.createGain();
    const a = o.attack ?? 0.01;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.level, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g).connect(out);
    if (o.verb) {
      const s = ctx.createGain();
      s.gain.value = o.verb;
      g.connect(s).connect(this.verb);
    }
    osc.start(t);
    osc.stop(t + o.dur + 0.05);
  }

  /** A burst of filtered noise. */
  burst(out: AudioNode, o: {kind?: 'white' | 'pink' | 'brown'; type?: BiquadFilterType; f0: number; f1?: number; q?: number; t?: number; attack: number; dur: number; level: number; verb?: number}) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + (o.t ?? 0);
    const s = ctx.createBufferSource();
    s.buffer = this.noise![o.kind ?? 'white'];
    const f = this.filter(o.type ?? 'bandpass', o.f0, o.q ?? 0.8);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.level, t + o.attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    s.connect(f).connect(g).connect(out);
    if (o.verb) {
      const v = ctx.createGain();
      v.gain.value = o.verb;
      g.connect(v).connect(this.verb);
    }
    s.start(t, Math.random() * 3);
    s.stop(t + o.dur + 0.05);
  }

  // ── beds ─────────────────────────────────────────────────────────────

  private bed(name: Bed, out: GainNode): Stop {
    const stops: Stop[] = [];
    const add = (s: Stop) => stops.push(s);
    switch (name) {
      case 'sea':
        add(this.layer(out, 'brown', 'lowpass', 500, 0.55, 0.45, 0.11));
        add(this.layer(out, 'white', 'highpass', 2600, 0.035, 0.6, 0.11));
        break;
      case 'surf':
        add(this.layer(out, 'brown', 'lowpass', 700, 0.6, 0.6, 0.09));
        add(this.every(5, 8, () => this.burst(out, {kind: 'pink', type: 'lowpass', f0: 2400, f1: 500, attack: 0.5, dur: 3.5, level: 0.5})));
        break;
      case 'wind':
        add(this.layer(out, 'pink', 'bandpass', 520, 0.5, 0.5, 0.08, 0.9));
        add(this.layer(out, 'white', 'bandpass', 1800, 0.04, 0.8, 0.17, 2));
        break;
      case 'snow':
        add(this.layer(out, 'pink', 'bandpass', 700, 0.32, 0.6, 0.13, 0.7));
        break;
      case 'lake':
        add(this.layer(out, 'brown', 'lowpass', 380, 0.35, 0.4, 0.4));
        add(this.recording('bellbird', out, () => this.every(2.5, 6, () => this.bellbird(out)), 0.5));
        break;
      case 'underwater':
        add(this.layer(out, 'brown', 'lowpass', 260, 0.9, 0.3, 0.07));
        break;
      case 'volcano':
        add(this.layer(out, 'brown', 'lowpass', 75, 1.4, 0.4, 0.21));
        add(this.layer(out, 'white', 'highpass', 3200, 0.07, 0.7, 0.6));
        break;
      case 'geyser':
        add(this.layer(out, 'white', 'bandpass', 1400, 0.16, 0.5, 0.3, 0.5));
        add(this.layer(out, 'brown', 'lowpass', 140, 0.5, 0.4, 0.2));
        break;
      case 'waterfall':
        add(this.layer(out, 'pink', 'bandpass', 900, 0.8, 0.06, 3, 0.35));
        add(this.layer(out, 'white', 'highpass', 4200, 0.06, 0.15, 5));
        break;
      case 'engine':
        add(this.engine(out, 78, 0.16));
        break;
      case 'rotor':
        add(this.rotor(out));
        break;
      case 'night':
        add(this.layer(out, 'pink', 'bandpass', 400, 0.12, 0.5, 0.07));
        add(this.crickets(out));
        break;
      case 'meadow':
        add(this.layer(out, 'pink', 'bandpass', 450, 0.14, 0.5, 0.06));
        add(this.every(0.8, 2.6, () => this.chirp(out)));
        break;
      case 'shire':
        add(this.layer(out, 'pink', 'bandpass', 450, 0.1, 0.5, 0.06));
        add(this.every(1.2, 3.5, () => this.chirp(out)));
        add(this.recording('shire-tune', out, () => this.every(9.5, 9.5, () => this.whistleTune(out), 0.4)));
        break;
      case 'forest':
        // Leaves stirring high in the canopy, tūī, and under them a bellbird.
        add(this.layer(out, 'pink', 'bandpass', 1100, 0.09, 0.6, 0.09, 0.5));
        add(this.recording('tui', out, () => this.every(2.5, 6, () => this.tui(out), 0.5)));
        add(this.recording('bellbird', out, () => this.every(6, 12, () => this.bellbird(out), 3), 0.45));
        break;
      // ── the animals: recordings, each with a synthesised stand-in ──
      case 'sperm-whale':
        add(this.recording(name, out, () => this.every(4, 8, () => this.clickTrain(out), 0.4)));
        break;
      case 'humpback':
        add(this.recording(name, out, () => this.every(3.5, 7, () => this.whaleSong(out), 0.3)));
        break;
      case 'dolphins':
        add(
          this.recording(name, out, () => {
            const a = this.every(0.6, 2.2, () => this.dolphinWhistle(out));
            const b = this.every(3, 6, () => this.clickTrain(out, 0.25), 1);
            return () => (a(), b());
          }),
        );
        break;
      case 'kiwi':
        add(this.recording(name, out, () => this.every(5, 9, () => this.kiwiCall(out), 0.6)));
        break;
      case 'hoiho':
        add(this.recording(name, out, () => this.every(2.5, 6, () => this.penguinCall(out), 0.5)));
        break;
      case 'gannets':
        add(this.recording(name, out, () => this.every(0.25, 0.9, () => this.gannetCall(out))));
        break;
      case 'hectors':
      case 'surf-break':
      case 'albatross':
      case 'tui':
      case 'bellbird':
        add(this.recording(name, out));
        break;
      case 'fire':
        add(this.layer(out, 'brown', 'lowpass', 60, 1.5, 0.5, 0.15));
        add(this.every(0.04, 0.25, () => this.burst(out, {type: 'highpass', f0: rand(1500, 5000), attack: 0.002, dur: rand(0.02, 0.07), level: rand(0.05, 0.25)})));
        break;
    }
    return () => stops.forEach((s) => s());
  }

  private engine(out: AudioNode, base: number, level: number): Stop {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = level;
    const lp = this.filter('lowpass', 950, 1.2);
    lp.connect(g).connect(out);
    const oscs = [base, base * 2.01, base * 3.02].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const og = ctx.createGain();
      og.gain.value = [0.6, 0.35, 0.2][i];
      o.connect(og).connect(lp);
      o.start();
      return o;
    });
    const wob = oscs.map((o, i) => this.lfo(0.35, 6 * (i + 1), o.frequency));
    const hiss = this.layer(out, 'white', 'bandpass', 3000, 0.05, 0.4, 0.5);
    return () => {
      oscs.forEach((o) => o.stop());
      wob.forEach((o) => o.stop());
      hiss();
      g.disconnect();
    };
  }

  private rotor(out: AudioNode): Stop {
    const ctx = this.ctx!;
    const chop = ctx.createGain();
    chop.gain.value = 0.35;
    const s = this.src('pink');
    const lp = this.filter('lowpass', 700, 0.8);
    s.connect(lp).connect(chop).connect(out);
    const blade = this.lfo(16.5, 0.33, chop.gain, 'triangle');
    const thump = ctx.createOscillator();
    thump.frequency.value = 55;
    const tg = ctx.createGain();
    tg.gain.value = 0.2;
    thump.connect(tg).connect(out);
    thump.start();
    const tl = this.lfo(16.5, 0.2, tg.gain, 'square');
    const whine = ctx.createOscillator();
    whine.frequency.value = 2900;
    const wg = ctx.createGain();
    wg.gain.value = 0.012;
    whine.connect(wg).connect(out);
    whine.start();
    return () => {
      s.stop();
      blade.stop();
      thump.stop();
      tl.stop();
      whine.stop();
      chop.disconnect();
    };
  }

  private crickets(out: AudioNode): Stop {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.value = 4500;
    const g = ctx.createGain();
    g.gain.value = 0;
    o.connect(g).connect(out);
    o.start();
    const pulse = this.lfo(28, 0.02, g.gain, 'square');
    return () => {
      o.stop();
      pulse.stop();
    };
  }

  private bellbird(out: AudioNode) {
    const notes = [1568, 1760, 2093, 2349, 2637];
    let t = 0;
    for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
      this.tone(out, {f0: notes[Math.floor(Math.random() * notes.length)], t, dur: 0.5, level: 0.05, attack: 0.005, verb: 0.4});
      t += rand(0.12, 0.3);
    }
  }

  private tui(out: AudioNode) {
    // Tūī: liquid bell notes run together with double clicks, a wheeze and a
    // throaty creak, all in one phrase.
    let t = 0;
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      if (r < 0.5) {
        const f = rand(900, 2600);
        this.tone(out, {f0: f, f1: f * rand(0.85, 1.3), t, dur: rand(0.12, 0.35), level: 0.05, attack: 0.01, verb: 0.45});
      } else if (r < 0.7) {
        this.burst(out, {type: 'highpass', f0: 2500, t, attack: 0.001, dur: 0.015, level: 0.18});
        this.burst(out, {type: 'highpass', f0: 2500, t: t + 0.06, attack: 0.001, dur: 0.015, level: 0.13});
      } else if (r < 0.85) {
        this.burst(out, {f0: rand(3000, 5000), q: 4, t, attack: 0.03, dur: rand(0.2, 0.35), level: 0.06});
      } else {
        this.tone(out, {type: 'sawtooth', f0: rand(350, 600), f1: rand(250, 400), t, dur: 0.15, level: 0.015, vibrato: [40, 60]});
      }
      t += rand(0.15, 0.4);
    }
  }

  private chirp(out: AudioNode) {
    let t = 0;
    const base = rand(2800, 4200);
    for (let i = 0; i < 2 + Math.floor(Math.random() * 4); i++) {
      this.tone(out, {f0: base * rand(0.9, 1.1), f1: base * rand(1.2, 1.5), t, dur: rand(0.05, 0.11), level: 0.035, attack: 0.005, verb: 0.2});
      t += rand(0.07, 0.14);
    }
  }

  private kiwiCall(out: AudioNode) {
    // The male's call: a run of shrill rising whistles, slowly falling off.
    const n = 10 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      const k = 1 - i / (n * 1.6);
      this.tone(out, {f0: 1900 * k, f1: 2900 * k, t: i * 0.42, dur: 0.3, level: 0.09, attack: 0.03, verb: 0.3});
    }
  }

  private penguinCall(out: AudioNode) {
    // Hoiho: a shrill, trilling bray.
    const t0 = 0;
    for (let i = 0; i < 6; i++) {
      this.tone(out, {type: 'sawtooth', f0: 1300 + i * 60, f1: 1900 + i * 40, t: t0 + i * 0.11, dur: 0.1, level: 0.025, vibrato: [42, 120]});
    }
  }

  private gannetCall(out: AudioNode) {
    const f = rand(260, 420);
    this.tone(out, {type: 'sawtooth', f0: f, f1: f * 0.8, dur: rand(0.15, 0.3), level: rand(0.01, 0.025), vibrato: [rand(30, 60), 40]});
  }

  private whistleTune(out: AudioNode) {
    // An original jig-like air on a penny whistle (D major pentatonic).
    const D = 587.33;
    const st = (n: number) => D * 2 ** (n / 12);
    const phrase = [0, 2, 4, 7, 4, 2, 4, 9, 7, 4, 2, 0, 2, 4, 2, 0];
    const lens = [1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 1, 1, 3];
    let t = 0;
    const beat = 0.19;
    phrase.forEach((n, i) => {
      this.tone(out, {type: 'triangle', f0: st(n), t, dur: lens[i] * beat * 0.95, level: 0.05, attack: 0.02, vibrato: [5.5, 4], verb: 0.3});
      this.burst(out, {kind: 'white', f0: st(n) * 2, q: 6, t, attack: 0.02, dur: lens[i] * beat * 0.9, level: 0.006});
      t += lens[i] * beat;
    });
  }

  private whaleSong(out: AudioNode) {
    const f = rand(110, 420);
    const up = Math.random() > 0.5;
    this.tone(out, {type: 'sine', f0: f, f1: up ? f * rand(1.5, 2.6) : f * rand(0.4, 0.7), dur: rand(1.2, 2.6), level: 0.12, attack: 0.25, vibrato: [rand(3, 9), f * 0.02], verb: 0.9});
    if (Math.random() > 0.5) this.tone(out, {type: 'triangle', f0: f * 2, f1: f * 1.6, t: 0.2, dur: 1.1, level: 0.03, attack: 0.2, verb: 0.9});
  }

  private clickTrain(out: AudioNode, level = 0.4) {
    // Sperm whales "speak" in trains and codas of sharp clicks.
    const n = 4 + Math.floor(Math.random() * 10);
    let t = 0;
    const gap = rand(0.12, 0.5);
    for (let i = 0; i < n; i++) {
      this.burst(out, {type: 'highpass', f0: 2000, t, attack: 0.001, dur: 0.012, level, verb: 0.3});
      t += gap * rand(0.85, 1.15);
    }
  }

  private dolphinWhistle(out: AudioNode) {
    const f = rand(5500, 9000);
    this.tone(out, {f0: f, f1: f * rand(0.6, 1.5), dur: rand(0.25, 0.7), level: 0.025, attack: 0.03, vibrato: [rand(8, 20), f * 0.04], verb: 0.3});
  }
}

const EVENTS: Record<SoundEvent, (this: Soundscape, out: AudioNode, s: number) => void> = {
  splash(out, s) {
    this.burst(out, {f0: 1600, f1: 700, attack: 0.004, dur: 0.25 + 0.5 * s, level: 0.35 * s, q: 0.5});
    this.burst(out, {kind: 'brown', type: 'lowpass', f0: 400, attack: 0.01, dur: 0.4 + 0.4 * s, level: 0.5 * s});
    for (let i = 0; i < 5; i++) this.tone(out, {f0: rand(1200, 2600), f1: rand(2800, 4000), t: rand(0.1, 0.6), dur: 0.04, level: 0.02 * s});
  },
  bigSplash(out, s) {
    this.burst(out, {kind: 'brown', type: 'lowpass', f0: 600, attack: 0.01, dur: 2.2, level: 1.2 * s});
    this.burst(out, {f0: 1200, f1: 500, attack: 0.01, dur: 1.8, level: 0.45 * s, q: 0.4});
    this.tone(out, {f0: 70, f1: 38, dur: 1.4, level: 0.5 * s});
    for (let i = 0; i < 12; i++) this.tone(out, {f0: rand(900, 2400), f1: rand(2600, 3800), t: rand(0.4, 2.2), dur: 0.05, level: 0.03 * s});
  },
  blow(out, s) {
    this.burst(out, {f0: 900, q: 0.6, attack: 0.05, dur: 1.4, level: 0.55 * s});
    this.burst(out, {kind: 'brown', type: 'lowpass', f0: 260, attack: 0.04, dur: 1.1, level: 0.6 * s});
  },
  plop(out, s) {
    this.tone(out, {f0: 950, f1: 260, dur: 0.09, level: 0.18 * s});
    this.burst(out, {f0: 2000, attack: 0.003, dur: 0.2, level: 0.12 * s});
  },
  bubbles(out, s) {
    for (let i = 0; i < 14; i++) {
      const f = rand(300, 900);
      this.tone(out, {f0: f, f1: f * 1.8, t: rand(0, 1.4), dur: rand(0.03, 0.07), level: 0.06 * s});
    }
  },
  breath(out, s) {
    this.burst(out, {f0: 2300, q: 2, attack: 0.3, dur: 1.2, level: 0.12 * s});
  },
  whoosh(out, s) {
    this.burst(out, {kind: 'pink', f0: 300, f1: 1800, q: 0.9, attack: 0.5, dur: 1.4, level: 0.6 * s});
  },
  twang(out, s) {
    this.tone(out, {f0: 75, f1: 42, dur: 1.3, level: 0.45 * s});
    this.tone(out, {type: 'triangle', f0: 150, f1: 90, dur: 0.8, level: 0.12 * s});
  },
  cheer(out, s) {
    this.burst(out, {kind: 'pink', f0: 1400, q: 0.5, attack: 0.25, dur: 2.2, level: 0.22 * s});
    this.burst(out, {kind: 'pink', f0: 2600, q: 1.5, attack: 0.4, dur: 1.8, level: 0.08 * s, t: 0.1});
  },
  carve(out, s) {
    this.burst(out, {f0: 1500, f1: 4200, q: 1.2, attack: 0.08, dur: 0.6, level: 0.18 * s});
  },
  surge(out, s) {
    this.burst(out, {f0: 900, f1: 1800, q: 0.4, attack: 0.6, dur: 4.5, level: 0.5 * s});
    this.burst(out, {kind: 'brown', type: 'lowpass', f0: 250, attack: 0.5, dur: 4, level: 0.6 * s});
  },
  boom(out, s) {
    this.burst(out, {kind: 'brown', type: 'lowpass', f0: 130, attack: 0.02, dur: 3, level: 1.6 * s, verb: 0.5});
    this.tone(out, {f0: 48, f1: 30, dur: 2.5, level: 0.6 * s});
  },
  screech(out, s) {
    this.tone(out, {f0: 2700, f1: 1800, dur: 0.9, level: 0.07 * s, attack: 0.04, vibrato: [24, 160], verb: 0.6});
    this.tone(out, {type: 'triangle', f0: 5400, f1: 3600, dur: 0.8, level: 0.015 * s, attack: 0.04, verb: 0.6});
  },
  reel(out, s) {
    // A reel's drag screaming as the fish runs: a fast ratchet of clicks.
    for (let i = 0; i < 70; i++) this.burst(out, {f0: 3200, q: 3, t: i * 0.022, attack: 0.001, dur: 0.012, level: 0.14 * s});
  },
  spin(out, s) {
    this.burst(out, {f0: 1200, f1: 3000, q: 0.6, attack: 0.15, dur: 1.4, level: 0.4 * s});
  },
  flap(out, s) {
    for (let i = 0; i < 3; i++) this.burst(out, {kind: 'pink', type: 'lowpass', f0: 500, t: i * 0.28, attack: 0.03, dur: 0.18, level: 0.25 * s});
  },
};
