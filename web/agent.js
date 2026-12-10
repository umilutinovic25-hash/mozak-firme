/* Asistent u ćošku: na svakom ekranu osim „Pitaj“ (tamo je polje za pitanje isti asistent).
   Pita isti /api/pitaj kao glavni razgovor, sa ulogom i pristupom korisnika; odgovor nosi citate i izvore,
   a izvor se otvara u bočnom panelu. Razgovor u ćošku ima sopstvenu istoriju (poslednja 3 pitanja). */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ss = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch {} } };
  const IC = {
    agent: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 17.5h20"/><path d="M4.5 17.5v-1.5a7.5 7.5 0 0 1 15 0v1.5"/><path d="M12 8.5v4.5"/><path d="M8.6 9.4l.9 3.6M15.4 9.4l-.9 3.6"/></svg>`,
    close: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>`,
    reset: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v3h3"/></svg>`,
    send: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg>`,
    mic: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5V15"/></svg>`,
  };
  // poruka u oblačiću zavisi od ekrana; predlozi su primeri za ulogu (isti kao na „Pitaj“)
  const BY_TAB = {
    brifing: { nudge: "Nešto iz brifinga nije jasno? Pitaj me." },
    sastanak: { nudge: "Treba ti nešto sa ranijih sastanaka?" },
    projekti: { nudge: "Pitaj me bilo šta o projektima." },
    izvori: { nudge: "Tražiš nešto u dokumentima?" },
    uvod: { nudge: "Nov si? Pitaj me šta god te zanima." },
    provera: { nudge: "Proveravaš tekst? Mogu da nađem izvor." },
  };
  const DEFAULT = { nudge: "Pitaj me bilo šta što firma zna." };
  const GREETING = "Ja sam asistent firme. Odgovaram samo iz izvora koje tvoja uloga sme da vidi, uz citat.";

  const root = document.createElement("div");
  root.className = "agent"; root.id = "agent";
  root.innerHTML = `
    <section class="agent-panel" id="agent-panel" role="dialog" aria-label="Asistent firme" hidden>
      <header class="agent-head">
        <span class="agent-ava" aria-hidden="true">${IC.agent}</span>
        <div class="agent-title"><strong>Asistent</strong><small id="agent-sub">pretražuje izvore firme</small></div>
        <button type="button" class="agent-ic" id="agent-reset" aria-label="Novi razgovor" title="Novi razgovor">${IC.reset}</button>
        <button type="button" class="agent-ic" id="agent-close" aria-label="Zatvori asistenta" title="Zatvori">${IC.close}</button>
      </header>
      <div class="agent-body" id="agent-body" aria-live="polite"></div>
      <form class="agent-form" id="agent-form">
        <input id="agent-q" autocomplete="off" maxlength="1000" placeholder="Pretraži ili pitaj…" aria-label="Pitanje za asistenta">
        <button type="button" class="agent-ic" id="agent-mic" aria-label="Pitaj glasom" title="Pitaj glasom" hidden>${IC.mic}</button>
        <button type="submit" class="agent-send" aria-label="Pošalji pitanje">${IC.send}</button>
      </form>
    </section>
    <div class="agent-nudge" id="agent-nudge" hidden>
      <button type="button" class="agent-nudge-t" id="agent-nudge-t"></button>
      <button type="button" class="agent-ic" id="agent-nudge-x" aria-label="Sakrij poruku">${IC.close}</button>
    </div>
    <button type="button" class="agent-fab" id="agent-fab" aria-label="Otvori asistenta" aria-expanded="false" aria-controls="agent-panel">${IC.agent}</button>`;
  document.body.append(root);

  const panel = $("#agent-panel"), body = $("#agent-body"), fab = $("#agent-fab"), nudge = $("#agent-nudge"), input = $("#agent-q");
  let history = [], busy = false, ctl = null, tab = "pitaj";

  const ctx = () => BY_TAB[tab] || DEFAULT;
  function greet() {
    const qs = (window.App?.primeri?.() || []).slice(0, 3);
    body.innerHTML = `<div class="agent-msg a"><p>${esc(GREETING)}</p></div>
      <div class="agent-chips">${qs.map((q) => `<button type="button">${esc(q)}</button>`).join("")}</div>`;
    body.querySelectorAll(".agent-chips button").forEach((b) => (b.onclick = () => ask(b.textContent)));
  }

  function setOpen(open) {
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    fab.setAttribute("aria-label", open ? "Zatvori asistenta" : "Otvori asistenta");
    root.classList.toggle("open", open);
    if (open) { nudge.hidden = true; if (!body.children.length) greet(); input.focus(); }
    else if (document.activeElement && root.contains(document.activeElement)) fab.focus();
  }
  fab.onclick = () => setOpen(panel.hidden);
  $("#agent-close").onclick = () => setOpen(false);
  // novi razgovor: prekida odgovor u toku; zahtev koji je prekinut ne dira stanje novog razgovora
  let gen = 0;
  function reset() { gen++; ctl?.abort(); ctl = null; busy = false; history = []; body.innerHTML = ""; if (!panel.hidden) greet(); }
  $("#agent-reset").onclick = () => { reset(); input.focus(); };
  $("#agent-nudge-t").onclick = () => setOpen(true);
  $("#agent-nudge-x").onclick = () => { nudge.hidden = true; ss.set("agent:nudge", "0"); };
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } });
  $("#agent-form").onsubmit = (e) => { e.preventDefault(); const q = input.value.trim(); if (q) ask(q); };

  // glas: isti Web Speech API kao polje „Pitaj“; dugme se ne prikazuje gde ga pregledač nema
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const mic = $("#agent-mic"); mic.hidden = false;
    mic.onclick = () => {
      const r = new SR(); r.lang = "sr-RS"; r.interimResults = false;
      mic.classList.add("rec");
      r.onresult = (e) => { const t = e.results[0][0].transcript.trim(); if (t) ask(t); };
      r.onend = () => mic.classList.remove("rec");
      try { r.start(); } catch { mic.classList.remove("rec"); }
    };
  }

  // [3] i [3, 4] postaju oznake citata; lista izvora prikazuje citirane (sve, ako model nije citirao)
  const CITE = /\[(\d+(?:\s*[,;]\s*\d+)*)\]/g;
  const cited = (text) => new Set([...text.matchAll(CITE)].flatMap((m) => m[1].split(/[,;]/).map((n) => +n.trim())));
  function sourcesHtml(done, text) {
    const seen = new Map(), use = cited(text);
    (done.sources || []).filter((s) => !use.size || use.has(s.n)).forEach((s) => { if (!seen.has(s.doc_id)) seen.set(s.doc_id, { ...s, ns: [s.n] }); else seen.get(s.doc_id).ns.push(s.n); });
    return [...seen.values()].map((s) => `<li><button type="button" data-src="${esc(s.doc_id)}"><span class="n">${s.ns.map((n) => `[${n}]`).join(" ")}</span><span class="nm">${esc(s.doc)}</span></button></li>`).join("");
  }

  async function ask(q) {
    if (busy) return;
    busy = true; input.value = "";
    const my = ++gen;
    body.querySelector(".agent-chips")?.remove();
    body.insertAdjacentHTML("beforeend", `<div class="agent-msg q"><p>${esc(q)}</p></div>`);
    const a = document.createElement("div");
    a.className = "agent-msg a"; a.innerHTML = `<p class="agent-wait">Tražim u izvorima…</p>`;
    body.append(a); body.scrollTop = body.scrollHeight;
    let text = "";
    ctl = new AbortController();
    try {
      const role = window.App?.role?.();
      const r = await fetch("/api/pitaj", (window.App?.authed || ((o) => o))({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pitanje: q, uloga: role, istorija: history }), signal: ctl.signal }));
      if (!r.ok) throw new Error(`Greška ${r.status}`);
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1], data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "null");
          if (ev === "token") { text += data; a.innerHTML = `<p>${esc(text)}</p>`; body.scrollTop = body.scrollHeight; }
          else if (ev === "done") { if (my === gen) render(a, text, data, q); }
          else if (ev === "error") throw new Error(data);
        }
      }
    } catch (err) {
      if (err.name !== "AbortError") a.innerHTML = `<p class="error">Model trenutno ne odgovara (${esc(err.message)}).</p>`;
    } finally {
      if (my !== gen) return;  // prekinut resetom ili promenom uloge
      busy = false; ctl = null; body.scrollTop = body.scrollHeight;
      if (!panel.hidden) input.focus();
    }
  }

  function render(a, text, done, q) {
    if (!done.answered) {
      a.classList.add("refused");
      a.innerHTML = `<p>${esc(text)} Tvoja uloga možda nema pristup tom podatku, ili ga firma nije zapisala.</p>`;
      return;
    }
    history = [...history, { q, a: text }].slice(-3);
    a.innerHTML = `<p>${esc(text).replace(CITE, (_, ns) => ns.split(/[,;]/).map((n) => `<span class="cite">${n.trim()}</span>`).join(""))}</p>
      <ul class="agent-srcs">${sourcesHtml(done, text)}</ul>
      <button type="button" class="agent-more">Otvori u Pitaj</button>`;
    a.querySelectorAll("[data-src]").forEach((b) => (b.onclick = () => window.Extras?.openSource?.(b.dataset.src, b)));
    $(".agent-more", a).onclick = () => { setOpen(false); window.App?.setTab?.("pitaj", false); window.App?.ask?.(q); };
  }

  // prati karticu: na „Pitaj“ se ćošak sklanja, na ostalim se oblačić prilagođava ekranu
  function onTab() {
    tab = $('.tabs [aria-selected="true"]')?.dataset.tab || "pitaj";
    const away = tab === "pitaj";
    root.hidden = away;
    if (away) { setOpen(false); return; }
    $("#agent-sub").textContent = "pretražuje izvore firme";
    $("#agent-nudge-t").textContent = ctx().nudge;
    if (panel.hidden && ss.get("agent:nudge") !== "0") nudge.hidden = false;
    if (!panel.hidden && body.querySelector(".agent-chips")) greet();
  }
  const tabs = $(".tabs");
  if (tabs) new MutationObserver(onTab).observe(tabs, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
  onTab();
  window.Agent = { reset, open: () => setOpen(true), close: () => setOpen(false), ask: (q) => { setOpen(true); ask(q); } };
})();
