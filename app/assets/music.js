// Commit City soundtrack: an original deep-house track synthesized live with the Web Audio API, so there are no audio
// files to host or license. 120 BPM, so one bar is 2 s and each 6 s mission is exactly 3 bars. Before the tour a lobby
// loop plays; starting the tour cues the tour arrangement on the next bar line, so every mission lands on a downbeat.
const BPM = 120;
const STEP = 60 / BPM / 4; // one 16th note
export const BAR_SECONDS = STEP * 16;
export const MISSION_BARS = 3;
const SWING = 0.08;
const LOOKAHEAD = 0.15;
const VOLUME = 0.7;

const mtof = m => 440 * 2 ** ((m - 69) / 12);

// One chord per mission: Am9, Fmaj9, Dm9, Em9.
const CHORDS = [
  { bass: 45, notes: [57, 60, 64, 67, 71] },
  { bass: 41, notes: [53, 57, 60, 64, 67] },
  { bass: 38, notes: [50, 53, 57, 60, 64] },
  { bass: 40, notes: [52, 55, 59, 62, 66] }
];
// [16th step, semitones above the chord's bass note, length in 16ths]
const BASS = [[2, 0, 1.6], [6, 0, 1], [7, 12, 0.6], [10, 0, 1.6], [13, 7, 0.6], [14, 0, 1.4]];
// [16th step, length in 16ths]; odd bars add a pickup stab
const STABS = [[2, 1.4], [5, 1], [10, 2.2]];

// Tour: groove (missions 1–5), breakdown with a riser (6), drop (7 onwards); after bar 29 it loops back to the groove.
export const tourBar = bar => (bar < 30 ? bar : 3 + ((bar - 3) % 27));
export const tourSection = bar => (bar < 15 ? 'groove' : bar < 18 ? 'break' : 'drop');
// Lobby: a 4-bar filtered intro, then a lighter groove that loops until the tour starts.
const lobbyBar = bar => (bar < 4 ? bar : 4 + ((bar - 4) % 12));
const lobbySection = bar => (bar < 4 ? 'intro' : 'lobby');

