// Commit City soundtrack: original cyberpunk techno synthesized live with the Web Audio API, so there are no audio
// files to host or license. 130 BPM: a distorted kick, rolling 16th bass, a resonant acid line, metallic hats, a dark
// drone and laser zaps. Before the tour a 16-bar lobby loop plays; when the tour starts the track jumps into the tour
// arrangement on the next bar line. One mission is exactly 3 bars, so mission changes land on the downbeat.
const BPM = 130;
const STEP = 60 / BPM / 4; // one 16th note
export const BAR_SECONDS = STEP * 16;
export const MISSION_BARS = 3;
const LOOKAHEAD = 0.15;
const VOLUME = 0.6;

const mtof = m => 440 * 2 ** ((m - 69) / 12);

// One chord per mission: Am, F, Dm, E (harmonic minor, for the cyberpunk tension).
const CHORDS = [
  { bass: 33, acid: 45, drone: [45, 57, 60, 64] },
  { bass: 29, acid: 41, drone: [41, 53, 57, 60] },
  { bass: 38, acid: 50, drone: [38, 50, 53, 57] },
  { bass: 40, acid: 52, drone: [40, 52, 56, 59] }
];
// Acid line, one bar of 16ths: [semitones above the chord's acid root, accent, slide into this note], null = rest.
const ACID = [[0, 1, 0], null, [12, 0, 0], [0, 0, 1], null, [3, 0, 0], [0, 1, 0], [15, 0, 1], [0, 0, 0], [10, 0, 0], [0, 1, 0], [12, 0, 1], [1, 0, 0], [0, 0, 0], [7, 1, 0], [3, 0, 1]];

// Tour: build (mission 1), groove (2–5), breakdown with snare roll and riser (6), drop (7–10); then groove → drop loops.
export const tourBar = bar => (bar < 30 ? bar : 3 + ((bar - 3) % 27));
export const tourSection = bar => (bar < 3 ? 'build' : bar < 15 ? 'groove' : bar < 18 ? 'break' : 'drop');
const lobbySection = bar => ((bar % 16) < 8 ? 'lobby' : 'lobby2');

