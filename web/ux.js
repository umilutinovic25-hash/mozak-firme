/* Runda UX (docs/plan-ux-60.md). R1: ekran Pitaj — koraci dok model radi, citat-čipovi sa naslovom izvora,
   traka relevantnosti, zašto ovaj izvor, ceo izvor u panelu, Zaustavi, ponovo (kraće/detaljnije/činjenice),
   izmena pitanja, kopiranje sa citatima, prečice. Kuke: window.Ux (zove app.js), window.App (ask/stop). */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const dmy = (t) => String(t || "").replace(/(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1.");
  const short = (name, n = 22) => {
    const t = String(name).replace(/^CRM P-\d+:\s*/, "").replace(/^(Kalendar|Mejl|Sastanak):\s*/, "").replace(/\s*\(\d{4}-\d{2}-\d{2}\)$/, "");
    return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
  };
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "dj");
  const STOP = new Set(["koji", "koja", "koje", "kada", "kako", "koliko", "gde", "sta", "zasto", "treba", "moze", "imamo", "nasa", "nase", "nama", "sada", "li", "je", "se", "da", "na", "za", "od", "do", "ili"]);
  const toast = (m) => window.Extras?.toast ? window.Extras.toast(m) : null;

  let last = null; // { q, text, done } of the last answered question
  let lastQ = "";
  const t0 = new WeakMap();

  /* ---------- A1 nit razmišljanja + A8 kursor kucanja ---------- */
  function visibleCount() { const n = document.querySelectorAll("#dots i:not(.off)").length; return n ? String(n) : ""; }
  function start(a, q) {
    lastQ = q; t0.set(a, performance.now());
    a.classList.add("streaming");
    const n = visibleCount();
    const steps = document.createElement("ol");
    steps.className = "steps"; steps.setAttribute("aria-label", "Šta Mozak radi");
    steps.innerHTML = `<li class="on">Tražim u ${n ? `<b>${esc(n)}</b> ` : ""}izvora koje tvoja uloga vidi</li><li>Pišem odgovor iz pronađenih izvora</li><li>Proveravam svaki citat u izvoru</li>`;
    a.prepend(steps);
    stopButton(true);
  }
  function step(a, i) {
    const li = a.querySelectorAll(".steps li");
    li.forEach((x, j) => { x.classList.toggle("ok", j < i); x.classList.toggle("on", j === i); });
  }
  function firstToken(a) { step(a, 1); }
  function done(a, text, d, q) {
    a.classList.remove("streaming");
    const steps = $(".steps", a);
    if (steps) {
      step(a, 3);
      const m = d.metrics || {}, secs = ((performance.now() - (t0.get(a) || performance.now())) / 1000).toFixed(1).replace(".", ",");
      const found = (d.sources || []).length;
      steps.insertAdjacentHTML("afterend", `<p class="steps-sum">${d.answered ? `${found} ${found === 1 ? "izvor" : "izvora"} · ` : ""}pretraga ${Math.round(m.retrieval_ms || 0)} ms · ukupno ${secs} s</p>`);
      steps.classList.add("folded");
    }
    if (!d.answered) return;
    last = { q, text, done: d };
    chips(a, d); rail(a, d, q); actions(a, q);
  }
  function stopped(a, text) {
    a.classList.remove("streaming");
    $(".steps", a)?.remove();
    const t = $(".text", a);
    if (!text) t.innerHTML = `<span class="muted">Zaustavljeno pre odgovora.</span>`;
    a.insertAdjacentHTML("beforeend", `<p class="steps-sum">Zaustavljeno. Odgovor nije proveren, ne oslanjaj se na njega.</p>`);
  }
  function idle() { stopButton(false); }

  /* ---------- A9 Pitaj -> Zaustavi ---------- */
  function stopButton(on) {
    let b = $("#btn-stop");
    if (!b) {
      b = document.createElement("button");
      b.type = "button"; b.id = "btn-stop"; b.className = "stop"; b.hidden = true;
      b.setAttribute("aria-label", "Zaustavi odgovor (Esc)"); b.title = "Zaustavi (Esc)";
      b.innerHTML = `<span aria-hidden="true"></span>Zaustavi`;
      b.onclick = () => window.App?.stop();
      $("#ask button[type=submit]")?.before(b);
    }
    b.hidden = !on;
  }

  /* ---------- A3 citat-čipovi sa naslovom + A10 pečat ---------- */
  function chips(a, d) {
    const byN = new Map((d.sources || []).map((s) => [String(s.n), s]));
    let i = 0;
    a.querySelectorAll(".text .cite[data-n]").forEach((b) => {
      const s = byN.get(b.dataset.n);
      if (!s || b.querySelector(".ct")) return;
      b.insertAdjacentHTML("beforeend", `<span class="ct">${esc(short(s.doc))}</span>`);
      b.setAttribute("aria-label", `Izvor ${b.dataset.n}: ${s.doc}`);
      b.title = s.doc;
      b.style.setProperty("--d", `${(i++) * 70}ms`);
      b.classList.add("stamp");
    });
  }

  /* ---------- A2 relevantnost + B9 zašto ovaj izvor + B10 ceo izvor ---------- */
  function rail(a, d, q) {
    const words = [...new Set(fold(q).match(/[a-z0-9]{4,}/g) || [])].filter((w) => !STOP.has(w));
    const max = Math.max(...d.sources.map((s) => s.score || 0), 0.0001);
    a.querySelectorAll(".srcs .src").forEach((det) => {
      const ns = det.dataset.ns.split(" ");
      const group = d.sources.filter((s) => ns.includes(String(s.n)));
      if (!group.length) return;
      const best = Math.max(...group.map((s) => s.score || 0));
      const pct = Math.max(6, Math.round((best / max) * 100));
      const sum = $("summary", det);
      if (sum && !$(".rel", sum)) {
        sum.insertAdjacentHTML("beforeend", `<span class="rel" role="img" aria-label="Relevantnost ${pct}%"><i></i></span>`);
        $(".rel i", sum).style.setProperty("--w", `${pct}%`);
      }
      const hay = fold(group.map((s) => `${s.doc} ${s.text}`).join(" "));
      const hits = words.filter((w) => hay.includes(w.slice(0, Math.max(4, w.length - 2))));
      const s0 = group[0];
      const mark = s0.istaknuto ? s0.text.slice(s0.istaknuto[0], s0.istaknuto[1]) : null;
      det.insertAdjacentHTML("beforeend", `<div class="why">${hits.length ? `<span>Nađeno po rečima: ${hits.map((w) => `<b>${esc(w)}</b>`).join(" ")}</span>` : `<span>Nađeno po značenju (bez istih reči)</span>`}<button type="button" class="link-btn open-full">Otvori ceo izvor</button></div>`);
      $(".open-full", det).onclick = (e) => window.Extras?.openSource?.(s0.doc_id, e.currentTarget, mark);
    });
  }

  /* ---------- B5 ponovo, B6 kopiraj, B3 izmeni ---------- */
  function plain(text, d) {
    const used = [...new Set((text.match(/\[(\d+)\]/g) || []).map((x) => +x.slice(1, -1)))];
    const lines = used.map((n) => d.sources.find((s) => s.n === n)).filter(Boolean).map((s) => `[${s.n}] ${s.doc}${s.datum ? `, ${dmy(s.datum)}` : ""}`);
    return `${text.trim()}${lines.length ? `\n\nIzvori:\n${lines.join("\n")}` : ""}`;
  }
  async function copy(text, d, btn) {
    try { await navigator.clipboard.writeText(plain(text, d)); if (btn) btn.textContent = "Kopirano"; toast("Odgovor je kopiran sa izvorima."); }
    catch { toast("Pregledač ne dozvoljava kopiranje."); }
  }
  function actions(a, q) {
    const d = last.done, text = last.text;
    const row = document.createElement("div");
    row.className = "again-row";
    row.innerHTML = `<span class="muted">Ponovo:</span>
      <button type="button" data-stil="kratko">Kraće</button><button type="button" data-stil="detaljno">Detaljnije</button><button type="button" data-stil="cinjenice">Samo činjenice</button>
      <span class="sep" aria-hidden="true"></span><button type="button" class="cp" title="Ctrl/Cmd+Shift+C">Kopiraj sa izvorima</button>`;
    row.querySelectorAll("[data-stil]").forEach((b) => (b.onclick = () => window.App?.ask(q, { stil: b.dataset.stil })));
    $(".cp", row).onclick = (e) => copy(text, d, e.currentTarget);
    const rate = $(".rate", a);
    rate ? rate.before(row) : a.append(row);
  }
  function editable(bubble, q) {
    if (!bubble || $(".edit-q", bubble)) return;
    const b = document.createElement("button");
    b.type = "button"; b.className = "edit-q"; b.setAttribute("aria-label", "Izmeni pitanje"); b.title = "Izmeni pitanje";
    b.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z"/></svg>`;
    b.onclick = () => { const i = $("#q"); i.value = q; i.focus(); i.setSelectionRange(q.length, q.length); };
    bubble.append(b);
  }
  new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeType === 1 && n.classList.contains("msg-q")) editable(n, n.firstChild?.textContent || n.textContent);
  }))).observe(document.getElementById("chat"), { childList: true });

  /* ---------- B15 prečice ---------- */
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && window.App?.isBusy()) { window.App.stop(); return; }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c" && last && !window.getSelection()?.toString()) {
      e.preventDefault(); copy(last.text, last.done); return;
    }
    if (e.key === "ArrowUp" && document.activeElement?.id === "q" && !$("#q").value && lastQ) {
      e.preventDefault(); $("#q").value = lastQ;
    }
  });
  const qi = $("#q");
  if (qi && !$(".kbd-hint")) qi.setAttribute("aria-describedby", "kbd-hint"), qi.insertAdjacentHTML("afterend", `<span class="kbd-hint" id="kbd-hint"><kbd>↑</kbd> prethodno · <kbd>Esc</kbd> zaustavi</span>`);

  window.Ux = { start, firstToken, done, stopped, idle };
})();


