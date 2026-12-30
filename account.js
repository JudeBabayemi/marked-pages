// Accounts and syncing, through a Supabase project (config.js; its tables come from setup.sql).
// The device's copy is always the one the app reads. sync() sends queued changes, then fetches what changed elsewhere.
window.Account = (() => {
  const { url, key } = window.SYNC || {}, ready = !!(url && key), S = Store, KEY = "mp-session", SITE = location.origin + location.pathname;
  let back = null, failed = false, me = null, state = "", last = 0, ui = null, uploads = 0, big = new Set(), hello = "";
  try { me = JSON.parse(localStorage.getItem(KEY)); } catch { }
  const keep = s => { me = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { } };
  const claims = t => { try { return JSON.parse(decodeURIComponent(escape(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))))); } catch { return {}; } };
  const session = r => { const c = claims(r.access_token); return { access: r.access_token, refresh: r.refresh_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000, uid: c.sub, email: c.email || "" }; };

  /* ---------- Requests ---------- */
  async function raw(path, { method = "POST", body, token, headers = {} } = {}) {
    let r;
    try { r = await fetch(url.replace(/\/+$/, "") + path, { method, headers: { apikey: key, ...(token ? { Authorization: "Bearer " + token } : {}), ...(body && !(body instanceof Blob) ? { "Content-Type": "application/json" } : {}), ...headers }, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined }); }
    catch { throw { code: "offline" }; }
    return r;
  }
  async function auth(path, body, opt) {
    const r = await raw("/auth/v1" + path, { body, ...opt }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw { code: j.error_code || j.code || j.error || "failed", status: r.status, message: j.msg || j.message || j.error_description || "" };
    return j;
  }
  let renewing = null;
  const renew = () => renewing ||= (async () => {
    try { const m = me; const s = session(await auth("/token?grant_type=refresh_token", { refresh_token: m.refresh })); if (me === m) keep(s); }
    catch (e) { if (e.status === 400 || e.status === 401 || e.status === 403) { keep({ ...me, access: null, refresh: null, out: true }); throw { code: "expired" }; } throw e; }
    finally { renewing = null; }
  })();
  async function call(path, opt = {}) {
    if (!me || me.out) throw { code: "expired" };
    if (me.exp < Date.now() + 60e3) await renew();
    let r = await raw(path, { ...opt, token: me.access });
    if (r.status === 401) { await renew(); r = await raw(path, { ...opt, token: me.access }); }
    return r;
  }
  const json = async r => { if (!r.ok) throw { code: "server", status: r.status, message: (await r.text().catch(() => "")).slice(0, 300) }; const t = await r.text(); return t ? JSON.parse(t) : null; };

  /* ---------- Syncing ---------- */
  async function push() {
    while (S.out.size) {
      const rows = []; let size = 0;
      for (const [k, v] of S.out) { const n = JSON.stringify(v).length; if (rows.length && (size + n > 1e6 || rows.length >= 200)) break; rows.push([k, v]); size += n; }
      const send = rs => call("/rest/v1/rpc/push_docs", { body: { changes: rs.map(([path, v]) => ({ path, op: v.op, data: v.data || {} })) } }).then(json);
      try { await send(rows); await S.sent(rows); }
      catch (e) {
        if (e.code !== "server" || e.status >= 500 || e.status === 401 || e.status === 403 || e.status === 404 || rows.length === 1) throw e;
        let bad = null; for (const r of rows) try { await send([r]); await S.sent([r]); } catch (x) { bad = x; } // one bad record shouldn't hold back the rest
        if (bad) throw bad;
      }
    }
  }
  async function changes(from) {
    const out = [];
    for (let seq = from; ;) {
      const got = await json(await call(`/rest/v1/docs?select=path,data,deleted,seq&seq=gt.${seq}&order=seq.asc&limit=500`, { method: "GET" }));
      out.push(...got); if (got.length < 500) return out;
      seq = got.at(-1).seq;
    }
  }
  async function pull() {
    const rows = await changes(S.meta.cursor || 0);
    if (!rows.length) return;
    const puts = [], dels = [];
    for (const r of rows) {
      const q = S.out.get(r.path); // changed here since: that change goes on top, and is sent next time
      if (q?.op === "del") continue;
      if (r.deleted) { if (q?.op !== "set") { dels.push(r.path); if (r.path.startsWith("books/")) S.pdfs("readwrite", s => s.delete(r.path.slice(6))).catch(() => { }); } }
      else puts.push([r.path, q ? S.merge(r.data, q.data) : r.data]);
    }
    await S.take(puts, dels, { cursor: rows.at(-1).seq });
  }
  // The first sign-in on this device: joins what is already here with what the account holds.
  async function link() {
    if (S.meta.owner) return;
    const rows = await changes(0), far = new Map(rows.filter(r => !r.deleted).map(r => [r.path, r.data])), near = new Map(S.docs), same = [];
    for (const [k, d] of near) if (k.startsWith("books/") && !far.has(k)) {
      const twin = [...far].find(([p, x]) => p.startsWith("books/") && ((d.fp && x.fp === d.fp) || (!d.fp && !x.fp && x.title === d.title)));
      if (twin) same.push([k.slice(6), twin[0].slice(6)]); // the same book added separately on two devices becomes one
    }
    let text = JSON.stringify([...near]); for (const [a, b] of same) text = text.split(a).join(b);
    const mine = new Map(JSON.parse(text)), puts = new Map(far), send = [];
    for (const [k, d] of mine) {
      const x = far.get(k);
      if (!x) { puts.set(k, d); send.push([k, { op: "set", data: d }]); continue; }
      const m = S.merge(d, x), f = k.startsWith("marks/") ? "note" : k.startsWith("cnotes/") ? "text" : null;
      if (f && d[f]?.trim() && x[f]?.trim() && !x[f].includes(d[f].trim())) m[f] = x[f] + "\n\n" + d[f];
      if (k.startsWith("books/") && (d.readAt || 0) > (x.readAt || 0)) { m.readAt = d.readAt; m.last = d.last; }
      puts.set(k, m); send.push([k, { op: "set", data: m }]);
    }
    for (const [a, b] of same) try { const f = await S.pdfs("readonly", s => s.get(a)); if (f) { await S.pdfs("readwrite", s => s.put(f, b)); await S.pdfs("readwrite", s => s.delete(a)); } } catch { }
    await S.queue(send); // queued before the device is marked as joined, so nothing is lost if this stops halfway
    await S.take([...puts], [...near.keys()].filter(k => !puts.has(k)), { cursor: rows.at(-1)?.seq || 0, owner: me.uid, email: me.email, alias: Object.fromEntries(same) });
  }
  // PDFs that are only on this device go up to the account.
  async function sendPdfs() {
    for (const [k, b] of S.docs) {
      if (!k.startsWith("books/") || b.pdf || uploads || big.has(k)) continue;
      const f = await S.pdfs("readonly", s => s.get(k.slice(6))).catch(() => null);
      if (!f?.blob) continue;
      try { const { id } = await assets.upload(f.blob); if (S.docs.has(k)) await S.write(k, "patch", { pdf: id, local: false }); }
      catch (e) { if (e.code === "too_large" || e.code === "quota_or_state") big.add(k); else throw e; }
    }
  }
  let running = null, again = false, timer = 0;
  function sync() {
    if (!ready || !me || me.out) return Promise.resolve();
    if (running) { again = true; return running; }
    return running = (async () => {
      set("busy");
      try { await S.loaded; await link(); do { again = false; await push(); await pull(); await empty(); await sendPdfs(); } while (again || S.out.size); last = Date.now(); set("ok"); }
      catch (e) { set(e.code === "offline" ? "offline" : e.code === "expired" ? "expired" : "trouble"); if (!["offline", "expired"].includes(e.code)) console.error("Sync:", e.status || "", e.message || e); }
      finally { running = null; }
    })();
  }
  const soon = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };
  function set(s) { state = s; const el = document.getElementById("acc-state"); if (el) el.textContent = words(); }
  const words = () => state === "busy" ? "Saving to your account…" : state === "offline" ? "You’re offline. Changes are kept here and will be saved when you’re back." : state === "trouble" ? "Your library couldn’t be saved to your account just now. It’s safe on this device, and the app will keep trying." : big.size ? "Everything is saved, except " + (big.size === 1 ? "one PDF that is" : big.size + " PDFs that are") + " too large. " + (big.size === 1 ? "It stays" : "They stay") + " on this device." : last ? "Your books, notes and streak are saved to your account." : "";

  /* ---------- PDFs ---------- */
  const spot = id => "/storage/v1/object/pdfs/" + me.uid + "/" + id;
  // PDFs waiting to be deleted from the account: kept until the server confirms, so deleting offline works too.
  const bin = l => { if (l) try { localStorage.setItem("mp-bin", JSON.stringify([...new Set(l)])); } catch { } try { return JSON.parse(localStorage.getItem("mp-bin")) || []; } catch { return []; } };
  async function empty() {
    for (const id of bin()) {
      const r = await call(spot(id), { method: "DELETE" });
      if (!r.ok && r.status !== 404 && r.status !== 400) throw { code: "server", status: r.status, message: "PDF delete" };
      bin(bin().filter(x => x !== id));
    }
  }
  const assets = {
    async upload(file) {
      if (!me || me.out) throw { code: "signed_out" };
      if (file.size > 50 * 1024 * 1024) throw { code: "too_large" };
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10); uploads++;
      try {
        const r = await call(spot(id), { body: file.type === "application/pdf" ? file : new Blob([file], { type: "application/pdf" }), headers: { "Content-Type": "application/pdf", "x-upsert": "false" } });
        if (!r.ok) throw { code: r.status === 413 || /exceeded|too large/i.test(await r.text().catch(() => "")) ? "too_large" : "server", status: r.status, message: "PDF upload" };
        return { id };
      } finally { setTimeout(() => uploads--, 0); }
    },
    async delete(id) { if (!S.meta.owner || !/^[\w-]+$/.test(id)) return; bin([...bin(), id]); await empty().catch(() => { }); }
  };
  async function pdf(id) {
    const r = await call(spot(id).replace("/object/", "/object/authenticated/"), { method: "GET" });
    if (r.status === 400 || r.status === 404) return { status: 404, ok: false };
    return r;
  }

  /* ---------- Screens ---------- */
  const WHY = {
    offline: "You seem to be offline. Try again when you’re connected.", invalid_credentials: "That email and password don’t match an account.", email_not_confirmed: "Open the link in the email we sent you first, then sign in here.",
    user_already_exists: "That email already has an account. Sign in instead.", email_exists: "That email already has an account. Sign in instead.", weak_password: "Choose a longer password, with at least 8 characters.", signup_disabled: "New accounts are turned off for this app.",
    over_email_send_rate_limit: "Too many emails were sent. Wait an hour and try again.", over_request_rate_limit: "Too many tries. Wait a few minutes.", email_address_invalid: "That email address isn’t accepted.", validation_failed: "Check the email address and try again.", same_password: "That’s already your password."
  };
  const why = e => WHY[e.code] || "That didn’t work. Try again in a moment.";
  const el = id => document.getElementById(id), head = t => `<div class="sheethead"><h2 id="dlg-h">${t}</h2>${ui.ib("close", "close", "Close")}</div>`;
  const form = (html, run) => { ui.dialog(html); const f = el("acc-f"); f.onsubmit = async e => { e.preventDefault(); const b = f.querySelector(".solid"); b.disabled = true; el("acc-e").textContent = ""; try { await run(); } catch (x) { if (el("acc-e")) el("acc-e").textContent = x.say || why(x); } b.disabled = false; }; };
  const mail = v => `<label class="fld">Email<input id="acc-m" type="email" autocomplete="email" autocapitalize="off" required value="${ui.esc(v || "")}"></label>`, err = `<p id="acc-e" class="red" role="alert"></p>`;
  // Google and Apple: each button shows only once that provider is switched on in Supabase.
  const G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.6h12.4a10.60 10.60 0 0 1-4.60 7v5.8h7.5c4.3-4 6.8-9.90 6.8-16.9z"/><path fill="#34A853" d="M24 47c6.20 0 11.4-2.10 15.3-5.6l-7.5-5.8c-2.10 1.4-4.70 2.2-7.80 2.2-6 0-11-4-12.8-9.5H3.5v6A23 23 0 0 0 24 47z"/><path fill="#FBBC05" d="M11.20 28.3a13.80 13.80 0 0 1 0-8.7v-6H3.5a23 23 0 0 0 0 20.7z"/><path fill="#EA4335" d="M24 10.2c3.40 0 6.40 1.20 8.80 3.4l6.6-6.6A23 23 0 0 0 3.50 13.7l7.70 6c1.8-5.50 6.8-9.50 12.8-9.5z"/></svg>`;
  let on = {}; try { on = JSON.parse(localStorage.getItem("mp-ways")) || {}; } catch { }
  async function ways() {
    const draw = () => { const w = el("acc-ways"), l = [["google", "Google", G], ["apple", "Apple", ""]].filter(p => on[p[0]]); if (!w) return; w.hidden = !l.length; w.innerHTML = l.map(([id, n, i]) => `<button type="button" data-way="${id}">${i}Continue with ${n}</button>`).join("") + `<p class="small">or use your email</p>`; w.onclick = e => { const b = e.target.closest("[data-way]"); if (b) location.href = url.replace(/\/+$/, "") + "/auth/v1/authorize?provider=" + b.dataset.way + "&redirect_to=" + encodeURIComponent(SITE); }; };
    draw();
    try { const r = await raw("/auth/v1/settings", { method: "GET" }); if (!r.ok) return; const x = (await r.json()).external || {}; on = { google: !!x.google, apple: !!x.apple }; localStorage.setItem("mp-ways", JSON.stringify(on)); draw(); } catch { }
  }
  async function enter(s) {
    await S.loaded;
    if (S.meta.owner && S.meta.owner !== s.uid) throw { say: "This device holds the library of " + (S.meta.email || "another account") + ". Sign in with that account, then sign out, to switch." };
    keep(s); big.clear(); ui.dialog(`${head("Signed in")}<p>Getting your library…</p>`); await sync(); ui.shut(); ui.redraw(); ui.toast(state === "ok" ? "Signed in. Your library is up to date." : words());
  }
  function signIn(v) {
    form(`${head("Sign in")}<p class="dim">${me?.out ? "Your sign-in has ended. Sign in again to keep saving." : "Keep your books, notes and streak on every device."}</p><div id="acc-ways" class="in-f" hidden></div><form id="acc-f" class="in-f">${mail(v || me?.email)}<label class="fld">Password<input id="acc-p" type="password" autocomplete="current-password" required></label>${err}<button class="solid">Sign in</button></form><div class="row"><button id="acc-new">Create an account</button><button class="plain" id="acc-lost">Forgot password?</button></div><p class="small legal"><a href="privacy.html" target="_blank" rel="noopener">Privacy</a><a href="terms.html" target="_blank" rel="noopener">Terms</a></p>`,
      async () => enter(session(await auth("/token?grant_type=password", { email: el("acc-m").value.trim(), password: el("acc-p").value }))));
    ways(); el("acc-new").onclick = () => signUp(el("acc-m").value); el("acc-lost").onclick = () => lost(el("acc-m").value);
  }
  function signUp(v) {
    form(`${head("Create an account")}<p class="dim">${ui.books() ? "What’s already on this device will be added to it." : "Then sign in with it on each of your devices."}</p><div id="acc-ways" class="in-f" hidden></div><form id="acc-f" class="in-f">${mail(v)}<label class="fld">Password<input id="acc-p" type="password" autocomplete="new-password" minlength="8" required><small>At least 8 characters</small></label>${err}<button class="solid">Create account</button></form><button class="plain" id="acc-in">I already have an account</button><p class="small legal"><a href="privacy.html" target="_blank" rel="noopener">Privacy</a><a href="terms.html" target="_blank" rel="noopener">Terms</a></p>`, async () => {
      const m = el("acc-m").value.trim(), r = await auth("/signup?redirect_to=" + encodeURIComponent(SITE), { email: m, password: el("acc-p").value });
      if (r.access_token) return enter(session(r));
      if (r.identities && !r.identities.length) throw { code: "user_already_exists" };
      ui.dialog(`${head("Check your email")}<p>We sent a link to <b>${ui.esc(m)}</b>. Open it, then come back here and sign in.</p><button class="solid" id="acc-in">I’ve opened the link</button>`); el("acc-in").onclick = () => signIn(m);
    });
    ways(); el("acc-in").onclick = () => signIn(el("acc-m").value);
  }
  function lost(v) {
    form(`${head("Reset your password")}<form id="acc-f" class="in-f">${mail(v)}${err}<button class="solid">Email me a link</button></form>`, async () => { const m = el("acc-m").value.trim(); await auth("/recover?redirect_to=" + encodeURIComponent(SITE), { email: m }); ui.dialog(`${head("Check your email")}<p>If <b>${ui.esc(m)}</b> has an account, a link is on its way. It lets you choose a new password.</p>`); });
  }
  function fresh() {
    form(`${head("Choose a new password")}<form id="acc-f" class="in-f"><label class="fld">New password<input id="acc-p" type="password" autocomplete="new-password" minlength="8" required><small>At least 8 characters</small></label>${err}<button class="solid">Save password</button></form>`, async () => { await auth("/user", { password: el("acc-p").value }, { method: "PUT", token: me.access }); ui.shut(); ui.toast("Password changed. Use it on your other devices too."); sync(); });
  }
  function home() {
    ui.dialog(`${head("Account")}<p><b>${ui.esc(me.email)}</b></p><p class="dim" id="acc-state">${words()}</p><div class="row"><button class="solid" id="acc-go">Sync now</button><button id="acc-out">Sign out</button></div>`);
    el("acc-go").onclick = sync;
    el("acc-out").onclick = () => {
      ui.dialog(`${head("Sign out?")}<p>Your library will be removed from this device. It stays in your account, and comes back when you sign in.</p>${big.size ? `<p class="red">${big.size === 1 ? "One PDF is" : big.size + " PDFs are"} only on this device and will be lost from the app. Keep your own copy.</p>` : ""}<p id="acc-e" class="red" role="alert"></p><div class="end"><button data-a="close">Stay signed in</button><button class="solid" id="acc-y">Sign out</button></div>`);
      el("acc-y").onclick = async () => {
        el("acc-y").disabled = true; await sync();
        if (state !== "ok" || S.out.size) { if (el("acc-e")) { el("acc-e").textContent = "Some changes aren’t saved to your account yet, so you’re still signed in. Try again when you’re connected."; el("acc-y").disabled = false; } return; }
        await raw("/auth/v1/logout?scope=local", { token: me.access }).catch(() => { });
        keep(null); await S.wipe(); location.hash = "library"; location.reload();
      };
    };
  }
  function open(tools) { ui = tools; if (hello === "recovery") { hello = ""; return fresh(); } if (back) { const s = back; back = null; return enter(s).catch(e => ui.dialog(`${head("Not signed in")}<p>${ui.esc(e.say || why(e))}</p>`)); } if (failed) { failed = false; return ui.dialog(`${head("Not signed in")}<p>That sign-in or email link didn’t work, or has expired. Try again.</p><button class="solid" data-a="account">Try again</button>`); } me && !me.out ? (home(), sync()) : signIn(); }

  /* ---------- Start ---------- */
  if (ready) {
    // Links in the account emails come back here with a session, or an error, after the #.
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("access_token") || h.get("error_code") || h.get("error")) {
      history.replaceState(null, "", SITE);
      const show = () => { const b = document.querySelector("[data-a=account]"); if (!b) return setTimeout(show, 300); b.click(); };
      if (h.get("access_token")) {
        const s = session({ access_token: h.get("access_token"), refresh_token: h.get("refresh_token"), expires_in: h.get("expires_in") });
        S.loaded.then(() => { if (h.get("type") === "recovery" && (!S.meta.owner || S.meta.owner === s.uid)) { keep(s); hello = "recovery"; } else back = s; show(); });
      } else { failed = true; show(); }
    }
    S.onwrite = () => soon(1500);
    document.addEventListener("visibilitychange", () => document.hidden ? S.out.size && sync() : sync());
    addEventListener("online", () => sync()); setInterval(() => { if (!document.hidden) sync(); }, 30e3); sync();
  }
  return { ready, open, assets, pdf, sync, get email() { return me?.email || ""; }, get state() { return state; } };
})();
