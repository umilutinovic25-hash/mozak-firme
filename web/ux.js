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
      cur = el; el.dataset.tip = el.getAttribute("title"); el.removeAttribute("title");
      tip.textContent = el.dataset.tip; tip.hidden = false;
      const r = el.getBoundingClientRect();
      tip.style.left = Math.min(innerWidth - 12, Math.max(12, r.left + r.width / 2)) + "px"; tip.style.top = (r.bottom + 8) + "px";
    });
    document.addEventListener("pointerout", (e) => {
      if (!cur || cur.contains(e.relatedTarget)) return;
      cur.setAttribute("title", cur.dataset.tip); delete cur.dataset.tip; cur = null; tip.hidden = true;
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
