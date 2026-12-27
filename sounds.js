// Ambient sounds, made in the browser with Web Audio: no recordings, no downloads.
// Each sound layers a few loops of different lengths, so the mix takes minutes to repeat.
const Sounds = (() => {
  const LIST = [["rain", "Rain"], ["ocean", "Ocean"], ["stream", "Stream"], ["forest", "Forest"], ["fire", "Fireplace"], ["night", "Summer night"], ["hum", "Soft hum"]];
  // Evens out loudness between sounds (measured).
  const TRIM = { rain: .78, ocean: .78, stream: 1.35, forest: 1.3, fire: .66, night: 1.3, hum: .68 };
  const rnd = (a, b) => a + Math.random() * (b - a), TAU = Math.PI * 2;

  function buffer(ctx, secs, fill) { const b = ctx.createBuffer(2, Math.round(secs * ctx.sampleRate), ctx.sampleRate); for (let c = 0; c < 2; c++) fill(b.getChannelData(c), ctx.sampleRate, c); return b; }
  // Noise whose end is blended into its start, so the loop has no click.
  const noise = (ctx, secs, brown) => buffer(ctx, secs, (d, sr) => {
    const n = d.length, f = Math.round(sr * .5), x = new Float32Array(n + f);
    let a = 0, b = 0, c = 0, l = 0;
    for (let i = 0; i < n + f; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { l = (l + .02 * w) / 1.02; x[i] = l * 3.5; }
      else { a = .99765 * a + w * .099046; b = .963 * b + w * .2965164; c = .57 * c + w * 1.0526913; x[i] = (a + b + c + w * .1848) * .16; }
    }
    for (let i = 0; i < n; i++) d[i] = i < f ? x[i] * Math.sqrt(i / f) + x[n + i] * Math.sqrt(1 - i / f) : x[i];
  });
  // Many small events (drops, bubbles, chirps) scattered over a loop. An event past the end wraps to the start.
  const events = (ctx, secs, list) => {
    const b = ctx.createBuffer(2, Math.round(secs * ctx.sampleRate), ctx.sampleRate), L = b.getChannelData(0), R = b.getChannelData(1), sr = ctx.sampleRate;
    for (const e of list) {
      const n = Math.round(e.dur * sr), s = Math.round(e.at * sr), l = e.amp * Math.sqrt(1 - e.pan), r = e.amp * Math.sqrt(e.pan);
      for (let i = 0; i < n; i++) { const v = e.wave(i / sr, i / n), k = (s + i) % L.length; L[k] += v * l; R[k] += v * r; }
    }
    return b;
  };
  const many = (n, f) => Array.from({ length: n }, (_, i) => ({ pan: rnd(.1, .9), ...f(i) }));

  function build(ctx, name, out) {
    const live = [];
    const loop = (buf, gain, ...filters) => {
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      let node = s;
      for (const [type, freq, Q] of filters) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q ?? .7; node.connect(f); node = f; }
      const g = ctx.createGain(); g.gain.value = gain; node.connect(g).connect(out);
      s.start(0, Math.random() * buf.duration); live.push(s);
      return g.gain;
    };
    const sway = (param, hz, depth) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; g.gain.value = depth; o.connect(g).connect(param); o.start(); live.push(o); };
    const pink = s => noise(ctx, s), brown = s => noise(ctx, s, true);
    if (name === "rain") {
      sway(loop(pink(11), .8, ["highpass", 450], ["lowpass", 7500]), .05, .12);
      loop(brown(7.3), .25, ["lowpass", 220]);
      loop(events(ctx, 9.1, many(1100, () => { const f = rnd(1400, 5200); return { at: rnd(0, 9.1), dur: rnd(.006, .02), amp: .3 * Math.random() ** 3, wave: (t, p) => Math.sin(TAU * f * t) * (1 - p) ** 3 }; })), .8);
    } else if (name === "ocean") {
      const p = pink(13), a = loop(p, .5, ["lowpass", 750]), b = loop(pink(9.7), .16, ["highpass", 1300], ["lowpass", 6500]);
      sway(a, .085, .3); sway(a, .053, .12); sway(b, .085, .11); sway(b, .031, .04);
      loop(brown(8.3), .5, ["lowpass", 160]);
    } else if (name === "stream") {
      sway(loop(pink(10.3), .45, ["highpass", 500], ["lowpass", 2600]), .11, .06);
      const bubbles = (secs, n) => events(ctx, secs, many(n, () => { const f = rnd(320, 1500), up = rnd(1.1, 1.6), dur = rnd(.03, .11); return { at: rnd(0, secs), dur, amp: .32 * Math.random() ** 2, wave: (t, p) => Math.sin(TAU * f * (t + (up - 1) * t * t / dur / 2)) * Math.min(1, p * 12) * (1 - p) ** 2 }; }));
      loop(bubbles(8.7, 420), .8); loop(bubbles(6.1, 240), .6);
    } else if (name === "forest") {
      const w = loop(pink(12.1), .5, ["bandpass", 520, .5]), l = loop(pink(9.3), .16, ["highpass", 2400], ["lowpass", 8000]);
      sway(w, .07, .2); sway(w, .043, .1); sway(l, .07, .08); sway(l, .11, .04);
      const birds = [];
      for (let k = 0; k < 10; k++) {
        const at = k * 2.9 + rnd(0, 1.6), f = rnd(2500, 4300), pan = rnd(.1, .9), amp = rnd(.03, .09), gap = rnd(.12, .24), bend = rnd(-.25, .3);
        for (let j = 0, n = 2 + Math.floor(rnd(0, 4)); j < n; j++) { const dur = rnd(.06, .13); birds.push({ at: at + j * gap, dur, pan, amp, wave: (t, p) => Math.sin(TAU * f * (t + bend * t * t / dur / 2)) * Math.sin(Math.PI * p) ** 2 }); }
      }
      loop(events(ctx, 29, birds), .8);
    } else if (name === "fire") {
      const r = loop(brown(9.1), 1, ["lowpass", 260]); sway(r, .31, .18); sway(r, .13, .15);
      loop(pink(7.7), .1, ["highpass", 2200]);
      const pops = (secs, n) => events(ctx, secs, many(n, () => ({ at: rnd(0, secs), dur: rnd(.002, .012), amp: .9 * Math.random() ** 4, wave: (t, p) => (Math.random() * 2 - 1) * (1 - p) ** 2 })));
      loop(pops(13, 300), .7, ["lowpass", 6000]); loop(pops(8.9, 160), .6, ["bandpass", 1500, .8]);
    } else if (name === "night") {
      const sing = (f, every, secs, pan, amp) => { const out = []; for (let t = 0; t < secs - .01; t += every) for (let j = 0; j < 3; j++) out.push({ at: t + j * .042, dur: .032, pan, amp, wave: (x, p) => Math.sin(TAU * f * x) * Math.sin(Math.PI * p) }); return events(ctx, secs, out); };
      loop(sing(4150, .72, 7.2, .25, .1), .6); loop(sing(4480, .93, 9.3, .8, .07), .6); loop(sing(3700, 1.31, 13.1, .5, .04), .6);
      sway(loop(pink(12.7), .28, ["lowpass", 700]), .06, .1);
    } else loop(brown(12), 1, ["lowpass", 420]);
    return () => { for (const s of live) try { s.stop(); } catch { } };
  }

  let ctx, master, now = null, volume = .6;
  function stop(fade = 1.2) {
    if (!now) return;
    const { gain, end } = now; now = null;
    gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
    setTimeout(() => { end(); gain.disconnect(); if (!now) ctx.suspend(); }, fade * 1000 + 300);
  }
  return {
    LIST, TRIM, build,
    // Call from a tap: browsers only allow sound to begin that way.
    async play(name) {
      if (now?.name === name) return;
      if (!ctx) {
        try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { } // so an iPhone's silent switch doesn't mute it
        ctx = new (window.AudioContext || window.webkitAudioContext)(); master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
      }
      const ready = ctx.resume();
      stop();
      const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(master);
      now = { name, gain, end: build(ctx, name, gain) };
      gain.gain.setTargetAtTime(TRIM[name], ctx.currentTime, .5);
      await ready;
    },
    stop,
    pause(on) { if (now && ctx) on ? ctx.suspend() : ctx.resume().catch(() => { }); },
    get playing() { return now?.name || null; }, get volume() { return volume; },
    set volume(v) { volume = Math.min(1, Math.max(0, v)); if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, .05); }
  };
})();
