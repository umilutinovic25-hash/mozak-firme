/* Second round of UI helpers (loaded after extras.js). Each one hooks into window.Extras by wrapping a hook,
   so app.js and extras.js keep working without it. Same CSP rule: no inline styles, only classes and CSSOM vars. */
(() => {
const X = window.Extras;
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const qs = (o) => new URLSearchParams(o).toString();
const wrap = (name, fn) => { const old = X[name]; X[name] = (...a) => { const r = old?.(...a); fn(...a); return r; }; };
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const wide = () => matchMedia("(min-width: 1100px)").matches;
const roleCan = (...r) => r.includes(role);

/* ---------- 15 glossary: terms in answers and documents get a hover explanation ---------- */
let gloss = null, glossRole = null;
async function glossary() {
  if (gloss && glossRole === role) return gloss;
  try { gloss = await api(`/api/recnik?${qs({ uloga: role })}`); glossRole = role; } catch { gloss = []; }
  return gloss;
}
async function markTerms(root) {
  const terms = await glossary();
  if (!root || !terms.length) return;
  const rx = new RegExp(`(^|[^\\p{L}\\d-])(${terms.map((t) => t.termin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?=$|[^\\p{L}\\d])`, "giu");
  const by = Object.fromEntries(terms.map((t) => [t.termin.toLowerCase(), t.znacenje]));
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("abbr, button, mark.term, input, textarea, select") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const seen = new Set();  // explain each term once per block: enough, and the text stays calm
  nodes.forEach((node) => {
    const t = node.nodeValue;
    rx.lastIndex = 0;
    if (!rx.test(t)) return;
    rx.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = rx.exec(t))) {
      const word = m[2], key = word.toLowerCase(), start = m.index + m[1].length;
      if (seen.has(key)) continue;
      seen.add(key);
      frag.append(t.slice(last, start));
      const ab = document.createElement("abbr");
      ab.className = "term"; ab.title = by[key] || ""; ab.textContent = word; ab.tabIndex = 0;
      frag.append(ab);
      last = start + word.length;
    }
    if (last === 0) return;
    frag.append(t.slice(last));
    node.replaceWith(frag);
  });
}

/* ---------- 26 ask one document (drag a source into the question, or the panel button) ---------- */
let only = null;
function setOnly(id, naziv) {
  only = id ? { id, naziv } : null;
  $("#only-chip")?.remove();
  if (only) {
    $("#ask").insertAdjacentHTML("beforebegin", `<div id="only-chip" class="only-chip"><span>Pitanje samo o: <strong>${esc(naziv)}</strong></span><button type="button" class="ghost small" aria-label="Pitaj sve izvore">Svi izvori</button></div>`);
    $("#only-chip button").onclick = () => setOnly(null);
    setTab("pitaj"); $("#q").focus();
  }
}
function makeDraggable(el, id, naziv) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => { e.dataTransfer.setData("application/x-mozak-izvor", JSON.stringify({ id, naziv })); e.dataTransfer.effectAllowed = "copy"; document.body.classList.add("dragging-src"); });
  el.addEventListener("dragend", () => document.body.classList.remove("dragging-src"));
}
const askForm = $("#ask");
askForm.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("application/x-mozak-izvor")) { e.preventDefault(); askForm.classList.add("drop"); } });
askForm.addEventListener("dragleave", () => askForm.classList.remove("drop"));
askForm.addEventListener("drop", (e) => {
  askForm.classList.remove("drop");
  const raw = e.dataTransfer.getData("application/x-mozak-izvor");
  if (!raw) return;
  e.preventDefault();
  try { const d = JSON.parse(raw); setOnly(d.id, d.naziv); } catch {}
});

