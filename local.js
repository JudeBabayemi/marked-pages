// The web app edition: stands in for the parts Claude provides. The library lives in this browser (IndexedDB), and,
// when signed in, every change is also queued and synced with the account (see account.js for the sign-in screens).
window.LOCAL = true;
const Store = (() => {
  const open = () => new Promise((ok, no) => {
    const o = indexedDB.open("marked-pages-data", 2);
    o.onupgradeneeded = () => { for (const s of ["docs", "out", "meta"]) if (!o.result.objectStoreNames.contains(s)) o.result.createObjectStore(s); };
    o.onsuccess = () => { o.result.onversionchange = () => o.result.close(); ok(o.result); }; o.onerror = () => no(o.error);
  });
  let conn = null;
  async function tx(names, mode, run) {
    for (let again = 0; ; again++) try {
      const c = await (conn ||= open());
      return await new Promise((ok, no) => { const t = c.transaction(names, mode), q = run(n => t.objectStore(n)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); });
    } catch (e) { conn = null; if (again || e?.name === "QuotaExceededError") throw { code: e?.name === "QuotaExceededError" ? "quota_exceeded" : "internal" }; } // iPhones sometimes drop the connection: open it once more
  }
  const plain = x => x && typeof x === "object" && !Array.isArray(x);
  // Text the database can't hold (null characters, half of an emoji) is dropped here, once, for everything saved.
  const clean = x => typeof x === "string" ? x.replace(/\0/g, "").replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, m => m.length === 2 ? m : "\ufffd") : Array.isArray(x) ? x.map(clean) : plain(x) ? Object.fromEntries(Object.entries(x).filter(e => e[1] !== undefined).map(([k, v]) => [clean(k), clean(v)])) : x === undefined ? null : x;
  const merge = (a, b) => { if (!plain(a) || !plain(b)) return b; const o = { ...a }; for (const k in b) o[k] = k in o ? merge(o[k], b[k]) : b[k]; return o; };
  const docs = new Map(), out = new Map(), meta = {}, subs = [];
  const ROOT = "data/users/me/lists/";
  const list = async (name, into) => { const keys = await tx([name], "readonly", s => s(name).getAllKeys()), vals = await tx([name], "readonly", s => s(name).getAll()); keys.forEach((k, i) => into instanceof Map ? into.set(k.replace(ROOT, ""), vals[i]) : into[k] = vals[i]); };
  const loaded = (async () => { await list("docs", docs); await list("out", out); await list("meta", meta); })();
  const snap = c => ({ docs: [...docs].filter(([k]) => k.startsWith(c + "/")).map(([k, v]) => ({ id: k.slice(c.length + 1), data: () => JSON.parse(JSON.stringify(v)) })), metadata: { fromCache: false } });
  const tell = c => { for (const s of subs) if (!c || s.c === c) s.f(snap(s.c)); };
  let onwrite = () => { }, stamp = 0;
  // A change made here: saved at once, and queued for the account in the same step.
  async function write(path, op, data) {
    await loaded;
    // A late save under the id a book had before it was joined with its copy in the account.
    for (const [a, b] of Object.entries(meta.alias || {})) if (path.includes(a) || JSON.stringify(data ?? null).includes(a)) { path = path.split(a).join(b); data = JSON.parse(JSON.stringify(data ?? null).split(a).join(b)); }
    if (op === "patch" && !docs.has(path)) throw { code: "invalid_argument" };
    data = op === "del" ? null : clean(data);
    const full = op === "del" ? null : op === "set" ? data : merge(docs.get(path), data);
    op === "del" ? docs.delete(path) : docs.set(path, full);
    let q = null;
    if (meta.owner) {
      const was = out.get(path);
      q = op === "del" ? { op } : was && was.op !== "del" ? { op: op === "set" ? "set" : was.op, data: merge(was.data, data) } : { op, data };
      q.n = ++stamp; out.set(path, q);
    }
    await tx(["docs", "out"], "readwrite", s => { op === "del" ? s("docs").delete(ROOT + path) : s("docs").put(full, ROOT + path); if (q) s("out").put(q, path); });
    tell(path.split("/")[0]); if (q) onwrite();
  }
  const pdfs = (mode, run) => new Promise((ok, no) => {
    const o = indexedDB.open("marked-pages", 1); o.onupgradeneeded = () => o.result.createObjectStore("pdf"); o.onerror = () => no(o.error);
    o.onsuccess = () => { const t = o.result.transaction("pdf", mode), q = run(t.objectStore("pdf")); t.oncomplete = () => { o.result.close(); ok(q.result); }; t.onerror = t.onabort = () => { o.result.close(); no(t.error); }; };
  });
  return {
    docs, out, meta, loaded, merge, tell, write, pdfs, set onwrite(f) { onwrite = f; },
    // Changes that came from the account: saved without queueing them back.
    async take(puts, dels, extra = {}) {
      for (const [k, v] of puts) docs.set(k, v); for (const k of dels) docs.delete(k); Object.assign(meta, extra);
      await tx(["docs", "meta"], "readwrite", s => { for (const [k, v] of puts) s("docs").put(v, ROOT + k); for (const k of dels) s("docs").delete(ROOT + k); for (const k in extra) s("meta").put(extra[k], k); });
      if (puts.length || dels.length) tell();
    },
    async queue(rows) { for (const [k, v] of rows) out.set(k, { ...v, n: ++stamp }); await tx(["out"], "readwrite", s => { for (const [k] of rows) s("out").put(out.get(k), k); }); },
    async sent(rows) { const done = rows.filter(([k, v]) => out.get(k)?.n === v.n); for (const [k] of done) out.delete(k); await tx(["out"], "readwrite", s => { for (const [k] of done) s("out").delete(k); }); },
    async wipe() { docs.clear(); out.clear(); for (const k in meta) delete meta[k]; await tx(["docs", "out", "meta"], "readwrite", s => { s("docs").clear(); s("out").clear(); s("meta").clear(); }); await pdfs("readwrite", s => s.clear()).catch(() => { }); },
    db: { collection: c => { c = c.replace(ROOT, ""); return {
      doc: id => ({ set: d => write(c + "/" + id, "set", d), update: p => write(c + "/" + id, "patch", p), delete: () => write(c + "/" + id, "del") }),
      onSnapshot: (f, bad) => { subs.push({ c, f }); loaded.then(() => f(snap(c)), e => bad?.(e)); }
    }; } }
  };
})();
(() => {
  const downloads = { save: async ({ filename, data }) => {
    const file = new File([data], filename, { type: /json$/.test(filename) ? "application/json" : /pdf$/.test(filename) ? "application/pdf" : "text/plain" });
    if (matchMedia("(pointer:coarse)").matches && navigator.canShare?.({ files: [file] })) { try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === "AbortError") throw { code: "declined" }; } }
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } };
  window.claude = { use: async n => ({ db: Store.db, downloads, user: { id: async () => "me" }, assets: window.Account?.ready ? window.Account.assets : null })[n] || null };
  navigator.storage?.persist?.().catch(() => { });
  if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { }));
})();
