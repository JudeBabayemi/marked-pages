// Reads highlights and chapters out of a PDF, in the browser. Exposes PdfImport.read(file, onProgress), and open, words, join and locate for the reader.
// 1. Standard annotations (Highlight, Underline...) are matched to the words under them.
// 2. Apps such as Apple Books may save highlights as drawings instead. For those pages the page is
//    painted and words sitting on a highlighter-like colour are collected.
const PdfImport = (() => {
  const CDN = "pdf/";
  let lib;
  const load = () => lib ||= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = CDN + "pdf.min.js";
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + "pdf.worker.min.js"; ok(pdfjsLib); };
    s.onerror = () => { lib = null; no(new Error("The PDF reader could not load. Check your connection and try again.")); };
    document.head.append(s);
  });

  const HUES = [["yellow", 54], ["green", 110], ["blue", 205], ["purple", 270], ["pink", 335], ["orange", 30]];
  function hsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: mx ? d / mx : 0, v: mx / 255 };
  }
  function colourName(c) {
    if (!c || c.length < 3) return "yellow";
    const { h, s } = hsv(...c);
    if (s < .08) return "yellow";
    if (h < 14) return "pink";
    const gap = x => Math.min(Math.abs(h - x), 360 - Math.abs(h - x));
    return HUES.reduce((a, b) => gap(b[1]) < gap(a[1]) ? b : a)[0];
  }

  // Words in reading order, with boxes in PDF units (origin bottom left).
  const ruler = document.createElement("canvas").getContext("2d");
  ruler.font = "20px serif";
  function wordsOf(items) {
    const out = [];
    let space = true, line = 0;
    for (const it of items) {
      if (it.str) {
        const [a, b, , , x, y] = it.transform, h = it.height || Math.hypot(a, b) || 10;
        const full = ruler.measureText(it.str).width || 1, flat = Math.abs(b) < Math.abs(a) * .2;
        let at = 0;
        for (const part of it.str.split(/(\s+)/)) {
          if (!part) continue;
          const w = ruler.measureText(part).width;
          if (/^\s/.test(part)) space = true;
          else {
            if (flat) out.push({ t: part, x: x + at / full * it.width, w: w / full * it.width, y, h, sp: space, line });
            space = false;
          }
          at += w;
        }
      }
      if (it.hasEOL) { space = true; line++; }
    }
    return out;
  }
  function join(ws) {
    let s = "", last;
    for (const w of ws) {
      if (last && last.line !== w.line && /[a-z]-$/.test(s) && /^[a-z]/.test(w.t)) s = s.slice(0, -1) + w.t;
      else s += (last && (w.sp || last.line !== w.line) ? " " : "") + w.t;
      last = w;
    }
    return s.replace(/\u00ad/g, "").trim();
  }

  function quadsOf(a) {
    const q = a.quadPoints;
    if (!q?.length) return [a.rect];
    return q.map(pts => {
      const p = Array.isArray(pts) || pts.length ? [...pts] : [];
      const xs = p.map(o => o.x), ys = p.map(o => o.y);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
  }

  async function scanColour(page, words, n) {
    if (!words.length) return [];
    const base = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(2, 900 / base.width) });
    const cv = document.createElement("canvas");
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const g = cv.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    const px = g.getImageData(0, 0, cv.width, cv.height).data, W = cv.width, H = cv.height;
    cv.width = 0;
    const at = (x, y) => { const i = (y * W + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const marker = c => { const k = hsv(...c); return k.s > .16 && k.v > .72; };
    // The paper itself may be tinted: a word only counts if its ground differs from the page corners.
    const paper = at(3, 3);
    const hit = words.map(w => {
      const [x1, y1] = vp.convertToViewportPoint(w.x, w.y - w.h * .1), [x2, y2] = vp.convertToViewportPoint(w.x + w.w, w.y + w.h * .75);
      const L = Math.min(x1, x2), R = Math.max(x1, x2), T = Math.min(y1, y2), B = Math.max(y1, y2);
      let yes = 0, all = 0, sum = [0, 0, 0];
      for (let i = 0; i < 14; i++) for (let j = 0; j < 7; j++) {
        const x = Math.round(L + (R - L) * (i + .5) / 14), y = Math.round(T + (B - T) * (j + .5) / 7);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const c = at(x, y);
        all++;
        if (marker(c) && Math.abs(c[0] - paper[0]) + Math.abs(c[1] - paper[1]) + Math.abs(c[2] - paper[2]) > 40) { yes++; sum = sum.map((v, k) => v + c[k]); }
      }
      return all && yes / all > .38 ? sum.map(v => v / yes) : null;
    });
    if (hit.filter(Boolean).length > words.length * .7) return []; // a coloured page, not a marked one
    const runs = [];
    let run = null;
    words.forEach((w, i) => {
      if (!hit[i]) return;
      const c = colourName(hit[i]);
      if (run && i - run.end <= 2 && c === run.c) run.end = i;
      else runs.push(run = { start: i, end: i, c });
    });
    return runs.map(r => ({ t: join(words.slice(r.start, r.end + 1)), c: r.c, p: n, o: n + r.start / 1e5, n: "" })).filter(h => h.t.length > 2);
  }

  async function outline(pdf, wordsBy) {
    let top = await pdf.getOutline() || [];
    if (top.length === 1 && top[0].items?.length > 1) top = top[0].items;
    const flat = [];
    for (const i of top) {
      if (i.items?.length && /^\s*(part|book|volume|section|unit)\b/i.test(i.title)) flat.push(i, ...i.items); else flat.push(i);
    }
    const out = [];
    for (const i of flat.slice(0, 300)) {
      try {
        const d = typeof i.dest === "string" ? await pdf.getDestination(i.dest) : i.dest;
        if (!d) continue;
        const p = (typeof d[0] === "number" ? d[0] : await pdf.getPageIndex(d[0])) + 1;
        const y = d[1]?.name === "XYZ" ? d[3] : /^FitB?H$/.test(d[1]?.name) ? d[2] : null;
        let k = 0;
        if (y != null) { k = wordsBy[p].findIndex(w => w.y <= y + 1); if (k < 0) k = wordsBy[p].length; }
        out.push({ title: i.title.replace(/\s+/g, " ").trim() || "Untitled", page: p, pos: p + k / 1e5 });
      } catch { /* a broken bookmark: skip it */ }
    }
    return out.sort((a, b) => a.pos - b.pos);
  }
  function guessChapters(wordsBy) {
    const seen = new Set(), out = [];
    const rx = /^(chapter|part|lesson|unit)\s+(\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;
    wordsBy.forEach((ws, p) => {
      if (!ws) return;
      const lines = [];
      ws.forEach((w, i) => { const l = lines.at(-1); if (l && l[0].line === w.line) l.push({ ...w, i }); else lines.push([{ ...w, i }]); });
      const found = lines.map((l, k) => ({ l, k, t: join(l) })).filter(x => x.t.length < 90 && rx.test(x.t));
      if (!found.length || found.length > 2) return; // several on one page is a contents list
      const f = found[0], key = f.t.match(rx)[0].toLowerCase();
      if (f.k > 5 || seen.has(key)) return;
      seen.add(key);
      let title = f.t;
      const next = lines[f.k + 1];
      if (title.length <= key.length + 1 && next && next[0].h >= f.l[0].h * .8 && join(next).length < 80) title += ": " + join(next);
      out.push({ title, page: p, pos: p + f.l[0].i / 1e5 });
    });
    return out;
  }

  async function open(file) {
    const L = await load();
    try { return await L.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise; }
    catch (e) {
      throw new Error(e.name === "PasswordException" ? "This PDF is locked with a password. Save an unlocked copy and import that." : "This file could not be read as a PDF.");
    }
  }
  async function read(file, tell) {
    const pdf = await open(file);
    const N = pdf.numPages, wordsBy = [], found = [], drawn = [];
    let noText = 0;
    for (let n = 1; n <= N; n++) {
      tell?.("Reading page " + n + " of " + N, n / N);
      const page = await pdf.getPage(n), words = wordsBy[n] = wordsOf((await page.getTextContent()).items), notes = [], here = [];
      for (const a of await page.getAnnotations()) {
        const said = (a.contentsObj?.str || "").trim();
        if (/^(Highlight|Underline|Squiggly|StrikeOut)$/.test(a.subtype)) {
          const qs = quadsOf(a), idx = [];
          words.forEach((w, i) => { const x = w.x + w.w / 2, y = w.y + w.h * .3; if (qs.some(q => x >= q[0] - 1 && x <= q[2] + 1 && y >= q[1] && y <= q[3])) idx.push(i); });
          if (!idx.length) { noText++; continue; }
          const t = join(idx.map(i => words[i]));
          here.push({ t, c: a.subtype === "Highlight" ? colourName(a.color) : "under", p: n, o: n + idx[0] / 1e5, n: said === t ? "" : said, y: a.rect[3] });
        } else if (/^(Text|FreeText)$/.test(a.subtype) && said) notes.push({ said, y: a.rect[3] });
        else if (/^(Ink|Stamp|Square|Polygon|Line)$/.test(a.subtype) && !drawn.includes(n)) drawn.push(n);
      }
      for (const m of notes) {
        const near = here.filter(h => Math.abs(h.y - m.y) < 40).sort((a, b) => Math.abs(a.y - m.y) - Math.abs(b.y - m.y))[0];
        if (near) near.n = [near.n, m.said].filter(Boolean).join("\n");
        else { const k = words.findIndex(w => w.y <= m.y); here.push({ t: "", c: "yellow", p: n, o: n + (k < 0 ? words.length : k) / 1e5, n: m.said }); }
      }
      found.push(...here.map(({ y, ...h }) => h));
      page.cleanup();
    }
    let chapters = await outline(pdf, wordsBy).catch(() => []);
    if (chapters.length < 2) { const g = guessChapters(wordsBy); if (g.length > chapters.length) chapters = g; }

    const marked = found.some(h => h.t);
    const scan = async (pages, tell) => {
      const out = [];
      let i = 0;
      for (const n of pages) {
        tell?.("Looking for highlighter colour, page " + n + " of " + N, ++i / pages.length);
        const page = await pdf.getPage(n);
        out.push(...await scanColour(page, wordsBy[n], n));
        page.cleanup();
      }
      return out;
    };
    const every = Array.from({ length: N }, (_, i) => i + 1), scanned = !marked;
    const add = list => { for (const h of list) if (!found.some(f => same(f, h))) found.push(h); found.sort((a, b) => a.o - b.o); };
    add(await scan(scanned ? every : drawn, tell));

    let meta = {}, cover = "";
    try { meta = (await pdf.getMetadata()).info || {}; } catch { }
    try {
      const p1 = await pdf.getPage(1), v = p1.getViewport({ scale: 1 }), vp = p1.getViewport({ scale: 220 / v.width }), cv = document.createElement("canvas");
      cv.width = vp.width; cv.height = vp.height;
      await p1.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
      cover = cv.toDataURL("image/jpeg", .7);
      if (cover.length > 40000) cover = cv.toDataURL("image/jpeg", .4);
    } catch { }
    const name = file.name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim();
    const mt = String(meta.Title || "").trim();
    return {
      title: mt.length > 2 && !/untitled|microsoft word|\.(docx?|indd|pdf|qxd|tex)$/i.test(mt) ? mt : name,
      author: String(meta.Author || "").trim(), fp: String(pdf.fingerprints?.[0] || ""), file: file.name,
      pages: N, chapters, cover, items: found, noText, scanned, hasText: wordsBy.some(w => w?.length),
      async more(tell) { add(await scan(every, tell)); this.scanned = true; },
      close() { pdf.destroy(); }
    };
  }
  const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  // The same passage found twice (an earlier import, or both methods) counts once.
  function same(a, b) {
    if (a.p !== b.p) return false;
    const x = norm(a.t), y = norm(b.t);
    if (!x || !y) return x === y && norm(a.n || "") === norm(b.n || "");
    const [s, l] = x.length < y.length ? [x, y] : [y, x];
    return l.includes(s) && s.length > l.length * .75;
  }
  // Finds a highlight's words on a page: {s, e} word indexes, or null. If the text repeats, the one nearest its saved place wins.
  function locate(ws, h) {
    const t = norm(h.t || "");
    if (!t) return null;
    let all = ws.all;
    if (!all) { let s = ""; const at = ws.map(w => { const p = s.length; s += norm(w.t); return p; }); all = ws.all = { s, at }; }
    const word = pos => { let lo = 0, hi = all.at.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (all.at[m] <= pos) lo = m; else hi = m - 1; } return lo; };
    const from = h.p == null ? 0 : all.at[Math.round((h.o - h.p) * 1e5)] ?? 0;
    const near = q => { let best = -1; for (let i = all.s.indexOf(q); i >= 0; i = all.s.indexOf(q, i + 1)) if (best < 0 || Math.abs(i - from) < Math.abs(best - from)) best = i; return best; };
    let a = near(t), b = a + t.length - 1;
    if (a < 0 && t.length > 60) { // a word or two differ: match the start and the end
      a = near(t.slice(0, 24));
      const z = a < 0 ? -1 : all.s.indexOf(t.slice(-24), a);
      if (z < 0 || z - a > t.length * 1.4) return null;
      b = z + 23;
    }
    return a < 0 ? null : { s: word(a), e: word(b) };
  }
  return { read, open, words: wordsOf, join, locate, same, norm };
})();