/* ---------- R2: brojevi i podaci (A11 brojač, A12 LCD rokovi, A13 Gantt, A14 bento uprava, A15 sparkline, A16 manometar, A17 tlocrt) ---------- */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const api = (p) => window.App.api(p);
  const role = () => window.App.role();
  const TODAY = () => window.TODAY || new Date().toISOString().slice(0, 10);
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const dm = (iso) => iso.slice(8, 10) + "." + iso.slice(5, 7) + ".";

  /* A11 brojač: broj vidljivih izvora se odvrće pri promeni uloge */
  function roll(el, from, to) {
    if (reduce || from === to) return;
    const t0 = performance.now(), dur = 520;
    const tick = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = String(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  let shown = null;
  new MutationObserver(() => {
    const el = $("#strip strong"); if (!el) return;
    const to = parseInt(el.textContent, 10);
    if (Number.isFinite(to) && shown !== null && to !== shown && !el.dataset.rolling) { el.dataset.rolling = "1"; roll(el, shown, to); setTimeout(() => delete el.dataset.rolling, 560); }
    if (Number.isFinite(to)) shown = to;
  }).observe($("#strip"), { childList: true, subtree: true, characterData: true });

  /* A12 LCD rokovi + A14 bento + A15 sparkline: brifing */
  function lcd(box) {
    box.querySelectorAll(".item .when:not(.lcd)").forEach((w) => w.classList.add("lcd"));
  }
  function spark(rows) {
    const w = 140, h = 34, max = Math.max(1, ...rows.map((r) => r.ukupno));
    const pt = (v, i) => `${(i / (rows.length - 1)) * w},${h - 3 - (v / max) * (h - 6)}`;
    const all = rows.map((r, i) => pt(r.ukupno, i)).join(" "), miss = rows.map((r, i) => pt(r.bez_odgovora, i)).join(" ");
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Pitanja po danu, poslednjih ${rows.length} dana"><polyline class="s-all" points="${all}"/><polyline class="s-miss" points="${miss}"/></svg>`;
  }
  async function bento(box) {
    if (role() !== "uprava" || box.querySelector(".bento")) return;
    try {
      const [ps, g] = await Promise.all([api(`/api/projekti?uloga=uprava`), api(`/api/praznine?uloga=uprava`)]);
      if (box.querySelector(".bento")) return;
      const red = ps.filter((p) => p.rizik?.nivo === "crveno").length, late = ps.reduce((a, p) => a + (p.kasni || 0), 0);
      const mails = ps.reduce((a, p) => a + ((p.rizik?.razlozi || []).join(" ").match(/(\d+) mejl/)?.[1] | 0), 0);
      const tiles = [
        ["big risk", red, `projekta u crvenom`, ps.filter((p) => p.rizik?.nivo === "crveno").map((p) => p.sifra).join(" · ")],
        ["", late, "zadataka kasni", "po CRM-u"],
        ["", mails, "mejlova čeka odgovor", "na projektima"],
        ["wide", g.praznine.length, "praznina u znanju", spark(g.po_danu || [])],
        ["", String(g.procena_sati).replace(".", ","), "sati uštedeno", `${g.odgovoreno} odgovora × ${g.minuta_po_pitanju} min`],
      ];
      box.insertAdjacentHTML("afterbegin", `<section class="bento" aria-label="Pregled za upravu">${tiles.map(([c, n, l, sub]) => `<div class="tile ${c}"><b class="num" data-n="${esc(n)}">${esc(n)}</b><span>${esc(l)}</span><small>${String(sub).startsWith("<svg") ? sub : esc(sub)}</small></div>`).join("")}</section>`);
      box.querySelectorAll(".bento .num").forEach((b) => { const n = parseFloat(String(b.dataset.n).replace(",", ".")); if (Number.isInteger(n)) roll(b, 0, n); });
    } catch { /* bento je dodatak: brifing radi i bez njega */ }
  }
  new MutationObserver(() => { const b = $("#brifing-body"); if (b && b.children.length) { lcd(b); bento(b); } })
    .observe($("#brifing-body"), { childList: true });

  /* A13 Gantt + A16 manometar: projekti */
  function gauge(p) {
    const max = 6, v = Math.min(max, p.rizik?.poeni || 0), a = Math.PI * (1 - v / max);
    const x = 22 + 17 * Math.cos(a), y = 22 - 17 * Math.sin(a);
    return `<svg class="gauge ${esc(p.rizik?.nivo || "")}" viewBox="0 0 44 26" role="img" aria-label="Rizik ${v} od ${max}"><path class="g-bg" d="M5 22a17 17 0 0 1 34 0"/><path class="g-val" d="M5 22a17 17 0 0 1 34 0" pathLength="100" data-v="${Math.round((v / max) * 100)}"/><line x1="22" y1="22" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/><circle cx="22" cy="22" r="2.4"/></svg>`;
  }
  async function projects(body) {
    const cards = body.querySelector(".cards"); if (!cards || body.querySelector(".gantt")) return;
    const r = role();
    let ps; try { ps = await api(`/api/projekti?uloga=${r}`); } catch { return; }
    if (r !== role()) return;
    ps.forEach((p) => { const c = cards.querySelector(`.card[data-p="${CSS.escape(p.sifra)}"]`); if (c && !c.querySelector(".gauge")) c.insertAdjacentHTML("afterbegin", gauge(p)); });
    cards.querySelectorAll(".gauge .g-val").forEach((el) => el.style.setProperty("--v", el.dataset.v || 0));
    const det = (await Promise.all(ps.map((p) => api(`/api/projekat/${encodeURIComponent(p.sifra)}?uloga=${r}`).catch(() => null)))).filter(Boolean);
    if (!det.length || body.querySelector(".gantt") || r !== role()) return;
    const today = TODAY(), from = -7, to = 28, span = to - from;
    const pos = (iso) => ((days(today, iso) - from) / span) * 100;
    const ticks = Array.from({ length: 6 }, (_, i) => from + i * 7);
    const rows = det.map((p) => {
      const tasks = (p.zadaci || []).filter((t) => t.rok);
      const marks = tasks.map((t) => { const d = days(today, t.rok); const clamp = Math.max(0, Math.min(100, pos(t.rok)));
        return `<button type="button" class="g-task ${esc(t.stanje || "")}" data-x="${clamp.toFixed(2)}" title="${esc(t.opis)} · ${esc(t.odgovoran || "")} · rok ${dm(t.rok)}${d < 0 ? ` (kasni ${-d} d)` : ""}" aria-label="${esc(t.opis)}, rok ${dm(t.rok)}"></button>`; }).join("");
      const dl = p.rok ? (days(today, p.rok) > to ? `<span class="g-dl out">rok ${dm(p.rok)}${p.rok.slice(0, 4)} →</span>` : `<span class="g-dl" data-x="${pos(p.rok).toFixed(2)}" title="Rok projekta ${dm(p.rok)}"></span>`) : "";
      return `<div class="g-row"><button type="button" class="g-name" data-p="${esc(p.sifra)}"><b>${esc(p.sifra)}</b> ${esc((p.naziv || "").split(",")[0])}</button><div class="g-track">${marks}${dl}</div></div>`;
    }).join("");
    const html = `<section class="gantt" aria-label="Rokovi zadataka, sledeće 4 nedelje"><div class="g-head"><span></span><div class="g-scale">${ticks.map((t) => `<i data-x="${(((t - from) / span) * 100).toFixed(2)}">${t === 0 ? "danas" : dm(new Date(Date.parse(today) + t * 864e5).toISOString().slice(0, 10))}</i>`).join("")}</div></div>${rows}<p class="g-legend"><span class="k kasni"></span>kasni <span class="k danas"></span>danas <span class="k"></span>sledi <span class="k dl"></span>rok projekta</p></section>`;
    cards.insertAdjacentHTML("beforebegin", html);
    body.querySelectorAll(".gantt [data-x]").forEach((el) => el.style.setProperty("--x", el.dataset.x + "%"));
    body.querySelectorAll(".gantt .g-name").forEach((b) => (b.onclick = () => window.Extras?.showProject(b.dataset.p)));
  }
  new MutationObserver(() => { const b = $("#proj-body"); if (b) projects(b); }).observe($("#projekti"), { childList: true, subtree: true });

  /* A17 tlocrt izvora */
  async function plan(info) {
    const list = $("#izvori-list"); if (!list || $(".plan")) return;
    let src; try { src = await api(`/api/izvori?uloga=${role()}`); } catch { return; }
    if ($(".plan")) return;
    const total = window.App.total() || src.length, hidden = Math.max(0, total - src.length);
    const TIPN = { dokument: "Dokumenti", mejl: "Mejlovi", kalendar: "Kalendar", crm: "Projekti (CRM)", sastanak: "Sastanci" };
    const groups = {}; src.forEach((s) => (groups[s.tip] ||= []).push(s));
    const rooms = Object.entries(groups).map(([t, xs]) => `<div class="room"><span class="r-name">${esc(TIPN[t] || t)} <b>${xs.length}</b></span><div class="r-cells">${xs.map((s) => `<button type="button" class="cell" data-src="${esc(s.doc_id)}" title="${esc(s.naziv)}" aria-label="${esc(s.naziv)}"></button>`).join("")}</div></div>`).join("");
    const locked = hidden ? `<div class="room locked"><span class="r-name">Zaključano za tvoju ulogu <b>${hidden}</b></span><div class="r-cells">${"<i class=\"cell\"></i>".repeat(hidden)}</div></div>` : "";
    info.insertAdjacentHTML("afterend", `<section class="plan" aria-label="Tlocrt izvora">${rooms}${locked}</section>`);
    $(".plan").querySelectorAll("button.cell").forEach((b) => (b.onclick = () => window.Extras?.openSource(b.dataset.src, b)));
  }
  new MutationObserver(() => { const i = $("#izvori-info"); if (i && i.textContent && !$("#izvori").hidden) plan(i); })
    .observe($("#izvori"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("click", (e) => { if (e.target.closest("#roles button")) { document.querySelectorAll(".plan, .bento, .gantt").forEach((x) => x.remove()); } }, true);
})();

/* ---------- R3: atmosfera (A4 kinetički naslov, A5 reflektor, A6 svetla ivica, A7 lebdeći prazan ekran, A18–A30) ---------- */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(pointer: fine)").matches;
  const root = document.documentElement;
  const get = (k, d) => { try { return localStorage.getItem("ux:" + k) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem("ux:" + k, v); } catch {} };

  /* A21 ton reflektora po satu: jutro toplo-žuto, dan neutralno, noć narandžasto */
  function tone() {
    const h = new Date().getHours();
    root.dataset.doba = h >= 6 && h < 11 ? "jutro" : h >= 11 && h < 18 ? "dan" : "noc";
  }
  tone(); setInterval(tone, 10 * 60e3);

  /* A4 kinetički naslov */
  const em = $(".empty .hero em");
  if (em && !reduce) {
    const words = ["na jedno pitanje.", "u jednoj rečenici.", "sa izvorom uz svaki broj.", "na jedno pitanje."];
    let i = 0;
    em.setAttribute("aria-live", "off");
    setInterval(() => {
      if ($("#empty")?.hidden || document.hidden) return;
      i = (i + 1) % (words.length - 1);
      em.classList.add("out");
      setTimeout(() => { em.textContent = words[i]; em.classList.remove("out"); }, 260);
    }, 3400);
  }

  /* A5 reflektor koji prati kursor + A6 svetla ivica ispod kursora */
  if (fine && !reduce) {
    let raf = 0, x = 0, y = 0;
    document.addEventListener("pointermove", (e) => {
      x = e.clientX; y = e.clientY;
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        root.style.setProperty("--mx", x + "px"); root.style.setProperty("--my", y + "px");
        const el = document.elementFromPoint(x, y)?.closest(".card, .tile, .msg-a, .gantt, .room");
        if (el) { const r = el.getBoundingClientRect(); el.style.setProperty("--lx", (x - r.left) + "px"); el.style.setProperty("--ly", (y - r.top) + "px"); }
      });
    }, { passive: true });
    root.classList.add("spot");
  }

  /* A7 lebdeći izvori na praznom ekranu (reaguju na miša) */
  const empty = $("#empty");
  if (empty && !$(".floaters")) {
    const ICONS = [["dokument", "M4 2h6l3 3v9H4z M10 2v3h3"], ["mejl", "M2 4h12v8H2z M2 4l6 5 6-5"], ["kalendar", "M3 3h10v10H3z M3 6h10 M6 2v2 M10 2v2"],
      ["sastanak", "M5 6a2 2 0 1 0 0-.1 M11 6a2 2 0 1 0 0-.1 M2 13c0-2 2-3 3-3s3 1 3 3 M8 13c0-2 2-3 3-3s3 1 3 3"], ["crm", "M2 13V7l6-4 6 4v6z M6 13V9h4v4"]];
    empty.insertAdjacentHTML("afterbegin", `<div class="floaters" aria-hidden="true">${ICONS.map(([n, d], k) => `<span class="fl f${k}" title="${n}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="${d}"/></svg></span>`).join("")}</div>`);
    if (fine && !reduce) empty.addEventListener("pointermove", (e) => {
      const r = empty.getBoundingClientRect(), dx = (e.clientX - r.left) / r.width - .5, dy = (e.clientY - r.top) / r.height - .5;
      empty.style.setProperty("--px", dx.toFixed(3)); empty.style.setProperty("--py", dy.toFixed(3));
    });
  }

  /* A19 rolo-vrata pri promeni uloge */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#roles button");
    if (!b || reduce || b.getAttribute("aria-checked") === "true") return;
    const m = $("main"); m.classList.remove("shutter"); void m.offsetWidth; m.classList.add("shutter");
  }, true);

  /* A20 klik i haptika (podrazumevano isključeno; uključuje se u podešavanjima) */
  let actx = null;
  function feel() {
    if (get("haptika", "0") === "1" && navigator.vibrate) navigator.vibrate(12);
    if (get("zvuk", "0") !== "1") return;
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "square"; o.frequency.value = 1800; g.gain.setValueAtTime(.04, actx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + .05);
      o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .06);
    } catch {}
  }
  $("#ask")?.addEventListener("submit", feel, true);

  /* A23 nalepnice umesto sistemskih tooltipa */
  if (fine) {
    const tip = document.createElement("div"); tip.className = "tape-tip"; tip.hidden = true; tip.setAttribute("role", "tooltip"); document.body.append(tip);
    let cur = null;
    document.addEventListener("pointerover", (e) => {
      const el = e.target.closest("[title]:not(svg [title]):not(.fl)");
      if (!el || el === cur) return;
      cur = el; el.dataset.uxtip = el.getAttribute("title"); el.removeAttribute("title");
      tip.textContent = el.dataset.uxtip; tip.hidden = false;
      const r = el.getBoundingClientRect();
      tip.style.left = Math.min(innerWidth - 12, Math.max(12, r.left + r.width / 2)) + "px"; tip.style.top = (r.bottom + 8) + "px";
    });
    document.addEventListener("pointerout", (e) => {
      if (!cur || cur.contains(e.relatedTarget)) return;
      cur.setAttribute("title", cur.dataset.uxtip); delete cur.dataset.uxtip; cur = null; tip.hidden = true;
    });
  }

  /* A26 ekran za učitavanje: skica zgrade se crta (jednom po sesiji) */
  let firstLoad = true; try { firstLoad = !sessionStorage.getItem("ux:ucitano"); sessionStorage.setItem("ux:ucitano", "1"); } catch {}
  if (firstLoad && !reduce) {
    const o = document.createElement("div"); o.className = "boot"; o.setAttribute("aria-hidden", "true");
    o.innerHTML = `<svg viewBox="0 0 120 90" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M10 82h100 M22 82V40l18-12 18 12v42 M58 82V22h40v60 M30 50h8 M30 62h8 M66 32h8 M82 32h8 M66 46h8 M82 46h8 M66 60h8 M82 60h8 M74 82V70h8v12 M40 28V14h22v8 M62 14h30"/></svg><span>Mozak firme</span>`;
    document.body.append(o);
    setTimeout(() => o.classList.add("done"), 1100); setTimeout(() => o.remove(), 1500);
  }

  /* A27 šrafovi kad uprava zatvori prazninu */
  function celebrate() {
    if (reduce) return;
    const box = document.createElement("div"); box.className = "screws"; box.setAttribute("aria-hidden", "true");
    box.innerHTML = Array.from({ length: 18 }, (_, i) => `<i class="s${i % 6}"></i>`).join("");
    document.body.append(box);
    box.querySelectorAll("i").forEach((s) => { s.style.setProperty("--dx", (Math.random() * 2 - 1).toFixed(2)); s.style.setProperty("--r", Math.round(Math.random() * 720 - 360) + "deg"); s.style.setProperty("--t", (0.9 + Math.random() * 0.6).toFixed(2) + "s"); });
    setTimeout(() => box.remove(), 1800);
  }

  /* A29 prikaz za TV: brifing preko celog ekrana, sekcije se smenjuju */
  let tv = null;
  function tvMode(on) {
    if (!on) { clearInterval(tv); tv = null; root.classList.remove("tv"); document.exitFullscreen?.().catch?.(() => {}); return; }
    document.querySelector('.tabs [data-tab="brifing"]')?.click();
    root.classList.add("tv"); root.requestFullscreen?.().catch?.(() => {});
    let k = 0;
    const show = () => { const secs = [...document.querySelectorAll("#brifing-body > *")].filter((x) => !x.matches("p.muted, .skeleton")); if (!secs.length) return; secs.forEach((x, j) => x.classList.toggle("tv-on", j === k % secs.length)); k++; };
    const wait = setInterval(() => { if (!tv) return clearInterval(wait); if (!document.querySelector("#brifing-body > .tv-on")) show(); else clearInterval(wait); }, 300);
    tv = setInterval(show, 12000);
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && tv) tvMode(false); });
  if (new URLSearchParams(location.search).get("tv") === "1") setTimeout(() => tvMode(true), 1200);

  /* podešavanja (gustina, veličina, kontrast, pismo dolaze u R5; ovde zvuk i haptika) */
  function commands() {
    return [
      { label: "Prikaz za TV u kancelariji (brifing)", run: () => tvMode(true) },
      { label: `Zvuk klika: ${get("zvuk", "0") === "1" ? "isključi" : "uključi"}`, run: () => { set("zvuk", get("zvuk", "0") === "1" ? "0" : "1"); feel(); } },
      { label: `Vibracija na telefonu: ${get("haptika", "0") === "1" ? "isključi" : "uključi"}`, run: () => set("haptika", get("haptika", "0") === "1" ? "0" : "1") },
    ];
  }
  Object.assign(window.Ux, { celebrate, commands, tvMode, feel });
})();

