// The PDF reading view. Pages are drawn only while they are near the screen. Highlights are not stored as
// coordinates: PdfImport.locate finds their words on the page, so old, pasted and new ones all work.
// api: {load(book), list(bookId), add(bookId, items, colour), seen(bookId, page), moved(), card(h), menu(), toast(msg)}
const Reader = api => {
  const $ = id => document.getElementById(id), root = $("reader"), pane = $("r-pane"), pop = $("r-pop");
  let R = null, zoom = 1, auto = true, paper = "white", sel = null, drag = null, press = 0, flash = null, tick = 0, moved = 0, lastY = 0;
  try { paper = localStorage.getItem("mp-paper") || "white"; } catch { }
  const keep = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } };
  const narrow = () => pane.clientWidth < 700;
  // Layouts: "scroll" is one long column; "slide" puts pages side by side to swipe; "single" shows one page at a time.
  let layout = "scroll";
  const paged = () => layout !== "scroll", sizeKey = () => "mp-size-page";
  // The column always fits the width of the screen; pinching zooms it. Only the paged layouts have a size setting.
  function recall() { zoom = 1; auto = true; if (paged()) try { const z = Number(localStorage.getItem(sizeKey())); if (z) { zoom = Math.min(3, Math.max(.5, z)); auto = false; } } catch { } }
  try { const l = localStorage.getItem("mp-layout"); if (l === "slide" || l === "single") layout = l; } catch { }
  recall();
  // In the paged layouts on a phone, the text fills the width, without the PDF's own margins.
  function size() {
    const W = pane.clientWidth, base = Math.min(W - (narrow() ? 0 : 64), 860), t = paged() && auto && narrow() && R?.span;
    if (auto) zoom = t ? Math.min(1.7, Math.max(1, .92 / (t[1] - t[0]))) : 1;
    const w = Math.round(base * zoom);
    pane.classList.toggle("fit", !!auto);
    for (const l of ["slide", "single"]) root.classList.toggle(l, layout === l);
    if (paged()) {
      const H = pane.clientHeight - (narrow() ? 0 : 150);
      for (const p of R?.pages || []) {
        const pw = auto ? Math.floor(Math.min(w, H * p.vp.width / p.vp.height)) : w; // by default the whole page is in view
        p.el.style.width = pw + "px";
        p.el.style.marginLeft = Math.round(t && pw > W ? W / 2 - (t[0] + t[1]) / 2 * pw : auto ? (W - pw) / 2 : Math.max(0, (W - pw) / 2)) + "px";
      }
      if (auto && R?.pages.length) zoom = R.pages[(R.at || 1) - 1].el.offsetWidth / base;
      return;
    }
    for (const p of R?.pages || []) p.el.style.width = p.el.style.marginLeft = "";
    pane.style.setProperty("--w", w + "px");
  }
  function dress() { root.classList.remove("cream", "night"); if (paper !== "white") root.classList.add(paper); }
  function close() {
    root.hidden = true; document.body.classList.remove("reading");
    glide(false);
    if (!R) return;
    clear(); R.io?.disconnect(); R.pdf?.destroy(); R = null; $("r-pages").replaceChildren();
  }
  const message = (text, attach) => {
    const m = $("r-msg"); m.hidden = !text; m.replaceChildren();
    if (!text) return;
    const p = document.createElement("p"); p.textContent = text; m.append(p);
    if (attach) { $("r-bottom").hidden = true; const b = document.createElement("button"); b.className = "solid"; b.dataset.a = "attach"; b.dataset.b = attach; b.textContent = "Choose the PDF"; const a = document.createElement("a"); a.className = "btn"; a.href = "#book-" + attach; a.textContent = "See highlights"; m.append(b, a); }
  };

  async function open(book, target) {
    if (R?.id === book.id && !R.failed) { if (target) go(target); return; }
    close();
    const me = R = { id: book.id, pages: [], last: book.last || 1 };
    root.hidden = false; document.body.classList.add("reading");
    root.classList.remove("bare"); dress(); $("r-title").textContent = book.title;
    $("r-bottom").hidden = true;
    message("Opening the PDF…");
    try {
      const blob = await api.load(book);
      if (R !== me) return;
      if (!blob) { me.failed = true; return message(book.local ? "This PDF was too large to keep online, so it’s only on the device you added it from. Choose the file to read it here too." : "This book’s PDF isn’t in the app yet. Choose the file once and it stays with the book.", book.id); }
      const pdf = await PdfImport.open(blob);
      if (R !== me) return pdf.destroy();
      me.pdf = pdf;
      me.pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => { const page = await pdf.getPage(i + 1); return { n: i + 1, page, vp: page.getViewport({ scale: 1 }) }; }));
      if (R !== me) return;
    } catch (e) { if (R === me) { me.failed = true; message(e.message || "The PDF could not be opened.", book.id); } return; }
    message("");
    if (narrow()) {
      const N = me.pages.length, some = [...new Set([.2, .35, .5, .65, .8].map(f => Math.min(N - 1, Math.floor(N * f))))].map(i => me.pages[i]);
      await Promise.all(some.map(words)).catch(() => { });
      if (R !== me) return;
      const L = some.flatMap(p => p.box?.length > 8 ? [Math.min(...p.box.map(b => b[0]))] : []), Z = some.flatMap(p => p.box?.length > 8 ? [Math.max(...p.box.map(b => b[2]))] : []);
      if (L.length) me.span = [Math.max(0, Math.min(...L)), Math.min(1, Math.max(...Z))];
    }
    const watch = () => new IntersectionObserver(es => { for (const e of es) { const p = me.pages[e.target.dataset.n - 1]; p.near = e.isIntersecting; p.near ? drawPage(p) : drop(p); } }, { root: pane, rootMargin: "80% 0px" });
    me.watch = () => { me.io?.disconnect(); me.io = null; if (paged()) return around(me.at || 1); me.io = watch(); for (const p of me.pages) me.io.observe(p.el); };
    for (const p of me.pages) {
      p.el = document.createElement("div"); p.el.className = "pg"; p.el.dataset.n = p.n; p.el.style.aspectRatio = p.vp.width + "/" + p.vp.height;
      p.over = document.createElement("div"); p.over.className = "over"; p.el.append(p.over); p.slot = document.createElement("div"); p.slot.className = "slot"; p.slot.append(p.el); $("r-pages").append(p.slot);
    }
    size();
    $("r-bottom").hidden = me.pages.length < 1; $("r-page").max = me.pages.length;
    if (target) await go(target); else toPage(Math.min(book.last || 1, me.pages.length));
    me.watch();
    where(); pane.focus({ preventScroll: true });
  }

  const words = p => p.wait ||= p.page.getTextContent().then(t => {
    p.words = PdfImport.words(t.items);
    p.box = p.words.map(w => {
      const [a, b] = p.vp.convertToViewportPoint(w.x, w.y - w.h * .24), [c, d] = p.vp.convertToViewportPoint(w.x + w.w, w.y + w.h * .86);
      return [Math.min(a, c) / p.vp.width, Math.min(b, d) / p.vp.height, Math.max(a, c) / p.vp.width, Math.max(b, d) / p.vp.height];
    });
  });
  async function drawPage(p) {
    const css = p.el.clientWidth, dpr = Math.min(devicePixelRatio || 1, 2);
    if (p.drawn === css) return;
    p.drawn = css; p.task?.cancel();
    let s = css * dpr / p.vp.width;
    s = Math.min(s, Math.sqrt(9e6 / (p.vp.width * p.vp.height)));
    const vp = p.page.getViewport({ scale: s }), cv = document.createElement("canvas");
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height); cv.setAttribute("role", "img"); cv.setAttribute("aria-label", "Page " + p.n);
    try {
      await words(p);
      paint(p);
      // Highlights already in the file are shown as the app's own, so colour changes and removals are respected.
      p.mode ??= (await p.page.getAnnotations()).some(a => /^(Ink|Stamp|FreeText|Square|Polygon|Line)$/.test(a.subtype)) ? 1 : 0;
      if (p.drawn !== css) return;
      const task = p.task = p.page.render({ canvasContext: cv.getContext("2d"), viewport: vp, annotationMode: p.mode });
      await task.promise;
      if (p.drawn !== css) return;
      p.cv?.remove(); p.cv = cv; p.el.prepend(cv);
    } catch (e) { if (e?.name !== "RenderingCancelledException") { console.error(e); p.drawn = 0; } }
  }
  function drop(p) { p.task?.cancel(); p.drawn = 0; if (p.cv) { p.cv.width = 0; p.cv.remove(); p.cv = null; } }

  // One rectangle per line of text.
  function lines(p, s, e) {
    const out = [];
    for (let i = s; i <= e; i++) {
      const b = p.box[i], l = out.at(-1);
      if (!b) continue;
      if (l && Math.abs(l[1] - b[1]) < (b[3] - b[1]) * .5 && b[0] >= l[0] && b[0] - l[2] < .08) { l[2] = Math.max(l[2], b[2]); l[1] = Math.min(l[1], b[1]); l[3] = Math.max(l[3], b[3]); }
      else out.push([...b]);
    }
    return out;
  }
  const block = (r, cls) => { const d = document.createElement("i"); d.className = cls; Object.assign(d.style, { left: r[0] * 100 + "%", top: r[1] * 100 + "%", width: (r[2] - r[0]) * 100 + "%", height: (r[3] - r[1]) * 100 + "%" }); return d; };
  function paint(p) {
    if (!p.words) return;
    p.hits = [];
    const kids = [];
    for (const h of api.list(R.id)) {
      if (!h.text && !h.raw.t) continue;
      const at = h.p === p.n ? PdfImport.locate(p.words, h.raw) : h.p == null && R.found?.[h.id]?.n === p.n ? R.found[h.id] : null;
      if (!at) continue;
      const rs = lines(p, at.s, at.e);
      p.hits.push({ h, rs });
      for (const r of rs) kids.push(block(r, "m " + h.c + (flash === h.id ? " flash" : "")));
    }
    for (const v of R.voice || []) if (v.n === p.n) for (const r of lines(p, v.s, v.e)) kids.push(block(r, "say"));
    if (sel) {
      const [a, b] = ends();
      if (p.n >= a.n && p.n <= b.n) {
        const s = p.n === a.n ? a.i : 0, e = p.n === b.n ? b.i : p.words.length - 1;
        for (const r of lines(p, s, e)) kids.push(block(r, "sel"));
        if (!drag?.first) {
          const k = (i, end) => { const x = p.box[i], d = document.createElement("b"); d.className = "grip"; d.dataset.end = end; d.style.left = (end ? x[2] : x[0]) * 100 + "%"; d.style.top = x[3] * 100 + "%"; kids.push(d); };
          if (p.n === a.n) k(s, 0);
          if (p.n === b.n) k(e, 1);
        }
      }
    }
    p.over.replaceChildren(...kids);
  }
  const refresh = () => { if (R) for (const p of R.pages) if (p.near) paint(p); };

  /* ---------- Moving about ---------- */
  // In the paged layouts only the open page and its neighbours are drawn.
  function around(n) { for (const p of R.pages) { const near = Math.abs(p.n - n) <= 2; if (near) { p.near = true; drawPage(p); } else if (p.near) { p.near = false; drop(p); } } }
  function land(p) { // p is now the page being read
    if (!R.seeking) { $("r-page").value = p.n; $("r-of").textContent = p.n + " of " + R.pages.length; }
    $("r-prev").disabled = p.n === 1; $("r-next").disabled = p.n === R.pages.length;
    if (R.at === p.n) return;
    R.at = p.n; api.seen(R.id, p.n);
    if (paged()) { if (sel || !pop.hidden) clear(); if (R.io === null) around(p.n); }
    api.moved();
  }
  function turnTo(p, smooth) {
    if (layout === "single") { for (const q of R.pages) q.slot.classList.toggle("shown", q === p); land(p); }
    else { pane.scrollTo({ left: p.slot.offsetLeft, behavior: smooth && !matchMedia("(prefers-reduced-motion:reduce)").matches ? "smooth" : "instant" }); if (!smooth) land(p); }
  }
  // The reader's own tap, key or swipe to the next or previous page.
  function turn(d) {
    const p = R?.pages[(R.at || 1) - 1 + d];
    if (!p) return;
    byHand = performance.now(); p.slot.scrollTop = 0; turnTo(p, true);
    if (matchMedia("(pointer:coarse)").matches) root.classList.add("bare");
  }
  const scrollTo = (p, y) => {
    if (paged()) { turnTo(p); p.slot.scrollTop = y ? p.el.offsetHeight * y - pane.clientHeight * .28 : 0; return; }
    moved = performance.now(); pane.scrollTop = p.el.offsetTop + p.el.clientHeight * y - (y ? pane.clientHeight * .28 : 62);
  };
  const toPage = n => { const p = R?.pages[n - 1]; if (p) scrollTo(p, 0); };
  async function go(h) {
    const me = R, near = h.p ? [h.p, h.p + 1, h.p - 1, h.p + 2, h.p - 2] : R.pages.map(p => p.n);
    if (!h.p && R.pages.length > 60) api.toast("Looking for it in the PDF…");
    if (h.raw.t) for (const n of near) {
      const p = me.pages[n - 1];
      if (!p) continue;
      await words(p);
      if (R !== me) return;
      const at = PdfImport.locate(p.words, h.raw);
      if (!at) continue;
      if (h.p !== n) (me.found ||= {})[h.id] = { ...at, n };
      flash = h.id; scrollTo(p, p.box[at.s][1]); refresh();
      setTimeout(() => { if (flash === h.id) { flash = null; refresh(); } }, 2200);
      return;
    }
    const p = me.pages[(h.p || 0) - 1];
    if (!p) { toPage(1); return api.toast("These words weren’t found in this PDF."); }
    await words(p);
    const k = Math.round((h.o - h.p) * 1e5);
    scrollTo(p, p.box[k]?.[1] || 0);
    if (h.raw.t) api.toast("The exact words weren’t found, so here is their page.");
  }
  function where() {
    tick = 0;
    if (!R?.pages.length) return;
    if (layout === "single") return land(R.pages[(R.at || 1) - 1]);
    if (layout === "slide") return land(R.pages[Math.min(R.pages.length, Math.max(1, Math.round(pane.scrollLeft / pane.clientWidth) + 1)) - 1]);
    const y = pane.scrollTop + pane.clientHeight * .4, p = R.pages.findLast(p => p.el.offsetTop <= y) || R.pages[0];
    if (matchMedia("(pointer:coarse)").matches && performance.now() - moved > 400 && pane.scrollTop - lastY > 6 && !sel && pop.hidden) root.classList.add("bare");
    lastY = pane.scrollTop;
    land(p);
  }
  pane.addEventListener("scroll", () => { if (performance.now() - handAt < REST) handAt = performance.now(); tick ||= requestAnimationFrame(where); });
  function setZoom(z) {
    if (!R?.pages.length || !paged()) return;
    if (z) { auto = false; zoom = Math.min(3, Math.max(.5, z)); keep(sizeKey(), zoom); } else { auto = true; keep(sizeKey(), null); }
    fit();
  }
  function fit() {
    if (!R?.pages.length) return;
    const p = R.pages[(R.at || 1) - 1], f = (pane.scrollTop - p.el.offsetTop) / p.el.clientHeight;
    size(); hide(); moved = performance.now();
    if (paged()) { turnTo(p); return around(p.n); }
    pane.scrollTop = p.el.offsetTop + f * p.el.clientHeight;
    for (const q of R.pages) if (q.near) drawPage(q);
  }
  function setLayout(l) {
    if (l === layout) return;
    if (l !== "scroll") glide(false);
    layout = l; keep("mp-layout", l === "scroll" ? null : l); recall(); clear();
    if (!R?.pages.length) return size();
    const p = R.pages[(R.at || 1) - 1];
    size(); scrollTo(p, 0); R.watch();
  }
  // While pinched in, the page can be dragged in every direction.
  window.visualViewport?.addEventListener("resize", () => pane.classList.toggle("pinched", visualViewport.scale > 1.02));
  let was = "";
  const resize = new ResizeObserver(() => { const k = pane.clientWidth + (paged() ? "x" + pane.clientHeight : ""); if (k !== was) { was = k; fit(); } });
  resize.observe(pane);
  $("r-page").oninput = e => { if (R) { R.seeking = true; $("r-of").textContent = e.target.value + " of " + R.pages.length; } };
  $("r-page").onchange = e => { if (R) { R.seeking = false; toPage(Number(e.target.value)); } };
  async function toPos(v) {
    const p = R?.pages[Math.floor(v) - 1];
    if (!p) return;
    await words(p);
    const k = Math.round((v - p.n) * 1e5);
    scrollTo(p, k ? Math.max(.001, p.box[k]?.[1] || 0) : 0);
  }

  /* ---------- Auto-scroll ---------- */
  // The long column moves by itself. Speed is set against the page's width, so a larger text size keeps the same reading pace.
  // Touching the page holds it; it carries on from there once the page has come to rest.
  const REST = 900;
  let gl = "", pace = 4, pos = 0, then = 0, touching = false, handAt = -1e5, frame = 0;
  try { pace = Math.min(10, Math.max(1, Math.round(Number(localStorage.getItem("mp-pace"))) || 4)); } catch { }
  const hand = down => () => { if (down != null) touching = down; handAt = performance.now(); };
  pane.addEventListener("touchstart", hand(true), { passive: true }); for (const e of ["touchend", "touchcancel"]) addEventListener(e, () => { if (touching) hand(false)(); }, { passive: true });
  pane.addEventListener("wheel", hand(), { passive: true }); pane.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") handAt = performance.now(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && gl === "on") glide("paused"); });
  function glide(to) {
    to = to || "";
    if (to && (paged() || !R?.pages.length)) return;
    if (to === gl) return;
    const fresh = !gl; gl = to; cancelAnimationFrame(frame);
    if (gl === "on") { clear(); pos = pane.scrollTop; then = performance.now(); handAt = -1e5; if (fresh && matchMedia("(pointer:coarse)").matches) root.classList.add("bare"); frame = requestAnimationFrame(step); }
    api.glided(gl);
  }
  function step(t) {
    if (gl !== "on" || !R?.pages.length) return;
    frame = requestAnimationFrame(step);
    const dt = Math.min(100, Math.max(0, t - then)); then = t;
    const now = pane.scrollTop;
    if (touching || performance.now() - handAt < REST || sel || drag || !pop.hidden || R.seeking || document.querySelector("dialog[open]") || (innerWidth < 900 && !$("r-panel").hidden)) { pos = now; return; }
    if (Math.abs(now - pos) > 2) pos = now; // moved some other way, by the page slider for one
    const p = R.pages.at(-1);
    if (now + pane.clientHeight * .6 >= p.el.offsetTop + p.el.clientHeight || (pos - now > 1.5 && now + pane.clientHeight >= pane.scrollHeight - 2)) { glide(false); root.classList.remove("bare"); return api.ended(); }
    pos += 3 * 1.4 ** (pace - 1) * R.pages[0].el.clientWidth / 414 * dt / 1000;
    pane.scrollTop = pos;
  }

  /* ---------- Reading aloud ---------- */
  let byHand = -1e5; // when the reader last scrolled themselves: the page doesn't pull them back for a while
  for (const e of ["wheel", "touchmove"]) pane.addEventListener(e, () => { byHand = performance.now(); }, { passive: true });
  let later = 0;
  function speak(parts, rate) {
    clearTimeout(later);
    if (!R) return;
    R.voice = parts; refresh();
    const v = parts?.[0], p = v && R.pages[v.n - 1];
    if (!p || drag || !pop.hidden || performance.now() - byHand < 8000) return;
    if (paged()) {
      if (p.n !== R.at) turnTo(p, Math.abs(p.n - R.at) === 1);
      // A sentence that runs onto the next page: turn at about the moment the voice gets there.
      if (parts[1]) { const me = R, chars = p.words.slice(v.s, v.e + 1).reduce((s, w) => s + w.t.length + 1, 0); later = setTimeout(() => { if (R === me && R.at === p.n && paged() && api.speaking() && !drag && pop.hidden) turnTo(R.pages[parts[1].n - 1], true); }, chars * 1000 / (14.5 * (rate || 1))); }
      const y = p.el.offsetHeight * p.box[v.s][1], H = p.slot.clientHeight;
      if (p.slot.scrollHeight > H + 4 && (y < p.slot.scrollTop + 60 || y > p.slot.scrollTop + H * .6)) p.slot.scrollTop = y - H * .2;
      return;
    }
    const last = parts.at(-1), q = R.pages[last.n - 1], H = pane.clientHeight, top = p.el.offsetTop + p.box[v.s][1] * p.el.clientHeight, end = q.el.offsetTop + (q.box?.[last.e]?.[3] || 0) * q.el.clientHeight;
    if (top >= pane.scrollTop + 60 && end <= pane.scrollTop + H - 150) return;
    moved = performance.now() + 900;
    pane.scrollTo({ top: top - H * .2, behavior: matchMedia("(prefers-reduced-motion:reduce)").matches || Math.abs(top - pane.scrollTop) > H * 2 ? "auto" : "smooth" });
  }
  // The first word in view.
  function first() {
    if (paged()) { const p = R.pages[(R.at || 1) - 1], top = p.slot.scrollTop, i = top > 4 && p.box ? p.box.findIndex(b => b[1] * p.el.offsetHeight >= top) : 0; return { n: p.n, i: Math.max(0, i) }; }
    const y = pane.scrollTop + 58, p = R.pages.find(p => p.el.offsetTop + p.el.clientHeight > y + 40) || R.pages.at(-1);
    const i = p.box ? p.box.findIndex(b => p.el.offsetTop + b[1] * p.el.clientHeight >= y) : 0;
    return i < 0 && p.n < R.pages.length ? { n: p.n + 1, i: 0 } : { n: p.n, i: Math.max(0, i) };
  }

  /* ---------- Selecting and highlighting ---------- */
  const ends = () => { const { a, f } = sel; return a.n < f.n || (a.n === f.n && a.i <= f.i) ? [a, f] : [f, a]; };
  function wordAt(x, y, reach = Infinity) {
    let best = null, d = Infinity;
    for (const p of R.pages) {
      if (!p.near || !p.box?.length || (paged() && p.n !== R.at)) continue;
      const r = p.el.getBoundingClientRect();
      if (y < r.top - 20 || y > r.bottom + 20) continue;
      p.box.forEach((b, i) => {
        const dx = Math.max(r.left + b[0] * r.width - x, x - r.left - b[2] * r.width, 0), dy = Math.max(r.top + b[1] * r.height - y, y - r.top - b[3] * r.height, 0), q = dx + dy * 4;
        if (q < d) { d = q; best = { n: p.n, i }; }
      });
    }
    return d <= reach ? best : null;
  }
  function hitAt(x, y) {
    for (const p of R.pages) {
      if (!p.near || !p.hits || (paged() && p.n !== R.at)) continue;
      const r = p.el.getBoundingClientRect(), u = (x - r.left) / r.width, v = (y - r.top) / r.height;
      const hit = p.hits.findLast(t => t.rs.some(b => u >= b[0] && u <= b[2] && v >= b[1] && v <= b[3]));
      if (hit) return { p, ...hit };
    }
  }
  const hide = () => { pop.hidden = true; pop.replaceChildren(); };
  function clear() { sel = drag = null; clearTimeout(press); hide(); refresh(); }
  function show(p, box, html, label) {
    pop.innerHTML = html; pop.setAttribute("aria-label", label); pop.hidden = false;
    const E = p.el.getBoundingClientRect(), P = pane.getBoundingClientRect(), left = E.left - P.left + pane.scrollLeft, up = E.top - P.top + pane.scrollTop;
    const x = left + (box[0] + box[2]) / 2 * p.el.clientWidth - pop.offsetWidth / 2, L = pane.scrollLeft + 8;
    pop.style.left = Math.max(L, Math.min(x, pane.scrollLeft + pane.clientWidth - pop.offsetWidth - 8)) + "px";
    let y = up + box[3] * p.el.clientHeight + 26;
    if (y + pop.offsetHeight > pane.scrollTop + pane.clientHeight) y = Math.max(pane.scrollTop + 8, up + box[1] * p.el.clientHeight - pop.offsetHeight - 10);
    pop.style.top = y + "px";
  }
  function menu() { const b = ends()[1], p = R.pages[b.n - 1]; show(p, p.box[b.i], api.menu(), "Highlight the selected text"); }
  function openCard(id, focus) {
    for (const p of R.pages) { const t = p.near && p.hits?.find(t => t.h.id === id); if (t) { show(p, t.rs.at(-1), api.card(t.h), "Highlight"); if (focus) pop.querySelector("textarea")?.focus(); return; } }
  }
  const text = () => picked().map(x => x.t).join(" ");
  function picked() {
    const [a, b] = ends(), out = [];
    for (let n = a.n; n <= b.n; n++) {
      const p = R.pages[n - 1], s = n === a.n ? a.i : 0, e = n === b.n ? b.i : p.words.length - 1, t = PdfImport.join(p.words.slice(s, e + 1));
      if (t) out.push({ t, p: n, o: n + s / 1e5 });
    }
    return out;
  }
  function mark(colour, note) {
    if (!sel) return;
    const ids = api.add(R.id, picked(), colour);
    clear();
    if (note) openCard(ids.at(-1), true);
  }

  pane.addEventListener("pointerdown", e => {
    if (!R?.pages.length || e.button || pop.contains(e.target)) return;
    const grip = e.target.closest(".grip");
    if (grip) { const [a, b] = ends(); sel = grip.dataset.end === "1" ? { a, f: b } : { a: b, f: a }; drag = { on: true, id: e.pointerId, lift: 22 }; hide(); pane.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    if (!paged() && !e.target.closest(".pg")) return;
    const w = e.target.closest(".pg") && wordAt(e.clientX, e.clientY, e.pointerType === "touch" ? 30 : 60);
    drag = { on: false, first: true, id: e.pointerId, x: e.clientX, y: e.clientY, w, touch: e.pointerType === "touch", lift: 0 };
    if (drag.touch && w) press = setTimeout(() => { if (!drag) return; hide(); drag.on = true; sel = { a: w, f: w }; refresh(); }, 380);
  });
  pane.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      if (drag.touch || !drag.w) { clearTimeout(press); drag = null; return; }
      drag.on = true; hide(); sel = { a: drag.w, f: drag.w }; pane.setPointerCapture(e.pointerId);
    }
    const r = pane.getBoundingClientRect();
    const box = paged() ? R.pages[R.at - 1].slot : pane;
    if (e.clientY > r.bottom - 36) box.scrollTop += 14; else if (e.clientY < r.top + 36) box.scrollTop -= 14;
    const w = wordAt(e.clientX, e.clientY - drag.lift);
    if (w && (w.n !== sel.f.n || w.i !== sel.f.i)) { sel.f = w; refresh(); }
  });
  pane.addEventListener("pointerup", e => {
    if (!drag || e.pointerId !== drag.id) return;
    clearTimeout(press);
    const on = drag.on; drag = null;
    if (on) { refresh(); return menu(); }
    const hit = hitAt(e.clientX, e.clientY);
    const busy = sel || !pop.hidden;
    sel = null; hide(); refresh();
    if (hit) return openCard(hit.h.id);
    if (busy) return;
    const r = pane.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
    if (paged() && (x < .2 || x > .8)) turn(x < .5 ? -1 : 1); else root.classList.toggle("bare");
  });
  pane.addEventListener("pointercancel", () => { clearTimeout(press); if (drag?.on) { drag = null; refresh(); menu(); } else drag = null; });
  // Swipes in the single page layout; the slide layout scrolls by itself.
  let swipe = null;
  pane.addEventListener("touchstart", e => { const s = R?.pages.length && R.pages[(R.at || 1) - 1].slot; swipe = layout === "single" && e.touches.length === 1 && s && !pop.contains(e.target) && (auto || s.scrollWidth <= s.clientWidth + 1) ? e.touches[0] : null; }, { passive: true });
  pane.addEventListener("touchend", e => {
    if (!swipe || drag?.on || sel) return;
    const t = e.changedTouches[0], dx = t.clientX - swipe.clientX, dy = t.clientY - swipe.clientY; swipe = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
  });
  $("r-prev").onclick = () => turn(-1); $("r-next").onclick = () => turn(1);
  pane.addEventListener("dblclick", e => { if (!R?.pages.length || pop.contains(e.target)) return; const w = wordAt(e.clientX, e.clientY, 10); if (w && !hitAt(e.clientX, e.clientY)) { sel = { a: w, f: w }; refresh(); menu(); } });
  pane.addEventListener("touchmove", e => { if (drag?.on) e.preventDefault(); }, { passive: false });
  pane.addEventListener("contextmenu", e => { if (sel || drag) e.preventDefault(); });
  document.addEventListener("keydown", e => {
    if (root.hidden || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") { clear(); root.classList.remove("bare"); }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.nodeName) || e.metaKey || e.ctrlKey) return;
    if (paged()) { const d = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key] || (e.key === " " && !/^(BUTTON|A)$/.test(e.target.nodeName) ? 1 : 0); if (d) { e.preventDefault(); return turn(d); } }
    if (e.key === "+" || e.key === "=") setZoom(zoom * 1.2);
    if (e.key === "-") setZoom(zoom / 1.2);
  });
  return { glide, get gliding() { return gl; }, get pace() { return pace; }, set pace(n) { pace = Math.min(10, Math.max(1, Math.round(n) || 4)); keep("mp-pace", pace); api.glided(gl); }, speak, first, picked: () => sel && ends()[0], count: () => R?.pages.length || 0, words: async n => { const p = R.pages[n - 1]; await words(p); return p.words; }, bare: v => { clear(); root.classList.toggle("bare", v); }, toPos, zoomBy: f => setZoom(zoom * f), fitText: () => setZoom(0), get auto() { return auto; }, get paper() { return paper; }, get layout() { return layout; }, setLayout, setPaper(p) { paper = p; keep("mp-paper", p); dress(); }, get at() { return R?.at || 1; }, get ok() { return !!R?.pages.length; }, open, close, refresh, mark, text, clear, reset() { if (R) R.failed = true; }, get id() { return R?.id; } };
};
