// The app's colour and its light or dark theme. Loaded first, so the page never flashes the wrong one.
// One colour is chosen; style.css works out every other shade from its hue (--h) and strength (--k).
window.Look = (() => {
  const root = document.documentElement, TONES = [["gold", "Gold", "#d9a441"], ["coral", "Coral", "#ee6c4d"], ["rose", "Rose", "#d9487d"], ["violet", "Violet", "#7c5cd6"], ["blue", "Blue", "#2f74d0"], ["teal", "Teal", "#138a8a"], ["green", "Green", "#3d8b4f"], ["graphite", "Graphite", "#1d1d1f"]];
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } }, write = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { } };
  const valid = t => typeof t === "string" && (TONES.some(x => x[0] === t) || /^#[0-9a-f]{6}$/i.test(t));
  const hex = t => TONES.find(x => x[0] === t)?.[2] || t;
  function hsl(c) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
    const h = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: Math.round(h * 60), s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l };
  }
  function light(h, s, l) { // how bright a colour looks, 0 to 1
    const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12, v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    return .2126 * f(0) + .7152 * f(8) + .0722 * f(4);
  }
  let tone = read("mp-tone"), theme = read("mp-theme");
  if (!valid(tone)) tone = "gold";
  function apply() {
    const { h, s, l } = hsl(hex(tone)), grey = s < .08, L = Math.min(.72, Math.max(.35, l)), st = root.style;
    let m = 42; const k = grey ? 0 : Math.min(1, Math.max(.4, s * 1.3)); while (m > 18 && light(h, k * .75, m / 100) > .2) m--; // dark enough to stand out on a light page
    st.setProperty("--m", m + "%"); st.setProperty("--h", h); st.setProperty("--k", k.toFixed(2));
    if (grey) { st.removeProperty("--tone"); st.removeProperty("--ontone"); }
    else { st.setProperty("--tone", `hsl(${h} ${Math.round(s * 100)}% ${Math.round(L * 100)}%)`); st.setProperty("--ontone", light(h, s, L) > .18 ? "#000" : "#fff"); }
    theme === "light" || theme === "dark" ? root.dataset.look = theme : delete root.dataset.look;
    bar();
  }
  // The strip behind the phone's clock takes the colour at the top of the page.
  function bar() {
    if (!document.body) return;
    const m = document.querySelectorAll("meta[name=theme-color]"); if (!m.length) return;
    const x = document.createElement("i"); x.style.color = document.body.classList.contains("reading") ? "var(--bg)" : "var(--top)"; document.body.append(x);
    const c = getComputedStyle(x).color; x.remove(); for (const e of m) if (e.content !== c) e.content = c;
  }
  matchMedia("(prefers-color-scheme:dark)").addEventListener?.("change", () => setTimeout(bar));
  addEventListener("DOMContentLoaded", bar);
  apply();
  return { TONES, hsl, bar, valid, hex: () => hex(tone), get tone() { return tone; }, get theme() { return theme || "auto"; },
    setTone(t) { if (valid(t) && t !== tone) { tone = t; write("mp-tone", t); apply(); } }, setTheme(t) { theme = t === "auto" ? null : t; write("mp-theme", theme); apply(); } };
})();