/* ---------- R4: olakšice (B1 @izvori, B2 /komande, B4 grananje, B7 kontekst projekta, B8 filter, B11 istorija,
   B13 šabloni, B14 predlog dok kucaš, B16 čitanje naglas, B17 ruke zauzete, B18 red pitanja bez interneta) ---------- */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fold = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "dj");
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const toast = (m) => window.Extras?.toast?.(m);
  const role = () => window.App.role();
  const api = (p) => window.App.api(p);
  const q = $("#q"), form = $("#ask");
  const TIPOVI = { dokument: "Dokumenti", mejl: "Mejlovi", kalendar: "Kalendar", crm: "Projekti (CRM)", sastanak: "Sastanci" };

  /* opseg jednog pitanja: tip, projekat, izabrani izvori; uvek unutar onoga što uloga vidi (server to ponovo seče) */
  const sc = { tip: null, projekat: null, izvori: [], stil: null };
  const chips = document.createElement("div"); chips.className = "scope-chips"; chips.setAttribute("aria-label", "Opseg pitanja");
  q.before(chips);
  function renderChips() {
    const items = [];
    if (sc.tip) items.push(["tip", TIPOVI[sc.tip]]);
    if (sc.projekat) items.push(["projekat", sc.projekat]);
    sc.izvori.forEach((s, i) => items.push(["izvor:" + i, "@" + s.naziv]));
    if (sc.stil) items.push(["stil", { kratko: "Kratko", detaljno: "Detaljno", cinjenice: "Samo činjenice" }[sc.stil]]);
    chips.innerHTML = items.map(([k, l]) => `<span class="sc-chip"><span>${esc(l)}</span><button type="button" data-k="${esc(k)}" aria-label="Ukloni ${esc(l)}">×</button></span>`).join("");
    chips.hidden = !items.length;
    $("#btn-scope")?.classList.toggle("on", !!items.length);
  }
  chips.addEventListener("click", (e) => {
    const k = e.target.closest("button")?.dataset.k; if (!k) return;
    if (k.startsWith("izvor:")) sc.izvori.splice(+k.slice(6), 1); else sc[k] = null;
    renderChips(); q.focus();
  });
  function scope() {
    const out = {};
    if (sc.tip) out.tip = sc.tip;
    if (sc.projekat) out.projekat = sc.projekat;
    if (sc.izvori.length) out.izvori = sc.izvori.map((s) => s.doc_id);
    if (sc.stil) { out.stil = sc.stil; sc.stil = null; setTimeout(renderChips); }  // stil važi za jedno pitanje
    return out;
  }
  document.addEventListener("click", (e) => { if (e.target.closest("#roles button")) { sc.tip = sc.projekat = null; sc.izvori = []; renderChips(); srcCache = null; commonCache = null; } }, true);
  renderChips();

  /* B8 + B7: dugme sa levkom otvara izbor tipa i projekta */
  const fb = document.createElement("button"); fb.type = "button"; fb.className = "icon-btn"; fb.id = "btn-scope";
  fb.setAttribute("aria-label", "Suzi pretragu (tip izvora, projekat)"); fb.title = "Suzi pretragu";
  fb.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h12l-4.5 5.5V13L6.5 14V8.5z"/></svg>`;
  $("#btn-mic").before(fb);
  const pop = document.createElement("div"); pop.className = "scope-pop"; pop.hidden = true; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Suzi pretragu");
  form.append(pop);
  async function openPop() {
    let ps = []; try { ps = await api(`/api/projekti?uloga=${role()}`); } catch {}
    pop.innerHTML = `<p class="sp-h">Traži samo u</p><div class="sp-row">${[["", "Svemu"], ...Object.entries(TIPOVI)].map(([k, l]) => `<button type="button" data-tip="${k}" aria-pressed="${(sc.tip || "") === k}">${l}</button>`).join("")}</div>
      <p class="sp-h">Projekat</p><div class="sp-row">${[["", "Svi"], ...ps.map((p) => [p.sifra, p.sifra])].map(([k, l]) => `<button type="button" data-p="${esc(k)}" aria-pressed="${(sc.projekat || "") === k}" title="${esc(ps.find((p) => p.sifra === k)?.naziv || "")}">${esc(l)}</button>`).join("")}</div>
      <p class="sp-tip">Savet: kucaj <kbd>@</kbd> za određeni izvor ili <kbd>/</kbd> za komande.</p>`;
    pop.hidden = false; pop.querySelector("button[aria-pressed=true]")?.focus();
  }
  fb.onclick = () => (pop.hidden ? openPop() : (pop.hidden = true));
  pop.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("tip" in b.dataset) sc.tip = b.dataset.tip || null;
    if ("p" in b.dataset) sc.projekat = b.dataset.p || null;
    pop.querySelectorAll(`button[data-${"tip" in b.dataset ? "tip" : "p"}]`).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    renderChips();
  });
  document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target) && !fb.contains(e.target)) pop.hidden = true; });
  function setProject(code) { sc.projekat = code; renderChips(); document.querySelector('.tabs [data-tab="pitaj"]')?.click(); q.focus(); toast(`Pitanja se sada odnose na ${code}.`); }

  /* padajuća lista: @izvori, /komande, predlozi dok kucaš */
  const ac = document.createElement("ul"); ac.className = "ac"; ac.id = "ac"; ac.setAttribute("role", "listbox"); ac.hidden = true; form.append(ac);
  q.setAttribute("aria-controls", "ac"); q.setAttribute("aria-autocomplete", "list");
  let items = [], sel = 0, srcCache = null, commonCache = null;
  async function sources() { return (srcCache ||= api(`/api/izvori?uloga=${role()}`).catch(() => [])); }
  async function common() { return (commonCache ||= api(`/api/cesta?uloga=${role()}`).catch(() => [])); }
  const COMMANDS = () => [
    ["/novi", "Novi razgovor", () => window.Extras?.newConvo?.()],
    ["/brifing", "Idi na brifing", () => document.querySelector('.tabs [data-tab="brifing"]')?.click()],
    ["/projekti", "Idi na projekte", () => document.querySelector('.tabs [data-tab="projekti"]')?.click()],
    ["/izvori", "Idi na izvore", () => document.querySelector('.tabs [data-tab="izvori"]')?.click()],
    ["/kratko", "Sledeći odgovor kratko", () => { sc.stil = "kratko"; renderChips(); }],
    ["/detaljno", "Sledeći odgovor detaljno", () => { sc.stil = "detaljno"; renderChips(); }],
    ["/cinjenice", "Sledeći odgovor samo činjenice", () => { sc.stil = "cinjenice"; renderChips(); }],
    ...Object.entries(TIPOVI).map(([k, l]) => ["/" + k, `Traži samo u: ${l}`, () => { sc.tip = k; renderChips(); }]),
    ["/projekat", "Izaberi projekat…", () => openPop()],
    ["/istorija", "Istorija pitanja", () => openHist()],
    ["/glasno", `Čitaj odgovore naglas: ${ls.get("ux:glasno", false) ? "isključi" : "uključi"}`, () => { ls.set("ux:glasno", !ls.get("ux:glasno", false)); toast(ls.get("ux:glasno", false) ? "Odgovori se čitaju naglas." : "Čitanje naglas isključeno."); }],
    ["/ruke", "Režim „ruke zauzete“ (glas)", () => handsFree(true)],
    ["/tv", "Prikaz za TV (brifing)", () => window.Ux.tvMode?.(true)],
  ];
  async function suggest() {
    const v = q.value, at = v.lastIndexOf("@");
    if (at >= 0 && (at === 0 || /\s/.test(v[at - 1])) && !/\s{2}/.test(v.slice(at))) {
      const t = fold(v.slice(at + 1));
      const src = (await sources()).filter((s) => !sc.izvori.some((x) => x.doc_id === s.doc_id) && fold(s.naziv).includes(t)).slice(0, 7);
      return show(src.map((s) => ({ label: s.naziv, sub: TIPOVI[s.tip] || s.tip, run: () => { sc.izvori.push(s); q.value = v.slice(0, at).trimEnd(); renderChips(); } })), "Izvori koje tvoja uloga vidi");
    }
    if (v.startsWith("/")) {
      const t = fold(v);
      return show(COMMANDS().filter(([c, l]) => c.startsWith(t) || fold(l).includes(t.slice(1))).map(([c, l, run]) => ({ label: c, sub: l, run: () => { q.value = ""; run(); } })), "Komande");
    }
    if (v.trim().length >= 3) {
      const t = fold(v.trim());
      const pool = [...ls.get(`moja:${role()}`, []), ...(await common()), ...hist().map((h) => h.q)];
      const seen = new Set(), out = [];
      for (const x of pool) { const f = fold(x); if (f.includes(t) && f !== t && !seen.has(f)) { seen.add(f); out.push(x); } if (out.length >= 5) break; }
      return show(out.map((x) => ({ label: x, sub: "", run: () => { q.value = x; } })), "Česta pitanja");
    }
    show([]);
  }
  function show(list, head = "") {
    items = list; sel = 0;
    if (!list.length) { ac.hidden = true; q.setAttribute("aria-expanded", "false"); return; }
    ac.innerHTML = (head ? `<li class="ac-h" role="presentation">${esc(head)}</li>` : "") + list.map((it, i) => `<li role="option" id="ac-${i}" aria-selected="${i === 0}" data-i="${i}"><span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</li>`).join("");
    ac.hidden = false; q.setAttribute("aria-expanded", "true"); q.setAttribute("aria-activedescendant", "ac-0");
  }
  function pick(i) { const it = items[i]; show([]); if (it) { it.run(); q.focus(); } }
  let t0 = 0;
  q.addEventListener("input", () => { clearTimeout(t0); t0 = setTimeout(suggest, 90); });
  q.addEventListener("blur", () => setTimeout(() => show([]), 150));
  form.addEventListener("submit", () => show([]));
  ac.addEventListener("mousedown", (e) => { const li = e.target.closest("li[data-i]"); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
  q.addEventListener("keydown", (e) => {
    if (ac.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); e.stopImmediatePropagation();
      sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      ac.querySelectorAll("li[data-i]").forEach((li) => li.setAttribute("aria-selected", String(+li.dataset.i === sel)));
      q.setAttribute("aria-activedescendant", "ac-" + sel);
    } else if (e.key === "Tab" || (e.key === "Enter" && (q.value.startsWith("/") || q.value.includes("@")))) {
      e.preventDefault(); e.stopImmediatePropagation(); pick(sel);
    } else if (e.key === "Escape") { e.stopImmediatePropagation(); show([]); }
  }, true);

  /* B11 istorija pitanja (po ulozi, samo na ovom uređaju) */
  const hist = () => ls.get(`ux:istorija:${role()}`, []);
  function remember(qq, data) {
    const l = hist().filter((h) => h.q !== qq);
    l.unshift({ q: qq, t: Date.now(), n: data?.sources?.length || 0, ok: !!data?.answered });
    ls.set(`ux:istorija:${role()}`, l.slice(0, 150));
  }
  const hb = document.createElement("button"); hb.type = "button"; hb.className = "icon-btn"; hb.id = "btn-hist";
  hb.setAttribute("aria-label", "Istorija pitanja"); hb.title = "Istorija pitanja";
  hb.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.6h2.6M8 5v3.2l2 1.3"/></svg>`;
  $("#btn-palette").after(hb);
  const drawer = document.createElement("aside"); drawer.className = "hist"; drawer.hidden = true; drawer.setAttribute("aria-label", "Istorija pitanja");
  document.body.append(drawer);
  function group(t) {
    const d = new Date(t), now = new Date(), day = 864e5, start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return t >= start ? "Danas" : t >= start - day ? "Juče" : t >= start - 6 * day ? "Ove nedelje" : d.toLocaleDateString("sr-Latn", { month: "long", year: "numeric" });
  }
  function renderHist(filter = "") {
    const f = fold(filter), l = hist().filter((h) => fold(h.q).includes(f));
    const groups = {}; l.forEach((h) => (groups[group(h.t)] ||= []).push(h));
    drawer.querySelector(".h-list").innerHTML = Object.entries(groups).map(([g, xs]) => `<li class="h-g">${esc(g)}</li>${xs.map((h) => `<li><button type="button" data-q="${esc(h.q)}"><span>${esc(h.q)}</span><small>${esc(new Date(Number(h.t) || 0).toLocaleTimeString("sr-Latn", { hour: "2-digit", minute: "2-digit" }))} · ${h.ok ? `${Number(h.n) || 0} izvora` : "bez odgovora"}</small></button></li>`).join("")}`).join("")
      || `<li class="h-empty">${filter ? "Nema pitanja sa tim rečima." : "Još nema pitanja na ovom uređaju za ovu ulogu."}</li>`;
  }
  function openHist() {
    drawer.innerHTML = `<div class="h-top"><strong>Istorija pitanja</strong><button type="button" class="ghost small" data-close>Zatvori</button></div>
      <input type="search" class="h-q" placeholder="Traži po rečima" aria-label="Traži u istoriji"><ul class="h-list"></ul>
      <div class="h-foot"><span class="muted">Čuva se samo na ovom uređaju, po ulozi.</span><button type="button" class="ghost small" data-clear>Obriši</button></div>`;
    renderHist(); drawer.hidden = false; drawer.querySelector(".h-q").focus();
    drawer.querySelector(".h-q").oninput = (e) => renderHist(e.target.value);
  }
  hb.onclick = () => (drawer.hidden ? openHist() : (drawer.hidden = true));
  drawer.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) { drawer.hidden = true; hb.focus(); }
    if (e.target.closest("[data-clear]")) { ls.set(`ux:istorija:${role()}`, []); renderHist(); }
    const b = e.target.closest("button[data-q]");
    if (b) { drawer.hidden = true; document.querySelector('.tabs [data-tab="pitaj"]')?.click(); window.App.ask(b.dataset.q); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden) { drawer.hidden = true; hb.focus(); } });

  /* B13 šabloni po ulozi: klik upisuje pitanje i označava deo koji treba zameniti */
  const TPL = {
    teren: ["Šta mi treba za sutra na [projekat]?", "Ko je odgovoran za [zadatak]?", "Kada je sledeći pregled [čega]?"],
    kancelarija: ["Do kada treba poslati [dokument]?", "Koji mejlovi čekaju odgovor za [projekat]?", "Ko odobrava [nabavku]?"],
    uprava: ["Koji projekti kasne i zašto?", "Koliki je rizik na [projekat]?", "Šta je dogovoreno na poslednjem sastanku za [projekat]?"],
  };
  function renderTpl() {
    const box = $("#primeri"); if (!box) return;
    box.parentElement.querySelector(".tpl")?.remove();
    const l = TPL[role()] || []; if (!l.length) return;
    box.insertAdjacentHTML("afterend", `<div class="tpl"><span class="tpl-h">Šabloni</span>${l.map((t) => `<button type="button" class="chip tpl-c" data-t="${esc(t)}">${esc(t).replace(/\[([^\]]+)\]/g, "<i>$1</i>")}</button>`).join("")}</div>`);
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".tpl-c"); if (!b) return;
    q.value = b.dataset.t; q.focus();
    const m = q.value.match(/\[[^\]]+\]/); if (m) q.setSelectionRange(m.index, m.index + m[0].length);
  });
  new MutationObserver(renderTpl).observe($("#primeri"), { childList: true });
  renderTpl();

  /* B16 čitanje naglas + B4 grananje: dugmad u redu ispod odgovora */
  const synth = window.speechSynthesis;
  function speak(text, btn) {
    if (!synth) return;
    if (synth.speaking) { synth.cancel(); if (btn) btn.textContent = "Pročitaj"; return; }
    const u = new SpeechSynthesisUtterance(String(text).replace(/\[\d+\]/g, "").replace(/\s+/g, " ").trim());
    const v = synth.getVoices().find((x) => /^(sr|hr|bs)/i.test(x.lang)); if (v) u.voice = v;
    u.lang = v?.lang || "sr-RS"; u.rate = 1.02;
    u.onend = u.onerror = () => { if (btn) btn.textContent = "Pročitaj"; };
    if (btn) btn.textContent = "Zaustavi čitanje";
    synth.speak(u);
  }
  function branch(a) {
    const answers = [...document.querySelectorAll("#chat .msg-a")], i = answers.indexOf(a); if (i < 0) return;
    const drop = answers.length - 1 - i;
    if (drop > 0) history.splice(Math.max(0, history.length - drop));  // eslint-disable-line no-restricted-globals
    let n = a.nextElementSibling; while (n) { const nx = n.nextElementSibling; if (n.matches(".msg-q, .msg-a")) n.remove(); n = nx; }
    window.Extras?.onHistory?.(); q.focus(); toast("Nastavljaš razgovor od ovog odgovora.");
  }
  const prevDone = window.Ux.done;
  window.Ux.done = (a, text, data, qq) => {
    prevDone(a, text, data, qq);
    remember(qq, data);
    const row = a.querySelector(".again-row");
    if (row) {
      row.insertAdjacentHTML("beforeend", `${synth ? `<button type="button" class="ghost small ux-say">Pročitaj</button>` : ""}<button type="button" class="ghost small ux-branch" title="Obriši pitanja posle ovog i nastavi odavde">Nastavi odavde</button>`);
      row.querySelector(".ux-say")?.addEventListener("click", (e) => speak(text, e.currentTarget));
      row.querySelector(".ux-branch").addEventListener("click", () => branch(a));
    }
    if (ls.get("ux:glasno", false) || hands) speak(text);
  };

  /* B17 ruke zauzete: veliko dugme za glas, odgovori se čitaju naglas */
  let hands = false;
  const hf = document.createElement("div"); hf.className = "hands"; hf.hidden = true; hf.setAttribute("role", "dialog"); hf.setAttribute("aria-label", "Ruke zauzete");
  hf.innerHTML = `<p class="hands-h">Ruke zauzete</p><button type="button" class="hands-mic" aria-label="Govori pitanje"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/></svg></button><p class="hands-s" aria-live="polite">Dodirni i reci pitanje. Odgovor se čita naglas.</p><button type="button" class="ghost hands-x">Izađi</button>`;
  document.body.append(hf);
  function handsFree(on) {
    hands = on; hf.hidden = !on;
    if (on && $("#btn-mic").hidden) hf.querySelector(".hands-s").textContent = "Ovaj pregledač ne podržava diktiranje. Probaj Chrome ili Safari na telefonu.";
    if (!on) synth?.cancel();
  }
  hf.querySelector(".hands-x").onclick = () => handsFree(false);
  hf.querySelector(".hands-mic").onclick = () => {
    const mic = $("#btn-mic"); if (mic.hidden) return;
    synth?.cancel(); mic.click(); hf.classList.add("listening"); hf.querySelector(".hands-s").textContent = "Slušam…";
    const stop = new MutationObserver(() => {
      if (mic.getAttribute("aria-pressed") === "false") {
        stop.disconnect(); hf.classList.remove("listening");
        if (q.value.trim()) { hf.querySelector(".hands-s").textContent = `„${q.value.trim()}“`; form.requestSubmit(); } else hf.querySelector(".hands-s").textContent = "Nisam čuo pitanje. Dodirni ponovo.";
      }
    });
    stop.observe(mic, { attributes: true, attributeFilter: ["aria-pressed"] });
  };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && hands) handsFree(false); });

  /* B18 red pitanja bez interneta */
  const queueKey = "ux:red";
  const pill = document.createElement("div"); pill.className = "queue-pill"; pill.hidden = true; pill.setAttribute("role", "status"); document.body.append(pill);
  function renderQueue() { const n = ls.get(queueKey, []).length; pill.hidden = !n; pill.textContent = n ? `Bez veze · ${n} ${n === 1 ? "pitanje čeka" : "pitanja čekaju"}` : ""; }
  form.addEventListener("submit", (e) => {
    if (navigator.onLine || !q.value.trim()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    ls.set(queueKey, [...ls.get(queueKey, []), q.value.trim()]); q.value = ""; renderQueue();
    toast("Nema veze. Pitanje je sačuvano i šalje se čim se veza vrati.");
  }, true);
  async function drain() {
    let l = ls.get(queueKey, []);
    while (l.length && navigator.onLine) {
      const next = l[0];
      while (window.App.isBusy()) await new Promise((r) => setTimeout(r, 300));
      document.querySelector('.tabs [data-tab="pitaj"]')?.click();
      await window.App.ask(next);
      l = ls.get(queueKey, []).slice(1); ls.set(queueKey, l); renderQueue();
    }
  }
  addEventListener("online", () => { toast("Veza je tu. Šaljem sačuvana pitanja."); drain(); });
  renderQueue(); if (navigator.onLine) setTimeout(drain, 1500);

  /* B7: "Pitaj o ovom projektu" u detalju projekta */
  new MutationObserver(() => {
    const body = $("#proj-body"), h = body?.querySelector("h2"), back = body?.querySelector(".back");
    if (!h || !back || body.querySelector(".ask-proj")) return;
    const code = h.textContent.match(/P-\d{3}/)?.[0]; if (!code) return;
    back.insertAdjacentHTML("afterend", `<button type="button" class="small ask-proj">Pitaj o ${esc(code)}</button>`);
    body.querySelector(".ask-proj").onclick = () => setProject(code);
  }).observe($("#projekti"), { childList: true, subtree: true });

  const prevCmds = window.Ux.commands;
  Object.assign(window.Ux, {
    scope, setProject, handsFree, openHist,
    commands: () => [...(prevCmds?.() || []), { label: "Istorija pitanja", run: openHist }, { label: "Ruke zauzete (glas)", run: () => handsFree(true) }],
  });
})();