/* ---------- 20 shared conversation ---------- */
let transcript = [];
function shareButton() {
  if ($("#convo-share")) return;
  $("#convo-new").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost small" id="convo-share">Podeli sa kolegama</button>`);
  $("#convo-share").onclick = async () => {
    if (!transcript.length) return;
    try {
      const r = await X.post("/api/razgovor", { uloga: role, poruke: transcript.slice(-20) });
      const url = `${location.origin}${location.pathname}#razgovor=${r.id}`;
      try { await navigator.clipboard.writeText(url); X.toast("Link je kopiran. Važi 7 dana i otvoriće ga samo kolege iste uloge."); }
      catch { X.toast(url); }
    } catch (err) { X.toast(err.message); }
  };
}
async function openShared() {
  const m = /#razgovor=([A-Za-z0-9_-]{12})$/.exec(location.hash);
  if (!m) return false;
  try {
    const d = await api(`/api/razgovor/${m[1]}?${qs({ uloga: role })}`);
    $("#empty").hidden = true;
    $("#chat").insertAdjacentHTML("beforeend", `<div class="shared-head msg-a"><strong>Podeljen razgovor</strong> <span class="muted">${escd(d.vreme.slice(0, 10))} · samo za čitanje${d.vazi_do ? ` · link važi do ${escd(d.vazi_do.slice(0, 10))}` : ""}</span></div>` +
      d.poruke.map((p) => `<div class="msg-q">${esc(p.q)}</div><div class="msg-a shared"><div class="text">${esc(p.a)}</div>${p.izvori.length ? `<p class="muted small-print">Izvori: ${p.izvori.map(esc).join(" · ")}</p>` : ""}</div>`).join(""));
    $("#chat").querySelectorAll(".msg-a.shared .text").forEach(markTerms);
  } catch (err) { X.toast(err.message === "Razgovor ne postoji" ? "Razgovor ne postoji ili nije podeljen sa tvojom ulogom." : err.message); }
  window.history.replaceState(null, "", location.pathname);  // app.js has its own global `history` (the chat turns)
  return true;
}

/* ---------- answer extras: 1 confidence, 2 simplify, 7 asked before, 27 split screen, 15 terms, 20 transcript ---------- */
const CONF = { visoka: "Pouzdanost: visoka", srednja: "Pouzdanost: srednja", niska: "Pouzdanost: niska" };
wrap("afterAnswer", (el, text, done, q) => {
  transcript.push({ q, a: text, izvori: [...new Set(done.sources.map((s) => s.doc))].slice(0, 8) });
  shareButton();
  const c = done.pouzdanost;
  if (c) {
    el.querySelector(".badge")?.insertAdjacentHTML("afterend", `<span class="conf ${c.nivo}" title="${esc(c.razlozi.join(" · "))}"><span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>${CONF[c.nivo]}<span class="why">${esc(c.razlozi.join(" · "))}</span></span>`);
  }
  if (done.samo_izvor && only) el.insertAdjacentHTML("afterbegin", `<p class="muted small-print">Odgovor samo iz: ${esc(only.naziv)}</p>`);
  const r = done.ranije;
  if (r) {
    const when = r.dana === 0 ? "danas" : r.dana === 1 ? "juče" : `pre ${r.dana} ${X.plural(r.dana, ["dan", "dana", "dana"])}`;
    el.insertAdjacentHTML("beforeend", `<div class="fresh again"><p>Pitao si ovo ${when} (${escd(r.vreme.slice(0, 10))}). ${r.novo.length ? "Od tada:" : "Od tada se u izvorima ništa nije promenilo."}</p>
      ${r.novo.length ? `<ul>${r.novo.map((s) => `<li><button type="button" class="link-btn" data-src="${esc(s.doc_id)}">${esc(s.naziv)}</button> <span class="muted">${esc(s.zasto)}${s.datum ? ", " + escd(s.datum) : ""}</span></li>`).join("")}</ul>` : ""}</div>`);
    el.querySelectorAll(".again [data-src]").forEach((b) => (b.onclick = () => X.openSource(b.dataset.src, b)));
  }
  const more = el.querySelector(".more");
  if (more) {
    more.insertAdjacentHTML("afterbegin", `<div class="row simple-row"><button type="button" class="ghost small simplify">Objasni kao novom</button></div><div class="simple-out" hidden></div>`);
    const b = $(".simplify", more), out = $(".simple-out", more);
    b.onclick = async () => {
      b.disabled = true; out.hidden = false; out.textContent = "Model prepisuje jednostavnije…";
      try {
        const s = await X.post("/api/pojednostavi", { tekst: text });
        out.innerHTML = `<p>${esc(s.tekst)}</p>${s.novi_brojevi.length ? `<p class="fresh">Pažnja: u jednostavnijoj verziji su brojevi kojih nema u odgovoru (${s.novi_brojevi.map(esc).join(", ")}). Veruj originalu.</p>` : `<p class="muted small-print">Iste činjenice, jednostavnije rečeno. Izvori su gore.</p>`}`;
      } catch (err) { out.textContent = err.message; } finally { b.disabled = false; }
    };
  }
  // 27: on a wide screen a citation opens the whole document on the right with the sentence marked
  const byN = Object.fromEntries(done.sources.map((s) => [String(s.n), s]));
  el.querySelectorAll(".text .cite").forEach((btn) => btn.addEventListener("click", () => {
    const s = byN[btn.dataset.n];
    if (!s || !wide()) return;
    const mark = s.istaknuto ? s.text.slice(s.istaknuto[0], s.istaknuto[1]) : null;
    X.openSource(s.doc_id, btn, mark);
  }));
  markTerms($(".text", el));
});
wrap("afterRefused", () => {});
wrap("onHistory", () => { if (!history.length) transcript = []; });

