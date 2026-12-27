// The web app edition: stands in for the parts Claude provides, keeping everything in this browser (IndexedDB).
window.LOCAL = true;
(() => {
  const open = () => new Promise((ok, no) => { const o = indexedDB.open("marked-pages-data", 1); o.onupgradeneeded = () => o.result.createObjectStore("docs"); o.onsuccess = () => ok(o.result); o.onerror = () => no(o.error); });
  let conn = null;
  async function store(mode, run) {
    for (let again = 0; ; again++) try {
      const c = await (conn ||= open());
      return await new Promise((ok, no) => { const t = c.transaction("docs", mode), q = run(t.objectStore("docs")); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); });
    } catch (e) { conn = null; if (again || e?.name === "QuotaExceededError") throw { code: e?.name === "QuotaExceededError" ? "quota_exceeded" : "internal" }; } // iPhones sometimes drop the connection: open it once more
  }
  const all = new Map(), subs = [], copy = x => JSON.parse(JSON.stringify(x)), plain = x => x && typeof x === "object" && !Array.isArray(x);
  const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = plain(a?.[k]) && plain(b[k]) ? merge(a[k], b[k]) : b[k]; return o; };
  const snap = c => ({ docs: [...all].filter(([k]) => k.startsWith(c + "/")).map(([k, v]) => ({ id: k.slice(c.length + 1), data: () => copy(v) })), metadata: { fromCache: false } });
  const tell = c => { for (const s of subs) if (s.c === c) s.f(snap(c)); };
  const loaded = (async () => { const [keys, vals] = [await store("readonly", s => s.getAllKeys()), await store("readonly", s => s.getAll())]; keys.forEach((k, i) => all.set(k, vals[i])); })();
  const put = async (c, k, v) => { all.set(k, v); await store("readwrite", s => s.put(v, k)); tell(c); };
  const db = { collection: c => ({
    doc: id => { const k = c + "/" + id; return {
      set: async d => put(c, k, copy(d)),
      update: async p => { if (!all.has(k)) throw { code: "invalid_argument" }; await put(c, k, merge(all.get(k), copy(p))); },
      delete: async () => { all.delete(k); await store("readwrite", s => s.delete(k)); tell(c); } }; },
    onSnapshot: (f, bad) => { subs.push({ c, f }); loaded.then(() => f(snap(c)), e => bad?.(e)); }
  }) };
  const downloads = { save: async ({ filename, data }) => {
    const file = new File([data], filename, { type: /json$/.test(filename) ? "application/json" : "text/plain" });
    if (matchMedia("(pointer:coarse)").matches && navigator.canShare?.({ files: [file] })) { try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === "AbortError") throw { code: "declined" }; } }
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } };
  const kit = { db, downloads, user: { id: async () => "me" } };
  window.claude = { use: async n => kit[n] || null };
  navigator.storage?.persist?.().catch(() => { });
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { }));
})();