// Wires the instruments into `destination` and returns a sequencer that schedules notes ahead of the audio clock.
export function createHouse(ctx, destination) {
  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; if (to) g.connect(to); return g; };
  const filter = (type, frequency, Q = 1) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = Math.min(frequency, ctx.sampleRate * 0.45); f.Q.value = Q; return f; };
  const osc = (type, frequency, detune = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = frequency; o.detune.value = detune; return o; };
  const pan = (value, to) => {
    if (!ctx.createStereoPanner) return to;
    const p = ctx.createStereoPanner(); p.pan.value = value; p.connect(to); return p;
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

  // Mix: drums go straight to the compressor; music runs through a bus the kick ducks (sidechain pump).
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
  comp.connect(destination);
  const drums = gain(0.85, comp);
  const pump = gain(1, comp);
  const bassBus = gain(0.5, pump);
  const chordBus = gain(0.55, pump);
  const padBus = gain(0.3, pump);
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(2.8);
  reverb.connect(gain(0.4, comp));
  const delay = ctx.createDelay(1);
  delay.delayTime.value = STEP * 3; // dotted eighth
  const damp = filter('lowpass', 2400);
  delay.connect(damp).connect(gain(0.33, delay));
  damp.connect(gain(0.28, pump));
  chordBus.connect(gain(0.6, delay));
  chordBus.connect(gain(0.35, reverb));
  padBus.connect(gain(0.6, reverb));
  const clapVerb = gain(0.3, reverb);
  const hatsRight = pan(0.25, drums);
  const shakerLeft = pan(-0.3, drums);

  function kick(t) {
    const o = osc('sine', 160), g = ctx.createGain();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.09);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.3);
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    o.connect(g).connect(drums);
    o.start(t); o.stop(t + 0.4);
    const click = ctx.createGain();
    click.gain.setValueAtTime(0.22, t);
    click.gain.exponentialRampToValueAtTime(0.001, t + 0.012);
    noiseAt(t, 0.02).connect(filter('highpass', 1800)).connect(click).connect(drums);
    pump.gain.setValueAtTime(1, t);
    pump.gain.linearRampToValueAtTime(0.28, t + 0.012);
    pump.gain.linearRampToValueAtTime(1, t + 0.3);
  }

  function clap(t) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for (const d of [0, 0.012, 0.024]) {
      g.gain.setValueAtTime(0.8, t + d);
      g.gain.exponentialRampToValueAtTime(0.12, t + d + 0.01);
    }
    g.gain.setValueAtTime(0.6, t + 0.035);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    noiseAt(t, 0.25).connect(filter('bandpass', 1300, 1.2)).connect(g);
    g.connect(drums);
    g.connect(clapVerb);
  }

  function hat(t, decay, level, out) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    noiseAt(t, decay + 0.02).connect(filter('highpass', 7500)).connect(g).connect(out);
  }

  function crash(t) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
    noiseAt(t, 1.65).connect(filter('highpass', 4000)).connect(g);
    g.connect(drums);
    g.connect(clapVerb);
  }

  function bass(t, midi, len) {
    const end = t + len;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.006);
    g.gain.setValueAtTime(0.6, Math.max(t + 0.006, end - 0.03));
    g.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
    g.connect(bassBus);
    const lp = filter('lowpass', 900, 5);
    lp.frequency.setValueAtTime(1100, t);
    lp.frequency.exponentialRampToValueAtTime(240, t + 0.16);
    lp.connect(g);
    const saw = osc('sawtooth', mtof(midi)), sub = osc('sine', mtof(midi - 12));
    saw.connect(lp);
    sub.connect(gain(0.8, g));
    for (const o of [saw, sub]) { o.start(t); o.stop(end + 0.05); }
  }

  function stab(t, notes, len, cutoff) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.25);
    g.connect(chordBus);
    const lp = filter('lowpass', cutoff, 4);
    lp.frequency.setValueAtTime(Math.min(cutoff * 1.8, ctx.sampleRate * 0.45), t);
    lp.frequency.exponentialRampToValueAtTime(cutoff, t + 0.12);
    lp.connect(g);
    for (const m of notes) for (const cents of [-7, 7]) {
      const o = osc('sawtooth', mtof(m), cents);
      o.connect(lp); o.start(t); o.stop(t + len + 0.3);
    }
  }

  function pad(t, notes, dur, level) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level, t + 1.2);
    g.gain.setValueAtTime(level, t + dur - 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    g.connect(padBus);
    const lp = filter('lowpass', 1400, 0.7);
    lp.connect(g);
    for (const m of notes) for (const cents of [-10, 10]) {
      const o = osc('triangle', mtof(m), cents);
      o.connect(lp); o.start(t); o.stop(t + dur + 0.7);
    }
  }

  function riser(t, dur) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + dur);
    const bp = filter('bandpass', 300, 2);
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(Math.min(7000, ctx.sampleRate * 0.45), t + dur);
    noiseAt(t, dur).connect(bp).connect(g);
    g.connect(comp);
    g.connect(clapVerb);
  }

  function chordCutoff(part, bar, s) {
    const progress = (from, bars) => Math.min(1, (bar - from + s / 16) / bars);
    if (part === 'intro') return 350 + progress(0, 4) * 800;
    if (part === 'lobby') return 1000 + 300 * Math.sin(bar * 0.5);
    if (part === 'break') return 900 + progress(15, 3) * 2800;
    return (part === 'drop' ? 2000 : 1300) + 600 * Math.sin(bar * 0.45);
  }

  function playStep(mode, n, t) {
    const index = Math.floor(n / 16), s = n % 16;
    const tour = mode === 'tour';
    const bar = tour ? tourBar(index) : lobbyBar(index);
    const part = tour ? tourSection(bar) : lobbySection(bar);
    const chordBars = tour ? MISSION_BARS : 4;
    const chord = CHORDS[Math.floor(bar / chordBars) % CHORDS.length];
    const full = part === 'groove' || part === 'drop';
    if (part !== 'break' && s % 4 === 0) kick(t);
    if ((full || part === 'lobby') && (s === 4 || s === 12)) clap(t);
    if (s % 4 === 2) hat(t, part === 'drop' ? 0.18 : 0.06, part === 'break' ? 0.12 : 0.3, hatsRight);
    else if (part !== 'break' || bar === 17) hat(t, 0.03, (s % 2 ? 0.1 : 0.05) * (0.7 + 0.3 * Math.random()), shakerLeft);
    if (full || part === 'lobby') for (const [step, semis, len] of BASS) if (step === s) bass(t, chord.bass + semis, len * STEP);
    if (part !== 'intro' || bar >= 1) {
      const stabs = bar % 2 ? [...STABS, [13, 1]] : STABS;
      for (const [step, len] of stabs) if (step === s) stab(t, chord.notes, len * STEP, chordCutoff(part, bar, s));
    }
    if (s === 0 && bar % chordBars === 0) pad(t, chord.notes, chordBars * 16 * STEP, part === 'break' ? 0.3 : 0.09);
    if (tour && s === 0 && bar === 17) riser(t, 16 * STEP);
    if (tour && s === 0 && bar === 18) crash(t);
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
          playStep(mode, n, next + (n % 2 ? STEP * SWING : 0));
          if (impact) crash(next);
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
        track = createHouse(ctx, master);
      }
      try { await ctx.resume(); } catch { on = false; }
      if (!on || ctx.state !== 'running') return false;
      if (!timer) { track.restart(ctx.currentTime + 0.05, pendingBar); pendingBar = null; }
      fadeTo(VOLUME, 1.2);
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