/* ---------- R5: tim i prilagođavanje (B20 ispravka vlasniku, B22 pitaj kolegu, B24 obaveštenja o praćenim temama,
   B25 veličina i gustina, B26 visok kontrast, B27 ćirilica, B28 uvoz/izvoz, B29 prevlačenje bilo gde, B30 status) ---------- */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const toast = (m) => window.Extras?.toast?.(m);
  const role = () => window.App.role();
  const root = document.documentElement;

  /* B25 + B26: veličina slova, gustina, visok kontrast (čuva se na uređaju) */
  const SIZES = { manja: "15px", normalna: "", veca: "18px", najveca: "20px" };
  function applyPrefs() {
    const size = ls.get("ux:velicina", "normalna");
    if (SIZES[size]) root.style.setProperty("font-size", SIZES[size]); else root.style.removeProperty("font-size");
    root.dataset.gustina = ls.get("ux:gustina", "udobno");
    root.classList.toggle("contrast", ls.get("ux:kontrast", false));
  }
  applyPrefs();

  /* B27 ćirilica: prikaz se preslovljava, a tekst u poljima, šifre (P-101), linkovi i kod ostaju latinicom */
  const L2C = { lj: "љ", nj: "њ", dž: "џ", Lj: "Љ", Nj: "Њ", Dž: "Џ", LJ: "Љ", NJ: "Њ", DŽ: "Џ" };
  const ONE = { a: "а", b: "б", v: "в", g: "г", d: "д", đ: "ђ", e: "е", ž: "ж", z: "з", i: "и", j: "ј", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", r: "р", s: "с", t: "т", ć: "ћ", u: "у", f: "ф", h: "х", c: "ц", č: "ч", š: "ш" };
  Object.entries({ ...ONE }).forEach(([k, v]) => (ONE[k.toUpperCase()] = v.toUpperCase()));
  const KEEP = /(P-\d{3}|https?:\/\/\S+|\S+@\S+\.\S+|\b[A-Z]{2,}\b|\.(pdf|ics|json|md|txt)\b|\b[A-Za-z]+\d+\w*)/g;
  function cyr(text) {
    return text.split(KEEP).map((part, i) => (i % 2 === 1 || !part ? part : part.replace(/(lj|nj|dž|Lj|Nj|Dž|LJ|NJ|DŽ)|([a-zA-ZčćžšđČĆŽŠĐ])/g, (m, dg, ch) => (dg ? L2C[dg] : ONE[ch] ?? ch)))).join("");
  }
  const original = new WeakMap(), SKIP = "script,style,textarea,input,code,kbd,pre,svg,.mono,[data-latin]";
  function walk(node) {
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (!t.nodeValue.trim() || t.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let t; while ((t = w.nextNode())) { if (!original.has(t)) original.set(t, t.nodeValue); const c = cyr(original.get(t)); if (t.nodeValue !== c) t.nodeValue = c; }
    node.querySelectorAll?.("[placeholder],[aria-label],[title]").forEach((el) => ["placeholder", "aria-label", "title"].forEach((a) => {
      const v = el.getAttribute(a); if (!v) return; const k = "data-lat-" + a;
      if (!el.hasAttribute(k)) el.setAttribute(k, v); el.setAttribute(a, cyr(el.getAttribute(k)));
    }));
  }
  let cyrObs = null;
  function setScript(c) {
    ls.set("ux:pismo", c ? "cir" : "lat"); root.lang = c ? "sr-Cyrl" : "sr-Latn";
    if (c) {
      walk(document.body);
      cyrObs ||= new MutationObserver((ms) => { cyrObs.disconnect(); ms.forEach((m) => m.type === "characterData" ? (original.set(m.target, m.target.nodeValue), walk(m.target.parentElement || document.body)) : m.addedNodes.forEach((n) => n.nodeType === 1 ? walk(n) : n.nodeType === 3 && n.parentElement && walk(n.parentElement))); cyrObs.observe(document.body, { childList: true, subtree: true, characterData: true }); });
      cyrObs.observe(document.body, { childList: true, subtree: true, characterData: true });
    } else {
      cyrObs?.disconnect(); cyrObs = null;
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let t;
      while ((t = w.nextNode())) if (original.has(t)) t.nodeValue = original.get(t);
      document.querySelectorAll("[data-lat-placeholder],[data-lat-aria-label],[data-lat-title]").forEach((el) => ["placeholder", "aria-label", "title"].forEach((a) => { const k = "data-lat-" + a; if (el.hasAttribute(k)) { el.setAttribute(a, el.getAttribute(k)); el.removeAttribute(k); } }));
    }
  }
  if (ls.get("ux:pismo", "lat") === "cir") setTimeout(() => setScript(true), 300);

  /* B28 uvoz/izvoz: lična podešavanja, sačuvana i praćena pitanja, istorija i trenutni razgovor */
  const KEYS = /^(ux:|moja:|prati:|tema$)/;
  function exportData() {
    const store = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (KEYS.test(k)) store[k] = localStorage.getItem(k); }
    const chat = [...document.querySelectorAll("#chat .msg-q, #chat .msg-a")].map((m) => ({ ko: m.matches(".msg-q") ? "pitanje" : "odgovor", tekst: (m.querySelector(".text") || m).innerText.trim().slice(0, 6000) }));
    const blob = new Blob([JSON.stringify({ app: "mozak-firme", verzija: 1, izvezeno: new Date().toISOString(), uloga: role(), podesavanja: store, razgovor: chat }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `mozak-firme-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  /* uvoz prima samo poznate ključeve i proverava oblik vrednosti; red pitanja (ux:red) i praćene teme se ne uvoze,
     da tuđi fajl ne može sam da pošalje pitanja ni da ubaci HTML */
  const ENUMS = { "ux:velicina": ["manja", "normalna", "veca", "najveca"], "ux:gustina": ["udobno", "kompaktno"], "ux:pismo": ["lat", "cir"] };
  function sanitize(k, raw) {
    let v; try { v = JSON.parse(raw); } catch { v = raw; }
    if (ENUMS[k]) return ENUMS[k].includes(v) ? JSON.stringify(v) : null;
    if (k === "ux:kontrast" || k === "ux:glasno") return typeof v === "boolean" ? JSON.stringify(v) : null;
    if (k === "ux:zvuk" || k === "ux:haptika") return raw === "1" || raw === "0" ? raw : null;
    if (/^moja:(uprava|kancelarija|teren)$/.test(k)) return Array.isArray(v) ? JSON.stringify(v.filter((x) => typeof x === "string").map((x) => x.slice(0, 1000)).slice(0, 50)) : null;
    if (/^ux:istorija:(uprava|kancelarija|teren)$/.test(k)) return Array.isArray(v) ? JSON.stringify(v.filter((h) => h && typeof h.q === "string").slice(0, 150)
      .map((h) => ({ q: h.q.slice(0, 1000), t: Number(h.t) || 0, n: Math.max(0, Math.min(99, Number(h.n) || 0)), ok: h.ok === true }))) : null;
    return null;
  }
  function importData(file) {
    if (file.size > 2e6) return toast("Fajl je prevelik (najviše 2 MB).");
    file.text().then((t) => {
      let d; try { d = JSON.parse(t); } catch { return toast("To nije ispravan izvoz Mozga firme."); }
      if (d?.app !== "mozak-firme" || typeof d.podesavanja !== "object") return toast("To nije ispravan izvoz Mozga firme.");
      let n = 0;
      for (const [k, v] of Object.entries(d.podesavanja)) {
        const clean = typeof v === "string" && v.length < 200000 ? sanitize(k, v) : null;
        if (clean !== null) { try { localStorage.setItem(k, clean); n++; } catch {} }
      }
      applyPrefs(); toast(`Uvezeno ${n} podešavanja. Osveži stranicu da se sve primeni.`);
    });
  }

  /* B30 status sistema */
  async function status() {
    const out = { ok: false, izvori: null, otisak: null, zdravlje: null };
    try { out.ok = (await fetch("/ready", { cache: "no-store" })).ok; } catch {}
    try { const i = await window.App.api("/api/info"); out.izvori = i.izvori; out.otisak = i.otisak; out.po_tipu = i.po_tipu; } catch {}
    if (role() === "uprava") try { out.zdravlje = await window.App.api("/api/zdravlje?uloga=uprava"); } catch {}
    return out;
  }
  const dot = document.createElement("button"); dot.type = "button"; dot.className = "sys-dot"; dot.setAttribute("aria-label", "Stanje sistema");
  dot.innerHTML = `<i aria-hidden="true"></i><span>sistem</span>`;
  $("#strip")?.after(dot);
  async function refreshDot() { const s = await status(); dot.classList.toggle("bad", !s.ok); dot.querySelector("span").textContent = s.ok ? "sistem radi" : "model ne odgovara"; return s; }
  refreshDot(); setInterval(() => !document.hidden && refreshDot(), 60e3);
  dot.onclick = () => openSettings("status");

  /* podešavanja: jedan dijalog za B25–B28, B30 i opcije iz R3/R4 */
  const dlg = document.createElement("dialog"); dlg.className = "settings"; dlg.setAttribute("aria-label", "Podešavanja"); document.body.append(dlg);
  const seg = (name, cur, opts) => `<div class="seg" role="radiogroup" aria-label="${esc(name)}">${opts.map(([v, l]) => `<button type="button" role="radio" data-set="${esc(name)}" data-v="${esc(v)}" aria-checked="${v === cur}">${esc(l)}</button>`).join("")}</div>`;
  async function openSettings(focus) {
    const s = await status();
    const z = s.zdravlje;
    dlg.innerHTML = `<form method="dialog" class="st-top"><strong>Podešavanja</strong><button class="ghost small" value="x">Zatvori</button></form>
      <section><h3>Prikaz</h3>
        <label>Veličina slova</label>${seg("velicina", ls.get("ux:velicina", "normalna"), [["manja", "Manja"], ["normalna", "Normalna"], ["veca", "Veća"], ["najveca", "Najveća"]])}
        <label>Gustina</label>${seg("gustina", ls.get("ux:gustina", "udobno"), [["udobno", "Udobno"], ["kompaktno", "Kompaktno"]])}
        <label>Pismo</label>${seg("pismo", ls.get("ux:pismo", "lat"), [["lat", "Latinica"], ["cir", "Ћирилица"]])}
        <label class="tg"><input type="checkbox" data-tg="kontrast" ${ls.get("ux:kontrast", false) ? "checked" : ""}> Visok kontrast (rad na suncu)</label>
      </section>
      <section><h3>Zvuk i glas</h3>
        <label class="tg"><input type="checkbox" data-tg="glasno" ${ls.get("ux:glasno", false) ? "checked" : ""}> Čitaj odgovore naglas</label>
        <label class="tg"><input type="checkbox" data-raw="ux:zvuk" ${localStorage.getItem("ux:zvuk") === "1" ? "checked" : ""}> Zvuk klika pri slanju</label>
        <label class="tg"><input type="checkbox" data-raw="ux:haptika" ${localStorage.getItem("ux:haptika") === "1" ? "checked" : ""}> Vibracija na telefonu</label>
      </section>
      <section><h3>Moji podaci na ovom uređaju</h3>
        <p class="muted">Sačuvana i praćena pitanja, istorija, podešavanja i trenutni razgovor. Ništa se ne šalje serveru.</p>
        <div class="row"><button type="button" class="small" data-act="export">Izvezi (JSON)</button><button type="button" class="ghost small" data-act="print">Sačuvaj razgovor kao PDF</button><label class="ghost small btn-like">Uvezi<input type="file" accept="application/json,.json" data-act="import" hidden></label></div>
      </section>
      <section id="st-status"><h3>Stanje sistema</h3>
        <ul class="st-list">
          <li><span>Model i pretraga</span><b class="${s.ok ? "ok" : "bad"}">${s.ok ? "radi" : "ne odgovara"}</b></li>
          <li><span>Izvori u indeksu</span><b>${s.izvori ?? "?"}</b></li>
          ${s.po_tipu ? `<li><span>Po tipu</span><b>${esc(Object.entries(s.po_tipu).map(([k, v]) => `${k} ${v}`).join(" · "))}</b></li>` : ""}
          ${z ? `<li><span>Pitanja (od pokretanja)</span><b>${esc(z.pitanja ?? z.ukupno ?? "?")}</b></li><li><span>Indeks prema korpusu</span><b>${esc(z.indeks?.uskladjen === false ? "treba osvežiti" : "usklađen")}</b></li>` : ""}
          <li><span>Verzija</span><b class="mono">${esc(s.otisak || "?")}</b></li>
        </ul>
      </section>`;
    dlg.showModal();
    if (focus === "status") dlg.querySelector("#st-status").scrollIntoView({ block: "start" });
  }
  dlg.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-set]");
    if (b) {
      b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      const k = b.dataset.set, v = b.dataset.v;
      if (k === "pismo") setScript(v === "cir"); else { ls.set("ux:" + k, v); applyPrefs(); }
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "export") exportData();
    if (act === "print") { dlg.close(); setTimeout(() => window.print(), 100); }
    if (e.target === dlg) dlg.close();  // klik na pozadinu
  });
  dlg.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.tg) { ls.set("ux:" + t.dataset.tg, t.checked); applyPrefs(); }
    if (t.dataset.raw) localStorage.setItem(t.dataset.raw, t.checked ? "1" : "0");
    if (t.dataset.act === "import" && t.files[0]) importData(t.files[0]);
  });
  const gb = document.createElement("button"); gb.type = "button"; gb.className = "icon-btn"; gb.id = "btn-settings";
  gb.setAttribute("aria-label", "Podešavanja"); gb.title = "Podešavanja";
  gb.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/></svg>`;
  $("#btn-theme").before(gb); gb.onclick = () => openSettings();

  /* B29 prevlačenje bilo gde: slika ide u čitanje sa slike, dokument u formu za dodavanje */
  const drop = document.createElement("div"); drop.className = "dropzone"; drop.hidden = true; drop.innerHTML = `<div><b>Pusti fajl</b><span>Slika: pitaj sa slike · PDF, TXT, MD: dodaj u mozak firme</span></div>`;
  document.body.append(drop);
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; depth++; drop.hidden = false; });
  addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) drop.hidden = true; });
  addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; drop.hidden = true;
    const f = e.dataTransfer.files[0]; if (!f) return;
    const put = (input) => { const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true })); };
    if (f.type.startsWith("image/")) {
      const pf = $("#photo-file"); if (!pf || $("#btn-photo").hidden) return toast("Čitanje sa slike nije dostupno u ovom pregledaču.");
      document.querySelector('.tabs [data-tab="pitaj"]')?.click(); put(pf); return;
    }
    if (!/\.(pdf|txt|md)$/i.test(f.name)) return toast("Mogu da primim sliku, PDF, TXT ili MD.");
    document.querySelector('.tabs [data-tab="izvori"]')?.click();
    setTimeout(() => {
      const form = $("#upload"); if (!form || form.hidden) return toast("Tvoja uloga ne može da dodaje dokumente.");
      put(form.querySelector('input[type="file"]'));
      const naslov = form.querySelector('[name="naslov"]'); if (naslov && !naslov.value) naslov.value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      naslov?.focus(); form.scrollIntoView({ block: "center" }); toast("Fajl je u formi. Proveri naslov i ko sme da vidi, pa dodaj.");
    }, 300);
  });

  /* B24 obaveštenje u aplikaciji kad se praćena tema promeni */
  let lastNews = 0;
  async function pollWatch() {
    if (document.hidden) return;
    await window.Extras?.refreshWatch?.();
    const n = +($("#btn-watch")?.dataset.n || 0);
    if (n > lastNews) toast(`Ima novosti u temama koje pratiš (${n}). Klikni zvonce gore desno.`);
    lastNews = n;
  }
  setInterval(pollWatch, 5 * 60e3); document.addEventListener("visibilitychange", pollWatch);

  /* B20 ispravka vlasniku dokumenta + B22 pitaj kolegu (Telegram ili mejl, šalje korisnik sam) */
  const prevDone = window.Ux.done;
  window.Ux.done = (a, text, data, qq) => {
    prevDone(a, text, data, qq);
    const row = a.querySelector(".again-row"); if (!row) return;
    const cited = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => +m[1]));
    const owners = [...new Set((data?.sources || []).filter((s) => cited.has(s.n) && s.vlasnik).map((s) => s.vlasnik))];
    const who = (data?.ko_zna || []).map((k) => (typeof k === "string" ? k : k.ime || k.osoba)).filter(Boolean);
    if (data?.pitanje_id) row.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small ux-fix">Javi ispravku${owners.length ? " vlasniku" : ""}</button>`);
    row.insertAdjacentHTML("beforeend", `<button type="button" class="ghost small ux-colleague">Pitaj kolegu</button>`);
    row.querySelector(".ux-fix")?.addEventListener("click", (e) => {
      if (a.querySelector(".fix-form")) return;
      row.insertAdjacentHTML("afterend", `<form class="fix-form"><label>Šta nije tačno ili je zastarelo?${owners.length ? ` <span class="muted">Ide vlasniku: ${esc(owners.join(", "))} (preko uprave)</span>` : ""}<textarea maxlength="400" required rows="2" placeholder="Npr. iznos je promenjen u januaru, novi je 3.500 RSD"></textarea></label><div class="row"><button type="submit" class="small">Pošalji ispravku</button><button type="button" class="ghost small" data-x>Otkaži</button></div></form>`);
      const f = a.querySelector(".fix-form"); f.querySelector("textarea").focus();
      f.querySelector("[data-x]").onclick = () => f.remove();
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const note = (owners.length ? `[za: ${owners.join(", ")}] ` : "") + f.querySelector("textarea").value.trim();
        try { await window.App.api(`/api/ocena/${encodeURIComponent(data.pitanje_id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ocena: -1, komentar: note.slice(0, 500) }) }); f.outerHTML = `<p class="fix-ok muted">Ispravka je poslata. Uprava je vidi u „Praznine u znanju“ i prosleđuje vlasniku.</p>`; }
        catch (err) { toast(err.message); }
      };
    });
    row.querySelector(".ux-colleague").addEventListener("click", (e) => {
      const name = who[0] || "";
      const msg = `${name ? name + ", " : ""}imam pitanje: ${qq}\n\nMozak firme kaže: ${text.replace(/\[\d+\]/g, "").trim().slice(0, 500)}\n\nDa li je ovo tačno?`;
      const tg = `https://t.me/share/url?url=${encodeURIComponent(location.origin)}&text=${encodeURIComponent(msg)}`;
      const mail = `mailto:?subject=${encodeURIComponent("Pitanje: " + qq.slice(0, 80))}&body=${encodeURIComponent(msg)}`;
      const box = document.createElement("div"); box.className = "colleague";
      box.innerHTML = `<span class="muted">${name ? `Najviše zna: <b>${esc(name)}</b>. ` : ""}Poruka se otvara u tvojoj aplikaciji, ništa se ne šalje samo.</span><a class="small btn-like" href="${esc(tg)}" target="_blank" rel="noopener">Telegram</a><a class="ghost small btn-like" href="${esc(mail)}">Mejl</a>`;
      e.currentTarget.replaceWith(box);
    });
  };

  const prevCmds = window.Ux.commands;
  Object.assign(window.Ux, {
    openSettings, setScript, cyr,
    commands: () => [...(prevCmds?.() || []), { label: "Podešavanja", run: () => openSettings() }, { label: "Stanje sistema", run: () => openSettings("status") },
      { label: `Pismo: ${ls.get("ux:pismo", "lat") === "cir" ? "latinica" : "ћирилица"}`, run: () => setScript(ls.get("ux:pismo", "lat") !== "cir") }],
  });
})();