// Wires the instruments into `destination` and returns a sequencer that schedules notes ahead of the audio clock.
export function createTechno(ctx, destination) {
  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; if (to) g.connect(to); return g; };
  const hz = f => Math.min(f, ctx.sampleRate * 0.45); // keep filter sweeps below Nyquist
  const filter = (type, frequency, Q = 1) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = hz(frequency); f.Q.value = Q; return f; };
  const osc = (type, frequency, detune = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = frequency; o.detune.value = detune; return o; };
  const pan = (value, to) => {
    if (!ctx.createStereoPanner) return to;
    const p = ctx.createStereoPanner(); p.pan.value = value; p.connect(to); return p;
  };
  const shaper = (drive, to) => {
    const s = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(drive * x) / Math.tanh(drive); }
    s.curve = curve; s.oversample = '2x'; s.connect(to);
    return s;
  };
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
  const noiseAt = (t, dur) => {
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    s.start(t, Math.random() * 0.9); s.stop(t + dur);
    return s;
  };
  const impulse = seconds => {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) buf.getChannelData(c).forEach((_, i, d) => { d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; });
    return buf;
  };

  // Mix: drums hit the compressor directly; everything tonal runs through a bus the kick ducks (sidechain pump).
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.15;
  comp.connect(destination);
  const drums = gain(0.9, comp);
  const kickDrive = shaper(2.2, drums);
  const pump = gain(1, comp);
  const bassBus = gain(0.62, pump);
  const acidBus = gain(0.32, pump);
  const acidDrive = shaper(3, acidBus);
  const droneBus = gain(0.5, pump);
  const fxBus = gain(0.5, pump);
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(3.2);
  reverb.connect(gain(0.38, comp));
  const delay = ctx.createDelay(1);
  delay.delayTime.value = STEP * 3; // dotted eighth
  const damp = filter('lowpass', 2600);
  delay.connect(damp).connect(gain(0.38, delay));
  damp.connect(gain(0.3, pump));
  acidBus.connect(gain(0.45, delay));
  fxBus.connect(gain(0.6, delay));
  for (const [bus, amount] of [[droneBus, 0.7], [fxBus, 0.5], [acidBus, 0.2]]) bus.connect(gain(amount, reverb));
  const clapVerb = gain(0.35, reverb);
  const hatsRight = pan(0.2, drums);
  const hatsLeft = pan(-0.25, drums);

  function kick(t) {
    const o = osc('sine', 190), g = ctx.createGain();
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.07);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.4);
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
    o.connect(g).connect(kickDrive);
    o.start(t); o.stop(t + 0.5);
    const click = ctx.createGain();
    click.gain.setValueAtTime(0.3, t);
    click.gain.exponentialRampToValueAtTime(0.001, t + 0.01);
    noiseAt(t, 0.02).connect(filter('highpass', 2500)).connect(click).connect(drums);
    pump.gain.setValueAtTime(1, t);
    pump.gain.linearRampToValueAtTime(0.22, t + 0.01);
    pump.gain.linearRampToValueAtTime(1, t + 0.26);
  }

  function clap(t, level = 1) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for (const d of [0, 0.01, 0.02]) {
      g.gain.setValueAtTime(0.85 * level, t + d);
      g.gain.exponentialRampToValueAtTime(0.1 * level, t + d + 0.009);
    }
    g.gain.setValueAtTime(0.6 * level, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    noiseAt(t, 0.22).connect(filter('bandpass', 1500, 1.4)).connect(g);
    g.connect(drums);
    g.connect(clapVerb);
  }

  function hat(t, decay, level, out, freq = 8000) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    noiseAt(t, decay + 0.02).connect(filter('bandpass', freq, 0.9)).connect(filter('highpass', 6000)).connect(g).connect(out);
  }

  function bass(t, midi, cutoff, accent) {
    const len = STEP * 0.85;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.75 : 0.5, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(bassBus);
    const lp = filter('lowpass', cutoff, 7);
    lp.frequency.setValueAtTime(hz(cutoff * 2.2), t);
    lp.frequency.exponentialRampToValueAtTime(cutoff, t + 0.06);
    lp.connect(g);
    const saw = osc('sawtooth', mtof(midi)), sub = osc('sine', mtof(midi));
    saw.connect(lp);
    sub.connect(gain(0.9, g));
    for (const o of [saw, sub]) { o.start(t); o.stop(t + len + 0.02); }
  }

  let lastAcid = 0;
  function acid(t, midi, accent, slide, cutoff, resonance) {
    const len = STEP * (slide ? 1.05 : 0.7);
    const o = osc('sawtooth', mtof(midi));
    if (slide && lastAcid) {
      o.frequency.setValueAtTime(mtof(lastAcid), t);
      o.frequency.exponentialRampToValueAtTime(mtof(midi), t + 0.06);
    }
    lastAcid = midi;
    const lp = filter('lowpass', cutoff, resonance);
    lp.frequency.setValueAtTime(hz(cutoff * (accent ? 4.5 : 2.6)), t);
    lp.frequency.exponentialRampToValueAtTime(cutoff, t + (accent ? 0.2 : 0.11));
    const g = ctx.createGain();
    const level = accent ? 0.55 : 0.34;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 0.004);
    g.gain.setValueAtTime(level, t + len * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(lp).connect(g).connect(acidDrive);
    o.start(t); o.stop(t + len + 0.02);
  }

  function drone(t, notes, dur, level) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 1);
    g.gain.setValueAtTime(level, t + dur - 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.5);
    g.connect(droneBus);
    const lp = filter('lowpass', 500, 2);
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(1300, t + dur);
    lp.connect(g);
    for (const m of notes) for (const cents of [-12, 0, 12]) {
      const o = osc('sawtooth', mtof(m), cents);
      o.connect(lp); o.start(t); o.stop(t + dur + 0.6);
    }
  }

  function zap(t) {
    const o = osc('square', 2600), g = ctx.createGain();
    o.frequency.setValueAtTime(2600, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.3);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(filter('lowpass', 3500)).connect(g).connect(fxBus);
    o.start(t); o.stop(t + 0.34);
  }

  function crash(t) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
    noiseAt(t, 1.85).connect(filter('highpass', 3500)).connect(g);
    g.connect(drums);
    g.connect(clapVerb);
  }

  function riser(t, dur) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + dur);
    const bp = filter('bandpass', 300, 3);
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(hz(9000), t + dur);
    noiseAt(t, dur).connect(bp).connect(g);
    g.connect(comp);
    g.connect(clapVerb);
  }

  // Filter cutoffs per section: the acid opens up through the groove and screams in the breakdown.
  function acidCutoff(part, bar, s) {
    const progress = (from, bars) => Math.min(1, (bar - from + s / 16) / bars);
    if (part === 'lobby2') return 260 + 120 * Math.sin(bar * 0.8);
    if (part === 'groove') return 280 + progress(3, 12) * 900;
    if (part === 'break') return 400 + progress(15, 3) * 2600;
    return 1100 + 700 * Math.sin(bar * 0.6 + s * 0.1);
  }

  function playStep(mode, n, t) {
    const index = Math.floor(n / 16), s = n % 16;
    const bar = mode === 'tour' ? tourBar(index) : index % 16;
    const part = mode === 'tour' ? tourSection(bar) : lobbySection(bar);
    const chordBars = mode === 'tour' ? MISSION_BARS : 4;
    const chord = CHORDS[Math.floor(bar / chordBars) % CHORDS.length];
    const tour = mode === 'tour';
    const peak = part === 'groove' || part === 'drop';
    const missionEnd = tour && bar % MISSION_BARS === MISSION_BARS - 1;

    if (part !== 'break' && s % 4 === 0) kick(t);
    if ((peak || part === 'lobby2') && (s === 4 || s === 12)) clap(t);
    if (peak && missionEnd && (s === 14 || s === 15)) clap(t, 0.45); // fill into the next mission

    // Hats: 16ths with the offbeat accented; open hats in the drop.
    if (part === 'break') { if (s % 4 === 2) hat(t, 0.05, 0.12, hatsRight); }
    else {
      hat(t, 0.025, s % 4 === 2 ? 0.26 : s % 2 ? 0.1 : 0.06, s % 2 ? hatsLeft : hatsRight);
      if (part === 'drop' && s % 4 === 2) hat(t, 0.2, 0.14, hatsRight, 10000);
    }

    // Rolling bass on the three 16ths between kicks.
    if (part !== 'break' && s % 4 !== 0) {
      const cutoff = part === 'build' ? 160 + (bar / 3 + s / 48) * 340 : part === 'drop' ? 620 : part === 'lobby' ? 300 : 460;
      const fifth = s === 14 && index % 2 === 1 ? 7 : 0;
      bass(t, chord.bass + fifth, cutoff, s % 4 === 2);
    }

    // Acid line: quiet in the second half of the lobby, building through the tour.
    if (part !== 'lobby' && part !== 'build' && ACID[s]) {
      const [semis, accent, slide] = ACID[s];
      acid(t, chord.acid + semis, accent, slide, acidCutoff(part, bar, s), part === 'break' ? 18 : 13);
    }

    if (s === 0 && bar % chordBars === 0) drone(t, chord.drone, chordBars * 16 * STEP, part === 'break' ? 0.11 : 0.05);
    if (tour && s === 0 && bar % MISSION_BARS === 0 && part !== 'break') zap(t);
    if (!tour && s === 12 && bar % 8 === 7) zap(t);
    if (tour && s === 0 && (bar === 3 || bar === 18)) crash(t);
    if (tour && bar === 17) {
      if (s === 0) riser(t, 16 * STEP);
      clap(t, 0.12 + 0.5 * (s / 16)); // snare roll into the drop
      if (s >= 12) clap(t + STEP / 2, 0.15 + 0.5 * (s / 16));
    }
  }

  let next = 0, n = 0, mode = 'lobby', cue = null;
  return {
    // Restarts at `time`: in the lobby loop, or at bar `tourBarIndex` of the tour arrangement.
    restart(time, tourBarIndex = null) {
      next = time;
      mode = tourBarIndex == null ? 'lobby' : 'tour';
      n = (tourBarIndex ?? 0) * 16;
      cue = null;
      pump.gain.cancelScheduledValues(0);
      pump.gain.value = 1;
    },
    // Jumps to `bar` of the tour arrangement on the next bar line; returns that bar line's audio-clock time.
    cue(bar) {
      cue = { bar };
      return next + ((16 - (n % 16)) % 16) * STEP;
    },
    // Steps that are already late (the main thread stalled) are skipped instead of played in a burst.
    scheduleUntil(until, now = -Infinity) {
      while (next < until) {
        let impact = false;
        if (cue && n % 16 === 0) { mode = 'tour'; n = cue.bar * 16; cue = null; impact = true; }
        if (next >= now) {
          playStep(mode, n, next);
          if (impact) { crash(next); zap(next); }
        }
        next += STEP;
        n++;
      }
    }
  };
}