/* ---------- side panel: 12 read receipts, 13 versions, 26 ask this document, 11 summary, 15 terms ---------- */
async function afterPanel(d, body) {
  if (!body) return;
  markTerms($("pre.doc", body));
  const id = $("#sidepanel").dataset.id;
  const h2 = $("h2", body);
  makeDraggable(h2, id, d.naziv);
  h2.title = "Prevuci u polje za pitanje da pitaš samo ovaj izvor";
  body.insertAdjacentHTML("beforeend", `<div class="sp-tools"></div>`);
  const tools = $(".sp-tools", body);
  tools.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small ask-this">Pitaj samo ovaj izvor</button>`);
  $(".ask-this", tools).onclick = () => setOnly(id, d.naziv);
  if (d.tip !== "dokument") return;
  const sum = (await summaries())[id];
  if (sum?.sazetak) h2.insertAdjacentHTML("afterend", `<p class="sum"><span class="tag sutra">${sum.minuta} min čitanja</span> ${esc(sum.sazetak)}</p>`);
  // read receipt (version-bound on the server)
  tools.insertAdjacentHTML("beforeend", `<form class="read-form"><label>Potvrdi da si pročitao <input name="ime" placeholder="Ime i prezime" minlength="3" maxlength="80" required value="${esc(window.KORISNIK || ls.get("ime", ""))}"${window.KORISNIK ? " readonly" : ""}></label><button type="submit" class="small">Pročitao sam</button></form>`);
  $(".read-form", tools).onsubmit = async (e) => {
    e.preventDefault();
    const ime = e.target.ime.value.trim();
    ls.set("ime", ime);
    try { const r = await X.post(`/api/procitao/${encodeURIComponent(id)}`, { ime, uloga: role }); X.toast(r.vec ? "Već je potvrđeno za ovu verziju." : "Potvrđeno. Uprava to vidi."); }
    catch (err) { X.toast(err.message); }
  };
  if (role === "uprava") {
    tools.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small who-read">Ko je pročitao</button><div class="who-out"></div>`);
    $(".who-read", tools).onclick = async () => {
      try {
        const s = await api(`/api/procitano/${encodeURIComponent(id)}?uloga=uprava`);
        $(".who-out", tools).innerHTML = `<h3>Potvrdili (ova verzija)</h3><p class="muted small-print">${window.KORISNIK ? "Ime dolazi iz ličnog tokena." : "Ime upisuje sam zaposleni; sa ličnim tokenom (MOZAK_TOKENI_FAJL) ime dolazi iz prijave."}</p>${s.potvrdili.length ? `<ul>${s.potvrdili.map((p) => `<li>${esc(p.ime)} <span class="muted">${esc(p.uloga)} · ${escd(p.vreme.slice(0, 10))}${p.provereno ? " · iz prijave" : " · ime upisao sam"}</span></li>`).join("")}</ul>` : `<p class="muted">Niko još.</p>`}
          ${s.stara_verzija.length ? `<p class="fresh">Pročitali staru verziju, treba ponovo: ${s.stara_verzija.map(esc).join(", ")}</p>` : ""}
          <h3>Nisu potvrdili</h3><p class="muted">${s.nisu_potvrdili.map(esc).join(", ") || "svi su potvrdili"}</p>`;
      } catch (err) { X.toast(err.message); }
    };
  }
  try {
    const v = await api(`/api/verzije/${encodeURIComponent(id)}?${qs({ uloga: role })}`);
    if (v.ranije.length) {
      tools.insertAdjacentHTML("beforeend", `<h3>Ranije verzije</h3><ul class="versions">${v.ranije.map((r) => `<li><span>${escd(r.datum || r.verzija.slice(0, 8).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"))}</span>${r.vlasnik ? ` <span class="muted">${esc(r.vlasnik)}</span>` : ""} <button type="button" class="ghost small" data-v="${esc(r.verzija)}">Uporedi sa trenutnom</button></li>`).join("")}</ul><div class="ver-out"></div>`);
      tools.querySelectorAll("[data-v]").forEach((b) => (b.onclick = async () => {
        try {
          const c = await api(`/api/verzije/${encodeURIComponent(id)}/uporedi?${qs({ v: b.dataset.v, uloga: role })}`);
          const list = (a, cls) => a.length ? `<ul class="diff ${cls}">${a.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : `<p class="muted">Nema.</p>`;
          $(".ver-out", tools).innerHTML = `<p class="muted">Sličnost ${Math.round(c.slicnost * 100)}%</p><h3>Dodato u novoj</h3>${list(c.dodato, "plus")}<h3>Uklonjeno iz stare</h3>${list(c.uklonjeno, "minus")}`;
        } catch (err) { X.toast(err.message); }
      }));
    }
  } catch {}
}

/* ---------- sources tab: 11 summaries, 26 drag, 16 mail import, 17 camera scan ---------- */
let sums = null, sumsRole = null;
async function summaries() {
  if (sums && sumsRole === role) return sums;
  try { sums = await api(`/api/sazeci?${qs({ uloga: role })}`); sumsRole = role; } catch { sums = {}; }
  return sums;
}
wrap("afterSources", async (mine) => {
  sums = null;
  const s = await summaries(), byId = Object.fromEntries(mine.map((x) => [x.doc_id, x]));
  document.querySelectorAll("#izvori-list li[data-id]").forEach((li) => {
    const x = byId[li.dataset.id];
    if (x) makeDraggable(li, x.doc_id, x.naziv);
    const v = s[li.dataset.id];
    if (v?.sazetak && !li.querySelector(".sum")) li.insertAdjacentHTML("beforeend", `<details class="sum-d"><summary>Čitaj me za ${v.minuta} min</summary><p>${esc(v.sazetak)}</p>${v.delovi.length ? `<p class="muted small-print">Delovi: ${v.delovi.map(esc).join(" · ")}</p>` : ""}</details>`);
  });
  ingestForms();
});
function rolesBoxes(name, checked) {
  return `<fieldset><legend>Ko sme da vidi</legend><label><input type="checkbox" name="${name}" value="uprava" checked disabled> Uprava</label>
    <label><input type="checkbox" name="${name}" value="kancelarija" ${checked.includes("kancelarija") ? "checked" : ""}> Kancelarija</label>
    <label><input type="checkbox" name="${name}" value="teren" ${checked.includes("teren") ? "checked" : ""}> Teren</label></fieldset>`;
}
const picked = (f, name) => ["uprava", ...[...f.querySelectorAll(`input[name="${name}"]:checked:not(:disabled)`)].map((i) => i.value)].join(",");
async function sendForm(path, fd) {
  const r = await fetch(path, authed({ method: "POST", body: fd })), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : `Greška ${r.status}`);
  return j;
}
function ingestForms() {
  $("#ingest-more")?.remove();
  if (!roleCan("uprava", "kancelarija")) return;
  const due = new Date((window.TODAY || "2026-01-01") + "T12:00:00"); due.setFullYear(due.getFullYear() + 1);
  $("#upload").insertAdjacentHTML("afterend", `<div id="ingest-more" class="ingest-more">
    <details class="acc"><summary><span>Uvezi mejl</span><span class="muted">prosleđen mejl sačuvan kao .eml</span></summary>
      <form id="mail-form" class="upload"><label>Mejl (.eml; u pošti: Prosledi kao prilog ili Sačuvaj kao) <input type="file" name="fajl" accept=".eml,message/rfc822" required></label>
        ${rolesBoxes("mp", ["kancelarija"])}<div class="row"><span class="muted" id="mail-msg"></span><button type="submit">Uvezi u izvore</button></div></form></details>
    <details class="acc"><summary><span>Skeniraj dokument kamerom</span><span class="muted">više slika postaje jedan PDF sa tekstom</span></summary>
      <form id="scan-form" class="upload"><label>Strane (redom, do 12) <input type="file" name="slike" accept="image/*" capture="environment" multiple required></label>
        <div class="grid2"><label>Naslov <input name="naslov" required minlength="3" maxlength="120"></label><label>Vlasnik <input name="vlasnik" required minlength="2" maxlength="80"></label>
        <label>Proveriti do <input type="date" name="proveriti_do" required value="${due.toISOString().slice(0, 10)}"></label>${rolesBoxes("sp", ["kancelarija", "teren"])}</div>
        <div class="row"><span class="muted" id="scan-msg"></span><button type="submit">Skeniraj i dodaj</button></div></form></details></div>`);
  $("#mail-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, fd = new FormData(), msg = $("#mail-msg");
    fd.append("fajl", f.fajl.files[0]); fd.append("pristup", picked(f, "mp")); fd.append("uloga", role);
    msg.textContent = "Uvozim…";
    try { const j = await sendForm("/api/mejl", fd); msg.textContent = `Uvezeno: „${j.naslov}“${j.projekat ? " · " + j.projekat : ""}.`; f.reset(); loadSources(true); }
    catch (err) { msg.textContent = err.message; }
  };
  $("#scan-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, fd = new FormData(), msg = $("#scan-msg"), btn = $("button[type=submit]", f);
    [...f.slike.files].forEach((x) => fd.append("slike", x));
    ["naslov", "vlasnik", "proveriti_do"].forEach((k) => fd.append(k, f[k].value));
    fd.append("pristup", picked(f, "sp")); fd.append("uloga", role);
    btn.disabled = true; msg.textContent = `Čitam ${f.slike.files.length} ${X.plural(f.slike.files.length, ["stranu", "strane", "strana"])}…`;
    try { const j = await sendForm("/api/skeniraj", fd); msg.textContent = `Dodato: ${j.strana} ${X.plural(j.strana, ["strana", "strane", "strana"])}${j.pdf ? ", sačuvan PDF" : ""}.`; f.reset(); loadSources(true); }
    catch (err) { msg.textContent = err.message; } finally { btn.disabled = false; }
  };
}

/* ---------- 22 weekly plan in the briefing ---------- */
const DAY = { ponedeljak: "Ponedeljak", utorak: "Utorak", sreda: "Sreda", "četvrtak": "Četvrtak", petak: "Petak", subota: "Subota", nedelja: "Nedelja" };
wrap("afterBrief", (box) => { box.insertAdjacentHTML("beforeend", `<div id="plan-box"></div>`); renderPlan(ls.get(`plan:${role}`, "")); });
async function renderPlan(person) {
  const box = $("#plan-box");
  if (!box) return;
  try {
    const p = await api(`/api/plan?${qs({ uloga: role, ...(person ? { osoba: person } : {}) })}`);
    const STATE = { kasni: "kasni", danas: "danas", otvoreno: "sutra" };
    box.innerHTML = `<div class="report-head"><h2>Plan za nedelju</h2><label class="plan-who">Za <select id="plan-person"><option value="">sve</option>${p.osobe.map((o) => `<option ${o === person ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label></div>
      <p class="muted small-print">Predlog po pravilima: ono što kasni ide prvo na danas, ostalo na dan roka, uz događaje iz kalendara.</p>
      <div class="plan">${p.dani.map((d) => `<div class="plan-day${d.stavke.length ? "" : " empty"}"><h3>${DAY[d.dan] || esc(d.dan)} <span class="muted">${escd(d.datum)}</span></h3>
        ${d.stavke.map((x) => x.tip === "dogadjaj" ? `<p class="pi ev"><span class="when">${esc(x.od)}</span> ${esc(x.opis)} <span class="muted">${esc(x.mesto)}</span></p>`
          : `<p class="pi"><span class="tag ${STATE[x.stanje]}">${esc(x.stanje)}</span> ${esc(x.opis)} <span class="muted">${esc(x.projekat)} · ${esc(x.ko)}</span></p>`).join("") || `<p class="muted small-print">Slobodno.</p>`}
        ${d.napomena ? `<p class="${d.napomena === "Vikend." ? "muted" : "fresh"} small-print">${escd(d.napomena)}</p>` : ""}</div>`).join("")}</div>`;
    $("#plan-person").onchange = (e) => { ls.set(`plan:${role}`, e.target.value); renderPlan(e.target.value); };
  } catch (err) { box.innerHTML = `<p class="error">${esc(err.message)}</p>`; }
}

/* ---------- 23 live minutes: dictate during the meeting, minutes at the end ---------- */
function initLive() {
  if (!SR || $("#live-btn")) return;
  $("#primer-sastanka").insertAdjacentHTML("afterend", `<button type="button" id="live-btn" class="ghost">Diktiraj uživo</button>`);
  const btn = $("#live-btn"), tr = $("#tr");
  let rec = null, on = false, t0 = 0;
  const stamp = () => { const s = Math.floor((Date.now() - t0) / 1000); return `[${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}]`; };
  const start = () => {
    rec = new SR(); rec.lang = "sr-RS"; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) tr.value += (tr.value && !tr.value.endsWith("\n") ? "\n" : "") + `${stamp()} ${e.results[i][0].transcript.trim()}`;
      tr.scrollTop = tr.scrollHeight;
    };
    rec.onerror = (e) => { if (e.error === "not-allowed") { on = false; X.toast("Mikrofon nije dozvoljen u pregledaču."); } };
    rec.onend = () => { if (on) start(); };  // the browser stops after silence; a meeting keeps going
    rec.start();
  };
  btn.onclick = () => {
    if (!on) {
      on = true; t0 = Date.now(); start();
      btn.textContent = "Završi i napravi zapisnik"; btn.classList.add("rec"); btn.setAttribute("aria-pressed", "true");
      X.toast("Snimam. Govor obrađuje usluga pregledača; tekst ide u polje ispod.");
    } else {
      on = false; rec?.stop(); btn.textContent = "Diktiraj uživo"; btn.classList.remove("rec"); btn.setAttribute("aria-pressed", "false");
      if (tr.value.trim()) $("#meet").requestSubmit();
    }
  };
}

/* ---------- 24 decisions in one place ---------- */
async function renderDecisions(box) {
  const d = await api(`/api/odluke?${qs({ uloga: role })}`);
  const groups = {};
  d.forEach((x) => (groups[x.projekat || "Bez projekta"] ||= []).push(x));
  box.innerHTML = `<p class="muted">Sve odluke iz zapisnika sastanaka koje tvoja uloga vidi, po projektu.</p>` + (Object.entries(groups).map(([p, list]) => `<h3>${esc(p)}</h3>
    <div class="list">${list.map((x) => `<div class="item"><span class="when">${x.datum ? escd(x.datum) : ""}</span><span>${esc(x.odluka)}</span><span class="meta">${esc(x.ko)} · <button type="button" class="link-btn" data-src="${esc(x.doc_id)}">${esc(x.sastanak)}</button></span></div>`).join("")}</div>`).join("")
    || `<p class="muted">Nema zapisanih odluka u izvorima tvoje uloge.</p>`);
  box.querySelectorAll("[data-src]").forEach((b) => (b.onclick = () => X.openSource(b.dataset.src, b)));
}

/* ---------- 14 contradictions (management report) ---------- */
wrap("afterReport", async (box) => {
  try {
    const c = await api("/api/kontradikcije?uloga=uprava");
    box.insertAdjacentHTML("beforeend", `<h2>Izvori koji se ne slažu</h2>${c.length ? `<p class="muted">Ista rečenica, različit broj. Proveri koji izvor važi i ispravi drugi.</p><div class="list">${c.map((x) => `<div class="item contra">
      <span class="tag kasni">proveri</span><span><button type="button" class="link-btn" data-src="${esc(x.a.doc_id)}">${esc(x.a.naziv)}</button>: „${esc(x.a.recenica)}“</span>
      <span><button type="button" class="link-btn" data-src="${esc(x.b.doc_id)}">${esc(x.b.naziv)}</button>${x.b.datum ? ` (noviji, ${escd(x.b.datum)})` : ""}: „${esc(x.b.recenica)}“</span></div>`).join("")}</div>` : `<p class="muted">Nisu nađena dva izvora koja za istu stvar navode različit broj.</p>`}`);
    box.querySelectorAll(".contra [data-src]").forEach((b) => (b.onclick = () => X.openSource(b.dataset.src, b)));
  } catch {}
});

/* ---------- 18 a repeated gap gets a model draft to approve ---------- */
X.afterGapForm = (f, g) => {
  f.querySelector(".row").insertAdjacentHTML("afterbegin", `<button type="button" class="ghost small gap-draft">Predloži nacrt</button><span class="muted small-print gap-note"></span>`);
  const btn = $(".gap-draft", f), note = $(".gap-note", f);
  const run = async () => {
    btn.disabled = true; note.textContent = "Model piše nacrt iz srodnih izvora…";
    try {
      const d = await api("/api/praznine/nacrt?uloga=uprava", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pitanje: g.pitanje }) });
      if (!f.tekst.value.trim()) f.tekst.value = d.tekst;
      note.textContent = `Nacrt čeka tvoje odobrenje.${d.dopuniti ? ` Dopuni ${d.dopuniti} ${X.plural(d.dopuniti, ["mesto", "mesta", "mesta"])} [DOPUNITI].` : ""}${d.novi_brojevi.length ? ` Brojevi kojih nema u izvorima: ${d.novi_brojevi.join(", ")}, proveri ih.` : ""}`;
    } catch (err) { note.textContent = err.message; } finally { btn.disabled = false; }
  };
  btn.onclick = run;
  if (g.broj >= 3) { note.textContent = `Pitano ${g.broj} puta: sistem predlaže nacrt.`; run(); }
};

/* ---------- 29 brand per company ---------- */
async function applyBrand() {
  try {
    const { brend: b } = await api("/api/info");
    if (!b) return;
    const root = document.documentElement;
    if (b.boja.toLowerCase() !== "#b5541c" || b.boja_tamna.toLowerCase() !== "#e0814a") {
      root.style.setProperty("--brand-light", b.boja); root.style.setProperty("--brand-dark", b.boja_tamna); root.classList.add("branded");
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", b.boja);
    }
    if (b.logo && $(".brand .mark")) $(".brand .mark").outerHTML = `<img class="logo" src="${esc(b.logo)}" alt="" width="28" height="28">`;
    document.title = `Mozak firme · ${b.firma}`;
  } catch {}
}

/* ---------- 30 first-run spotlight tour ---------- */
const TOUR = [
  ["#roles", "Uloga", "Izaberi ko si: uprava, kancelarija ili teren. Od uloge zavisi šta sistem sme da ti pokaže."],
  ["#strip", "Šta tvoja uloga vidi", "Tačke su izvori firme. Svetle su one koje tvoja uloga sme da pretražuje."],
  ["#q", "Pitaj", "Piši kao kolegi. Odgovor dolazi samo iz izvora, uz broj citata koji otvara izvor."],
  [".tabs", "Kartice", "Brifing za danas, zapisnici sastanaka, projekti, izvori i ostalo. Na računaru su u traci levo, na telefonu prevuci levo i desno."],
  ["#btn-palette", "Pretraga i komande", "Ctrl ili Cmd + K: traži izvor, projekat ili komandu."],
  ["#btn-demo", "Vodič kroz demo", "Kratka prezentacija najvažnijih stvari, korak po korak."],
];
let tourI = -1;
function tour(i) {
  $("#tour")?.remove();
  document.removeEventListener("keydown", tourKey, true);
  if (i < 0 || i >= TOUR.length) { tourI = -1; ls.set("tura", 1); return; }
  tourI = i;
  const [sel, t, d] = TOUR[i], el = $(sel);
  if (!el || el.hidden || !el.getClientRects().length) return tour(i + 1);
  el.scrollIntoView({ block: "nearest" });
  const r = el.getBoundingClientRect();
  document.body.insertAdjacentHTML("beforeend", `<div id="tour" class="tour" role="dialog" aria-modal="true" aria-labelledby="tour-t"><div class="tour-hole"></div>
    <div class="tour-card"><p class="muted small-print">${i + 1} od ${TOUR.length}</p><h2 id="tour-t">${esc(t)}</h2><p>${esc(d)}</p>
    <div class="row"><button type="button" class="ghost small" id="tour-skip">Preskoči</button>${i ? `<button type="button" class="ghost small" id="tour-prev">Nazad</button>` : ""}<button type="button" class="small" id="tour-next">${i === TOUR.length - 1 ? "Gotovo" : "Dalje"}</button></div></div></div>`);
  const o = $("#tour"), pad = 6;
  o.style.setProperty("--x", `${Math.max(0, r.left - pad)}px`); o.style.setProperty("--y", `${Math.max(0, r.top - pad)}px`);
  o.style.setProperty("--w", `${r.width + 2 * pad}px`); o.style.setProperty("--h", `${r.height + 2 * pad}px`);
  const below = r.bottom + 220 < innerHeight;
  o.style.setProperty("--cy", below ? `${r.bottom + 14}px` : `${Math.max(12, r.top - 14)}px`);
  o.style.setProperty("--cx", `${Math.min(Math.max(12, r.left), innerWidth - 340)}px`);
  o.classList.toggle("above", !below);
  $("#tour-next").onclick = () => tour(i + 1); $("#tour-skip").onclick = () => tour(-1); $("#tour-prev")?.addEventListener("click", () => tour(i - 1));
  $("#tour-next").focus();
  document.addEventListener("keydown", tourKey, true);
}
function tourKey(e) {
  if (e.key === "Escape") { e.stopPropagation(); tour(-1); }
  else if (e.key === "ArrowRight") tour(tourI + 1);
  else if (e.key === "ArrowLeft" && tourI > 0) tour(tourI - 1);
}
addEventListener("resize", () => { if (tourI >= 0) tour(tourI); });

/* ---------- wiring ---------- */
wrap("onRole", () => { gloss = null; sums = null; transcript = []; setOnly(null); $("#convo-share")?.remove(); });
wrap("onTab", (t) => { if (t === "sastanak") initLive(); });
window.More = {
  askOnly: () => only,
  afterPanel,
  renderDecisions,
  commands: () => [{ label: "Obilazak aplikacije", run: () => tour(0) }, { label: "Pitaj sve izvore (ukloni ograničenje)", run: () => setOnly(null) }],
};
$("#convo-new").addEventListener("click", () => { transcript = []; });
applyBrand();
// wait for app.js init (role, TODAY) before the shared link or the first-run tour
(function boot(n = 0) {
  if (!window.TODAY && n < 50) return setTimeout(() => boot(n + 1), 100);
  initLive();
  openShared().then((shared) => { if (!shared && !ls.get("tura", 0) && !document.body.classList.contains("present")) setTimeout(() => tour(0), 600); });
})();
})();
