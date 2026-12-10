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