// The live player: the AudioContext is created on first use and can only start after a user gesture.
export function createMusic() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let ctx = null, master = null, track = null, timer = null, stopTimer = null, on = false, pendingBar = null;
  const tick = () => track.scheduleUntil(ctx.currentTime + LOOKAHEAD, ctx.currentTime);
  const run = () => { timer ??= setInterval(tick, 25); tick(); };
  const halt = () => { clearInterval(timer); timer = null; };
  const fadeTo = (value, seconds) => {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(value, now + seconds);
  };

  return {
    supported: Boolean(AudioCtx),
    // Intended state, set synchronously, so a quick second toggle while the context starts still wins.
    get playing() { return on; },
    get running() { return on && Boolean(timer) && ctx?.state === 'running'; },
    // `fromButton` lets the music play like media on iPhones with the silent switch on (Safari 17+).
    async start({ fromButton = false } = {}) {
      if (!AudioCtx) return false;
      clearTimeout(stopTimer);
      on = true;
      if (fromButton && navigator.audioSession) navigator.audioSession.type = 'playback';
      if (!ctx) {
        ctx = new AudioCtx({ latencyHint: 'playback' });
        master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);
        track = createTechno(ctx, master);
      }
      try { await ctx.resume(); } catch { on = false; }
      if (!on || ctx.state !== 'running') return false;
      if (!timer) { track.restart(ctx.currentTime + 0.05, pendingBar); pendingBar = null; }
      fadeTo(VOLUME, 1.5);
      run();
      return true;
    },
    // Moves the track into the tour at `bar` on the next bar line. Returns the seconds until then, so the tour can
    // start its first mission clock on that downbeat. Before the music runs, the next start begins at `bar` instead.
    cue(bar) {
      if (!this.running) { pendingBar = bar; return 0; }
      return Math.max(0, track.cue(bar) - ctx.currentTime);
    },
    stop() {
      if (!on) return;
      on = false;
      if (!ctx) return;
      fadeTo(0, 0.8);
      stopTimer = setTimeout(() => { halt(); ctx.suspend(); }, 900);
    },
    // Background tabs throttle timers, so the whole context pauses while the page is hidden.
    setHidden(hidden) {
      if (!on || !ctx) return;
      if (hidden) { halt(); ctx.suspend(); } else ctx.resume().then(run);
    }
  };
}
