// Reads the open PDF aloud. Two sources: Claude's voices (the tts capability, where it is offered) and the
// device's own voices (speechSynthesis). Text goes out in passages of a sentence or two, so the page can follow along.
// api: {pages(), words(n), here(), show(parts, rate), changed(), toast(msg), end()}
const Voice = api => {
  const SAMPLE = "This is how I’ll sound when I read to you.";
  const CLAUDE = [["buttery", "Buttery"], ["airy", "Airy"], ["glassy", "Glassy"], ["rounded", "Rounded"]];
  let tts = null, saved = {}, state = "off"; // off, starting, playing, paused
  try { saved = JSON.parse(localStorage.getItem("mp-voice")) || {}; } catch { }
  const keep = () => { try { localStorage.setItem("mp-voice", JSON.stringify(saved)); } catch { } };
  const synth = window.speechSynthesis;

  /* ---------- Device voices ---------- */
  // Browsers don't say whether a voice is male or female, so the common ones are known by name.
  const F = /\b(female|samantha|ava|allison|susan|zoe|nicky|joelle|noelle|karen|catherine|moira|tessa|fiona|serena|kate|martha|stephanie|victoria|isha|veena|flo|sandy|shelley|aria|jenny|michelle|emma|ana|sonia|libby|maisie|natasha|clara|neerja|emily|luna|zira|hazel|heera|linda|jane|nancy|sara|amber|ashley|cora|elizabeth|monica|ezinne|asilia|imani|leah|molly|yan|rosa)\b/i;
  const M = /\b(male|daniel|alex|tom|evan|nathan|aaron|arthur|oliver|gordon|lee|rishi|fred|reed|rocko|eddy|guy|davis|andrew|brian|christopher|eric|roger|steffan|ryan|thomas|william|liam|prabhat|connor|david|mark|george|james|ravi|tony|jason|abeo|chilemba|elimu|luke|mitchell|wayne|sam)\b/i;
  const ODD = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|kathy|ralph|deranged|hysterical|pipe|grandma|grandpa)\b/i;
  const rank = v => (/natural|premium|neural/i.test(v.name) ? 0 : /enhanced|siri/i.test(v.name) ? 1 : /google|online/i.test(v.name) ? 2 : /\b(eddy|flo|reed|rocko|sandy|shelley)\b/i.test(v.name) ? 5 : /samantha|daniel|karen|ava/i.test(v.name) ? 3 : 4);
  const land = l => { const r = l.split(/[-_]/).find((x, i) => i && /^[A-Z]{2}$/.test(x)); try { return r ? new Intl.DisplayNames(undefined, { type: "region" }).of(r) : ""; } catch { return r || ""; } };
  function device() {
    const mine = (navigator.language || "en").slice(0, 2).toLowerCase(), seen = new Set();
    return (synth?.getVoices() || []).filter(v => !ODD.test(v.name) && [mine, "en"].includes(v.lang.slice(0, 2).toLowerCase()))
      .map(v => ({ v, id: v.voiceURI, sex: F.test(v.name) ? "female" : M.test(v.name) ? "male" : "other", place: land(v.lang), name: v.name.replace(/^(Microsoft|Google)\s+/, "").replace(/\s*(Online)?\s*\((Natural|Enhanced|Premium)\).*$/i, "").replace(/\s+-\s+.*$|\s*\(.*\)$/, "") }))
      .filter(x => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => rank(a.v) - rank(b.v) || (b.v.lang.startsWith(mine) - a.v.lang.startsWith(mine)));
  }
  // The best voice of every country comes first, so no accent is crowded out by another's many voices.
  function top(sex) {
    const all = device().filter(x => x.sex === sex), seen = new Set(), one = all.filter(x => !seen.has(x.place) && seen.add(x.place));
    const list = [...one, ...all.filter(x => !one.includes(x)).slice(0, Math.max(0, 6 - one.length))];
    return all.filter(x => list.includes(x));
  }
  synth?.addEventListener?.("voiceschanged", () => api.changed());
  // What will be used now: the saved choice if it can be, else the best there is.
  function voice() {
    if (tts && saved.src !== "device") return { src: "claude", id: CLAUDE.some(c => c[0] === saved.id) ? saved.id : "buttery" };
    const all = device(), x = all.find(d => d.id === saved.id) || top("female")[0] || top("male")[0] || all[0];
    return x ? { src: "device", ...x } : null;
  }

  /* ---------- Turning pages into passages ---------- */
  const SHORT = /^["“‘(]*(mr|mrs|ms|dr|st|prof|vs|etc|e\.g|i\.e|cf|no|vol|fig|ch|pp?|jr|sr|[a-z])\.$/i, DONE = /[.!?…]["”’'»)\]]*\d*$/;
  const rowsOf = ws => { const rows = []; ws.forEach((w, i) => { const r = rows.at(-1); if (r && r.line === w.line) r.e = i; else rows.push({ line: w.line, s: i, e: i, y: w.y, h: w.h, x: w.x }); }); return rows; };
  const plain = (ws, r) => PdfImport.join(ws.slice(r.s, r.e + 1));
  const bare = t => t.replace(/\d+|\b[ivxlc]+\b/gi, "").replace(/\W+/g, " ").trim().toLowerCase();
  const edges = {}; // page -> its top and bottom two lines, to spot running headers
  async function edge(n) {
    if (n < 1 || n > api.pages()) return [];
    if (!edges[n]) { const ws = await api.words(n), rows = rowsOf(ws).sort((a, b) => b.y - a.y); edges[n] = [...new Set([...rows.slice(0, 2), ...rows.slice(-2)])].map(r => ({ s: r.s, y: r.y, t: plain(ws, r) })); }
    return edges[n];
  }
  // Lines to read on a page: page numbers and headers or footers repeated on nearby pages are left out.
  async function body(n) {
    const ws = await api.words(n), mine = await edge(n), near = (await Promise.all([n - 2, n - 1, n + 1, n + 2].map(edge))).flat();
    const extra = l => !bare(l.t) ? /^\W*(page\s*)?([\divxlc]+)\W*$/i.test(l.t) : near.some(o => Math.abs(o.y - l.y) < 4 && bare(o.t) === bare(l.t));
    // Working inwards from each edge, and stopping at the first line that belongs to the text.
    const skip = new Set(), half = Math.ceil(mine.length / 2);
    for (const side of [mine.slice(0, half), mine.slice(half).reverse()]) for (const l of side) { if (!extra(l)) break; skip.add(l.s); }
    return { ws, rows: rowsOf(ws).filter(r => !skip.has(r.s)) };
  }
  async function* passages(n, from) {
    let cur = [], prev = null;
    const cut = () => {
      const parts = [];
      for (const c of cur) { const p = parts.at(-1); if (p?.n === c.n) p.e = c.i; else parts.push({ n: c.n, s: c.i, e: c.i }); }
      let text = parts.map(p => PdfImport.join(cur.filter(c => c.n === p.n).map(c => c.w))).reduce((a, b) => /[a-z]-$/.test(a) && /^[a-z]/.test(b) ? a.slice(0, -1) + b : a + " " + b, "").trim();
      cur = [];
      text = text.replace(/([.!?,;:”"’])\d{1,3}(?=\s|$)/g, "$1").replace(/\[\d+(?:[,–-]\s*\d+)*\]/g, "").replace(/<|>|[*_`#]/g, " ").replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
      return /[\p{L}\p{N}]/u.test(text) ? { text: text.slice(0, 1900), parts } : null;
    };
    for (; n <= api.pages(); n++, from = 0) {
      const { ws, rows } = await body(n), gaps = rows.slice(1).map((r, k) => rows[k].y - r.y).filter(g => g > 0).sort((a, b) => a - b), usual = gaps[gaps.length >> 1] || 0;
      for (let k = 0; k < rows.length; k++) {
        const r = rows[k], up = rows[k - 1];
        if (r.e < from) { prev = r; continue; }
        // A new paragraph or heading: more space above than usual, or a different size of type.
        const apart = up ? up.y - r.y > usual * 1.35 || Math.abs(up.h - r.h) > Math.max(up.h, r.h) * .15 : prev && Math.abs(prev.h - r.h) > Math.max(prev.h, r.h) * .15;
        if (apart && cur.length) { const c = cut(); if (c) yield c; }
        prev = r;
        for (let i = Math.max(r.s, from); i <= r.e; i++) {
          cur.push({ n, i, w: ws[i] });
          const t = ws[i].t, len = cur.reduce((s, c) => s + c.w.t.length + 1, 0), next = ws[i + 1]?.t;
          if ((DONE.test(t) && !SHORT.test(t) && (!next || !/^[a-z]/.test(next)) && len >= 120) || (len > 420 && /[,;:—]$/.test(t)) || len > 700) { const c = cut(); if (c) yield c; }
        }
      }
    }
    const c = cur.length && cut(); if (c) yield c;
  }

  /* ---------- Playing ---------- */
  let list = [], source = null, over = false, at = 0, run = 0, sent = 0, filling = null, held = null, preview = false, ready = null, utter = null;
  const set = s => { if (state === s) return; state = s; wake(s === "playing" || s === "starting"); api.changed(); };
  async function fill(k) { // have passage k in the list, unless the book ends first
    while (list.length <= k && !over) {
      if (filling) { await filling; continue; }
      const src = source;
      filling = src.next().then(r => { if (src !== source) return; if (r.done) over = true; else list.push(r.value); }, () => { if (src === source) over = true; }).finally(() => filling = null);
      await filling;
    }
    return list[k];
  }
  function load(pos) { source = passages(pos.n, pos.i); list = []; over = false; at = 0; }
  const now = k => { at = k; if (list[k]) api.show(list[k].parts, rate()); api.changed(); fill(k + 4); };
  let lock = null, want = false, asking = false;
  async function wake(on) { // keeps the screen on, where the browser allows it, as a locked phone goes silent
    want = on;
    if (!want) { const l = lock; lock = null; l?.release()?.catch?.(() => { }); return; }
    if (lock || asking) return;
    asking = true; // one request at a time, or a second one would never be let go
    try { const l = await navigator.wakeLock?.request("screen"); if (l) { lock = l; l.addEventListener("release", () => { if (lock === l) lock = null; }); } } catch { }
    asking = false;
    if (!want) wake(false);
  }
  function hush() { run++; clearTimeout(held); held = null; utter = null; if (synth) synth.cancel(); if (tts?.active()) tts.stop().catch(() => { }); }

  const WHY = {
    rate_limited: "Claude’s voices have reached their limit for now. Try again later, or pick one of your device’s voices.",
    busy: "The microphone is in use. Try again when it’s off.", unavailable: "Claude’s voices aren’t available right now. You can pick one of your device’s voices.",
    upstream_error: "The voice stopped working. Press play to try again.", no_gesture: "Press play to continue."
  };
  function trouble(id, code, reason) {
    if (id !== run) return;
    const c = code === "stopped" ? reason : code;
    if (c === "stopped" || c === "replaced") return;
    run++;
    if (c === "not_granted") { tts = null; api.toast("Reading aloud is turned off for this app. You can turn it on in the app’s Permissions menu."); return stop(); }
    if (c === "viewer_stopped") return stop();
    set(preview ? "off" : "paused"); preview = false;
    if (WHY[c] || !["hidden", "interrupted", "time_limit"].includes(c)) api.toast(WHY[c] || WHY.upstream_error);
  }
  const line = k => ({ text: list[k].text, voice: voice().id, id: run + ":" + k });
  async function more(id) { // keep a few passages waiting behind the one being read
    while (id === run && sent < at + 4) {
      const k = sent, x = await fill(k);
      if (id !== run) return;
      if (!x) return;
      if (k !== sent) continue;
      sent++; tts.add([line(k)], { rate: rate() }).then(() => over && k === list.length - 1 && done(id), e => trouble(id, e.code, e.reason));
    }
  }
  function done(id) { if (id === run) { run++; stop(); api.toast("That’s the end of the book."); } }
  // Starts at passage k. Speaks within the tap itself when the passage is ready, as phones require.
  function play(k) {
    hush(); preview = false;
    const id = run, v = voice();
    if (!v) { set("off"); return api.toast("This browser has no voices to read with."); }
    set("starting");
    if (!list[k]) {
      if (v.src === "device") synth.speak(new SpeechSynthesisUtterance(" ")); // a silent word, so later ones are allowed
      return fill(k).then(x => { if (id !== run) return; if (x) play(k); else { stop(); api.toast(list.length ? "That’s the end of the book." : "There’s no text to read here. The pages may be scanned pictures."); } });
    }
    now(k);
    if (v.src === "claude") {
      const n = Math.min(list.length, k + 3), batch = []; for (let i = k; i < n; i++) batch.push(line(i));
      sent = n;
      tts.speak(batch, { rate: rate() }).then(() => over && n === list.length && done(id), e => trouble(id, e.code, e.reason));
      more(id);
    } else say(id, k, v);
  }
  function say(id, k, v) {
    const u = utter = new SpeechSynthesisUtterance(list[k].text);
    u.voice = v.v; u.lang = v.v.lang; u.rate = rate();
    u.onstart = () => { if (id === run) set("playing"); };
    u.onend = async () => { if (id !== run) return; const x = await fill(k + 1); if (id !== run) return; if (!x) return done(id); now(k + 1); say(id, k + 1, v); };
    u.onerror = e => { if (id === run && !/interrupted|canceled/.test(e.error)) trouble(id, e.error === "not-allowed" ? "no_gesture" : "upstream_error"); };
    synth.speak(u);
  }
  function setTts(t) {
    tts = t; api.changed();
    if (!t) return;
    t.setRate?.(rate());
    t.onLine(({ id }) => { const [r, k] = String(id).split(":").map(Number); if (r === run && k < list.length) { now(k); more(run); } });
    t.onState(({ state: s, reason }) => {
      if (state === "off" && !preview) return;
      if (s === "speaking") { hint = false; if (!preview) set("playing"); } else if (s === "paused") set("paused");
      else if (s === "idle" && reason !== "completed") trouble(run, reason);
    });
    t.onSound?.(e => { hint = e.drawn && !e.on; api.changed(); });
  }
  let hint = false;
  const rate = () => saved.rate || 1;
  function stop() { const was = state !== "off" || preview; hush(); preview = false; hint = false; set("off"); if (was) api.end(); }
  function pause() {
    if (state !== "playing" && state !== "starting") return;
    if (voice()?.src === "claude" && tts?.active() && state === "playing") { set("paused"); held = setTimeout(() => { held = null; }, 9e4); tts.pause().catch(() => { }); return; }
    hush(); set("paused");
  }
  function resume() {
    if (state !== "paused") return;
    if (held && tts?.active()) { clearTimeout(held); held = null; set("playing"); return tts.resume().catch(() => play(at)); }
    play(at); // from the start of the passage
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden && (state === "playing" || state === "starting")) { hush(); set("paused"); } });
  addEventListener("pagehide", () => { if (synth) synth.cancel(); });

  return {
    CLAUDE, setTts, top, voice, stop, pause, resume,
    get claude() { return !!tts; }, get state() { return state; }, get hint() { return hint; }, get rate() { return rate(); },
    get on() { return state !== "off"; }, get playing() { return state === "playing"; },
    // Gets the first passages ready, so that starting needs no wait.
    ready() { if (state !== "off") return; load(api.here()); fill(1); },
    start(pos) { if (pos) load(pos); else if (!source) load(api.here()); play(0); },
    reset() { stop(); source = null; list = []; for (const k in edges) delete edges[k]; },
    skip(d) { if (state !== "off") play(Math.max(0, at + d)); },
    choose(src, id) {
      saved.src = src; saved.id = id; keep(); api.changed();
      if (state === "playing" || state === "starting") return play(at);
      hush(); // a paused reading goes on in the new voice
      const v = voice(); if (!v) return;
      preview = true;
      const me = run;
      if (v.src === "claude") tts.speak(SAMPLE, { voice: v.id, rate: rate(), language: "en" }).then(() => { if (me === run) preview = false; }, e => { const p = state === "paused"; trouble(me, e.code, e.reason); if (p) set("paused"); });
      else { const u = utter = new SpeechSynthesisUtterance(SAMPLE); u.voice = v.v; u.lang = v.v.lang; u.rate = rate(); u.onend = () => { if (me === run) preview = false; }; synth.speak(u); }
    },
    wake,
    quiet() { if (preview) { preview = false; hush(); } },
    setRate(r) { saved.rate = r; keep(); api.changed(); tts?.setRate?.(r); if (voice()?.src === "device" && state === "playing") play(at); }
  };
};
