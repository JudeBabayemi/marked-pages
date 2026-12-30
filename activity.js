// Reading time, streaks, the daily goal and the reading calendar.
// One document per day, id YYYY-MM-DD: {b: {<book id>: {t: title, by: {<device>: seconds}}}}.
// Each device adds up its own seconds, so reading on two devices never overwrites either.
// api: {days(), goal(), setGoal(n), reading(), book(id), cover(b), door(b), put(id, whole, patch), dialog(html), shut(), render(), toast(msg), esc, ib, ic}
const Activity = api => {
  const { esc } = api, IDLE = 5 * 60e3, COUNTS = 60; // seconds in a day before it counts as a reading day
  let device = Math.random().toString(36).slice(2, 8);
  try { device = localStorage.getItem("mp-device") || device; localStorage.setItem("mp-device", device); } catch { }
  const two = n => String(n).padStart(2, "0"), key = d => d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
  const day = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n), date = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const sum = o => Object.values(o || {}).reduce((s, x) => s + (Number(x) || 0), 0);
  const books = k => Object.entries(api.days().get(k)?.b || {}).map(([id, x]) => ({ id, title: api.book(id)?.title || x.t || "Untitled", secs: sum(x.by) })).filter(x => x.secs >= 1).sort((a, b) => b.secs - a.secs);
  const secs = k => books(k).reduce((s, x) => s + x.secs, 0), read = k => secs(k) >= COUNTS;
  const time = s => { const m = Math.floor(s / 60), h = Math.floor(m / 60); return m < 1 ? (s >= 1 ? "Under a minute" : "0 min") : h ? h + " hr" + (m % 60 ? " " + m % 60 + " min" : "") : m + " min"; };
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");

  /* ---------- The clock ---------- */
  let last = performance.now(), active = last;
  const stir = () => { active = performance.now(); };
  for (const e of ["pointerdown", "pointermove", "keydown", "wheel", "touchmove", "scroll"]) addEventListener(e, stir, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => { last = active = performance.now(); });
  setInterval(() => {
    const t = performance.now(), dt = Math.min(t - last, 15e3); last = t;
    const b = api.reading();
    if (!b || document.hidden || (t - active > IDLE && !api.listening())) return;
    const k = key(new Date()), before = secs(k), d = api.days().get(k) || { b: {} }, mine = (d.b?.[b.id]?.by?.[device] || 0) + dt / 1000;
    const whole = { ...d, b: { ...d.b, [b.id]: { t: b.title, by: { ...d.b?.[b.id]?.by, [device]: Math.round(mine * 10) / 10 } } } };
    const patch = { b: Object.fromEntries(Object.entries(whole.b).filter(([, x]) => x.by?.[device]).map(([id, x]) => [id, { t: x.t, by: { [device]: x.by[device] } }])) };
    api.put(k, whole, patch);
    const g = api.goal() * 60, after = secs(k);
    if (g && before < g && after >= g) api.toast("You’ve reached today’s goal of " + time(g) + ".");
    else if (before < COUNTS && after >= COUNTS && streak() > 1) api.toast(streak() + " day streak.");
  }, 5000);

  /* ---------- Sums ---------- */
  function streak() {
    let d = new Date(), n = 0;
    if (!read(key(d))) d = day(d, -1); // today isn't over, so it can't break the streak yet
    while (read(key(d))) { n++; d = day(d, -1); }
    return n;
  }
  function longest() {
    let best = 0, n = 0, prev = "";
    for (const k of [...api.days().keys()].filter(read).sort()) { n = prev && key(day(date(prev), 1)) === k ? n + 1 : 1; best = Math.max(best, n); prev = k; }
    return best;
  }
  const first = (() => { try { const l = new Intl.Locale(navigator.language), w = l.getWeekInfo?.() || l.weekInfo; return w ? w.firstDay % 7 : 0; } catch { return 0; } })();
  const names = f => Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + (first + i) % 7).toLocaleDateString(undefined, { weekday: f }));
  const week = () => Array.from({ length: 7 }, (_, i) => day(new Date(), i - 6)), letter = d => d.toLocaleDateString(undefined, { weekday: "narrow" });
  const long = (d, o = { weekday: "long", day: "numeric", month: "long" }) => d.toLocaleDateString(undefined, o);

  /* ---------- Views ---------- */
  function ring(size, inner) {
    const s = secs(key(new Date())), g = api.goal() * 60, f = g ? Math.min(1, s / g) : 0;
    return `<div class="ring" style="width:${size}px;height:${size}px"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44"/>${f ? `<circle class="fill" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="${(f * 100).toFixed(1)} 100"/>` : ""}</svg>${inner}</div>`;
  }
  const today = () => { const s = secs(key(new Date())), g = api.goal(); return g ? (s >= g * 60 ? time(s) + " today, goal reached" : Math.floor(s / 60) + " of " + g + " min today") : s >= 1 ? time(s) + " today" : "Nothing read yet today"; };
  // The small card on the library screen.
  function strip() {
    const n = streak(), t = key(new Date());
    return `<a class="streak" data-k="streak" href="#activity" aria-label="${n ? n + " day streak" : "No streak yet"}. ${today()}. Open activity">${ring(56, api.ic("flame"))}<div><b>${n ? n + " day streak" : "Start a streak today"}</b><small>${today()}</small></div>
    <div class="wk">${week().map(d => { const k = key(d); return `<span class="${read(k) ? "on" : ""}${k === t ? " cur" : ""}"><i></i>${letter(d)}</span>`; }).join("")}</div></a>`;
  }
  let at = null; // month shown in the calendar: {y, m}
  const pick = () => at || { y: new Date().getFullYear(), m: new Date().getMonth() };
  const face = x => { const b = api.book(x.id); return api.cover(b || { title: x.title, author: "" }); };
  const cells = (y, m) => { const n = new Date(y, m + 1, 0).getDate(), pad = (new Date(y, m, 1).getDay() - first + 7) % 7; return [...Array(pad).fill(null), ...Array.from({ length: n }, (_, i) => y + "-" + two(m + 1) + "-" + two(i + 1))]; };
  function view() {
    const t = key(new Date()), g = api.goal(), { y, m } = pick(), all = [...api.days().keys()].filter(read).sort(), ofYear = all.filter(k => k.startsWith(y + "-"));
    const wk = week(), max = Math.max(g * 60, 600, ...wk.map(d => secs(key(d)))), nar = names("narrow"), total = wk.reduce((s, d) => s + secs(key(d)), 0);
    const month = cells(y, m).filter(k => k && read(k)), lvl = k => { const s = secs(k), top = (g || 20) * 60; return s < COUNTS ? 0 : s >= top ? 3 : s >= top / 2 ? 2 : 1; };
    const thisYear = new Date().getFullYear(), minY = all.length ? Number(all[0].slice(0, 4)) : thisYear;
    const stat = (n, w) => `<div><b>${n}</b><small>${w}</small></div>`;
    return `<div class="page thin act" data-k="activity"><div class="head"><h1>Activity</h1></div>
    <section class="today">${ring(132, `<p><b>${Math.floor(secs(t) / 60)}</b><small>min today</small></p>`)}<div><h2>${g ? (secs(t) >= g * 60 ? "Goal reached" : plural(Math.max(1, Math.ceil(g - secs(t) / 60)), "minute") + " to go") : "No daily goal yet"}</h2><p class="dim">${g ? "Your goal is " + time(g * 60) + " a day." : "Pick how long you’d like to read each day."}</p><button data-a="goal">${g ? "Change goal" : "Set a goal"}</button></div></section>
    <section class="stats">${stat(streak(), "day streak")}${stat(longest(), "longest streak")}${stat(ofYear.length, "days read in " + y)}${stat(time(ofYear.reduce((s, k) => s + secs(k), 0)).replace("Under a minute", "0 min"), "read in " + y)}</section>
    <section><div class="cap"><h2>Last 7 days</h2><small>${time(total)}</small></div><div class="bars">${g ? `<u style="bottom:${(g * 60 / max * 100).toFixed(1)}%"><small>Goal</small></u>` : ""}${wk.map(d => { const k = key(d), s = secs(k); return `<button data-a="day" data-d="${k}" aria-label="${esc(long(d))}, ${time(s)}" title="${time(s)}"><i style="height:${(s / max * 100).toFixed(1)}%"></i></button>`; }).join("")}</div><div class="days" aria-hidden="true">${wk.map(d => `<span${key(d) === t ? ' class="cur"' : ""}>${letter(d)}</span>`).join("")}</div></section>
    <section id="cal"><div class="cap"><h2>${esc(new Date(y, m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" }))}</h2><div class="row">${api.ib("back", "month", "Previous month", 'data-n="-1"')}${api.ib("next", "month", "Next month", `data-n="1"${y === thisYear && m === new Date().getMonth() ? " disabled" : ""}`)}</div></div>
    <p class="dim">${month.length ? plural(month.length, "day") + ", " + time(month.reduce((s, k) => s + secs(k), 0)) : "No reading days this month."}</p>
    <div class="days" aria-hidden="true">${nar.map(n => `<span>${n}</span>`).join("")}</div>
    <div class="cal" data-k="cal${y}-${m}">${cells(y, m).map(k => { if (!k) return "<span></span>"; const b = books(k), n = Number(k.slice(8)); return read(k) ? `<button data-a="day" data-d="${k}" aria-label="${esc(long(date(k)))}: ${esc(b.map(x => x.title).join(", "))}, ${time(secs(k))}">${face(b[0])}${b.length > 1 ? `<em class="also">+${b.length - 1}</em>` : ""}<span${k === t ? ' class="cur"' : ""}>${n}</span></button>` : `<span class="off${k > t ? " later" : ""}"><i></i><span${k === t ? ' class="cur"' : ""}>${n}</span></span>`; }).join("")}</div></section>
    <section><div class="cap"><h2>${y}</h2><div class="row">${api.ib("back", "year", "Previous year", `data-n="-1"${y <= minY ? " disabled" : ""}`)}${api.ib("next", "year", "Next year", `data-n="1"${y >= thisYear ? " disabled" : ""}`)}</div></div>
    <div class="year">${Array.from({ length: 12 }, (_, i) => { const c = cells(y, i), n = c.filter(k => k && read(k)).length, name = new Date(y, i, 1).toLocaleDateString(undefined, { month: "long" }); return `<button data-a="tomonth" data-m="${i}" aria-label="${esc(name)}, ${plural(n, "day")} read"${i === m ? ' aria-current="true"' : ""}${y === thisYear && i > new Date().getMonth() ? " disabled" : ""}><b>${esc(name.slice(0, 3))}</b><span>${c.map(k => k ? `<i class="l${lvl(k)}"></i>` : "<i></i>").join("")}</span></button>`; }).join("")}</div>
    <p class="key"><i class="l1"></i>A little<i class="l2"></i>Halfway${g ? " to goal" : " to 20 min"}<i class="l3"></i>${g ? "Goal reached" : "20 min or more"}</p></section>
    <p class="small">Time counts while a book is open and you’re using it. It pauses when you leave, or after five minutes without touching the page, unless it’s being read to you. One minute of reading makes it a reading day.</p></div>`;
  }
  function daySheet(k) {
    const l = books(k);
    api.dialog(`<div class="sheethead"><h2 id="dlg-h">${esc(long(date(k)))}</h2>${api.ib("close", "close", "Close")}</div>${l.length ? `<p class="dim">${time(secs(k))} of reading</p><div class="log">${l.map(x => { const b = api.book(x.id), inner = `${face(x)}<div><b>${esc(b?.title || x.title)}</b><small>${time(x.secs)}${b ? "" : ", no longer in your library"}</small></div>`; return b ? `<a href="${esc(api.door(b))}">${inner}</a>` : `<div>${inner}</div>`; }).join("")}</div>` : `<p class="dim">No reading on this day.</p>`}`);
  }
  function goalSheet() {
    const g = api.goal();
    api.dialog(`<div class="sheethead"><h2 id="dlg-h">Daily reading goal</h2>${api.ib("close", "close", "Close")}</div><div class="row">${[5, 10, 15, 20, 30, 45, 60].map(n => `<button data-a="setgoal" data-n="${n}" aria-pressed="${g === n}"${g === n ? ' class="solid"' : ""}>${n} min</button>`).join("")}</div>
    <form class="ask" id="g-form"><input id="g-n" type="number" inputmode="numeric" min="1" max="1440" placeholder="Or type minutes" aria-label="Minutes a day" value="${[0, 5, 10, 15, 20, 30, 45, 60].includes(g) ? "" : g}"><button class="solid">Set</button></form>${g ? `<button class="plain" data-a="setgoal" data-n="0">Remove goal</button>` : ""}`);
    document.getElementById("g-form").onsubmit = e => { e.preventDefault(); const n = Math.round(Number(document.getElementById("g-n").value)); if (n >= 1 && n <= 1440) acts.setgoal({ n }); };
  }
  const move = (y, m) => { const d = new Date(y, m, 1), n = new Date(); at = d > n ? null : { y: d.getFullYear(), m: d.getMonth() }; api.render(); };
  const acts = {
    day: d => daySheet(d.d), goal: goalSheet, setgoal: d => { api.setGoal(Number(d.n)); api.shut(); api.render(); },
    month: d => { const p = pick(); move(p.y, p.m + Number(d.n)); }, year: d => { const p = pick(); move(p.y + Number(d.n), p.m); },
    tomonth: d => { move(pick().y, Number(d.m)); requestAnimationFrame(() => document.getElementById("cal")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" })); }
  };
  return { view, strip, acts, todayLine: today, secsToday: () => secs(key(new Date())), time };
};
