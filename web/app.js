const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const TIP = { dokument: "Dokument", mejl: "Mejl", kalendar: "Kalendar", crm: "CRM", sastanak: "Sastanak" };
const PRIMERI = {
  teren: ["Ko odobrava nabavku od 200.000 dinara?", "Kada je betoniranje ploče 4. sprata?", "Do kada prijavljujem povredu?", "Koja je neto plata poslovođe?"],
  kancelarija: ["Šta je Ana iz Tri Lista pitala za ponudu?", "Do kada važe stare cene armature?", "Koliko traje garancija na krov?"],
  uprava: ["Kolika je ugovorna kazna za krov škole?", "Šta smo odlučili na sastanku uprave?", "Koja je neto plata poslovođe?"],
};
const PRIMER_SASTANKA = `Prisutni: Dragan Mitić, Stefan Ilić, Jelena Pavlović
Dragan: Stefane, gde smo sa krovom škole u Surčinu?
Stefan: Stari crep je skinut sa cele severne strane, sutra krećemo sa letvama. Ali fali nam oko 300 komada crepa, Krovni Centar je poslao manje nego što smo poručili.
Jelena: Javiću im danas i tražiću da dopune do petka 6. novembra.
Dragan: Dobro. Ekipa sa Zemuna dolazi u ponedeljak na tri dana, to smo dogovorili sa Nikolom. Stefane, ti im pripremi skelu na južnoj strani.
Stefan: Može. I treba nam još jedan kontejner za šut, ovaj je pun.
Dragan: Jelena, poruči kontejner, to ide do 50 hiljada pa ne treba moje odobrenje.`;

let role = localGet("uloga") || "teren";
let history = [];
let busy = false;

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) {
    let msg = `Greška ${r.status}`;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : msg; } catch {}
    throw new Error(msg);
  }
  return r.json();
}

/* ---------- roles & tabs ---------- */
async function init() {
  const info = await api("/api/info");
  $("#firma").textContent = info.firma;
  const d = new Date(info.danas + "T12:00:00");
  $("#danas").textContent = "Danas: " + d.toLocaleDateString("sr-Latn-RS", { weekday: "long", day: "numeric", month: "long" });
  const box = $("#roles");
  for (const [key, label] of Object.entries(info.uloge)) {
    const b = document.createElement("button");
    b.type = "button"; b.role = "radio"; b.dataset.role = key; b.textContent = label;
    b.onclick = () => setRole(key);
    box.append(b);
  }
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  setRole(role);
}

function setRole(r) {
  role = r; localSet("uloga", r); history = [];
  document.querySelectorAll("#roles button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
  $("#chat").querySelectorAll(".msg-q,.msg-a").forEach((n) => n.remove());
  $("#empty").hidden = false;
  $("#primeri").innerHTML = PRIMERI[r].map((p) => `<button type="button">${esc(p)}</button>`).join("");
  $("#primeri").querySelectorAll("button").forEach((b) => (b.onclick = () => ask(b.textContent)));
  loadSources();
  if (!$("#brifing").hidden) loadBrief();
}

function setTab(t) {
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== t));
  if (t === "brifing") loadBrief();
  if (t === "pitaj") $("#q").focus();
}

/* ---------- ask ---------- */
$("#ask").onsubmit = (e) => { e.preventDefault(); const q = $("#q").value.trim(); if (q) ask(q); };

async function ask(q) {
  if (busy) return;
  busy = true; $("#ask button").disabled = true; $("#q").value = ""; $("#empty").hidden = true;
  const chat = $("#chat");
  chat.insertAdjacentHTML("beforeend", `<div class="msg-q">${esc(q)}</div>`);
  const a = document.createElement("div");
  a.className = "msg-a"; a.innerHTML = `<div class="text">…</div>`;
  chat.append(a); a.scrollIntoView({ block: "end", behavior: "smooth" });
  let text = "";
  try {
    const r = await fetch("/api/pitaj", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pitanje: q, uloga: role, istorija: history }) });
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
        if (ev === "token") { text += data; $(".text", a).textContent = text; }
        else if (ev === "done") renderAnswer(a, text, data, q);
        else if (ev === "error") throw new Error(data);
      }
    }
  } catch (err) {
    $(".text", a).innerHTML = `<span class="error">Model trenutno ne odgovara (${esc(err.message)}). Proveri da li radi Ollama.</span>`;
  } finally {
    busy = false; $("#ask button").disabled = false; $("#q").focus();
  }
}

function renderAnswer(el, text, done, q) {
  if (!done.answered) {
    el.classList.add("refused");
    $(".text", el).textContent = text + " Tvoja uloga možda nema pristup tom podatku, ili ga firma nigde nije zapisala.";
    return;
  }
  history = [...history, { q, a: text }].slice(-3);
  const v = done.verification || {};
  const weak = new Set(v.invalid_citations || []);
  (v.checks || []).forEach((c) => { if (!c.supported) c.cites.forEach((n) => weak.add(n)); });
  const html = esc(text).replace(/\[(\d+)\]/g, (_, n) => `<button type="button" class="cite${weak.has(+n) ? " weak" : ""}" data-n="${n}" aria-label="Izvor ${n}">${n}</button>`);
  $(".text", el).innerHTML = html;
  const ok = v.checked > 0 && !v.unsupported && !(v.invalid_citations || []).length;
  el.insertAdjacentHTML("beforeend", `<span class="badge ${ok ? "ok" : "warn"}">${ok ? "Citati provereni u izvorima" : "Neki citat nije potvrđen, proveri izvor"}</span>`);
  (done.noviji_izvori || []).forEach((n) => el.insertAdjacentHTML("beforeend",
    `<p class="fresh">Postoji noviji izvor: <button type="button" class="cite" data-n="${n.n}">${n.n}</button> ${esc(n.doc)}. Proveri da li menja odgovor.</p>`));
  if ((done.zastareli_izvori || []).length) {
    const s0 = done.sources.find((s) => s.n === done.zastareli_izvori[0]);
    el.insertAdjacentHTML("beforeend", `<p class="fresh">Izvor „${esc(s0.doc)}“ je trebalo proveriti do ${esc(s0.proveriti_do)}${s0.vlasnik ? ` (vlasnik: ${esc(s0.vlasnik)})` : ""}. Podatak je možda zastareo.</p>`);
  }
  const srcs = document.createElement("div");
  srcs.className = "srcs";
  srcs.innerHTML = done.sources.map((s) => `
    <details class="src" data-n="${s.n}">
      <summary><span class="n">[${s.n}]</span><span class="t">${esc(TIP[s.tip] || s.tip || "")}</span><span>${esc(s.doc)}</span>${s.datum ? `<span class="d">${esc(s.datum)}</span>` : ""}${s.zastarelo ? `<span class="t stale">zastarelo</span>` : ""}</summary>
      <p>${esc(s.text)}</p>
    </details>`).join("");
  el.append(srcs);
  el.querySelectorAll(".cite").forEach((b) => (b.onclick = () => {
    const d = srcs.querySelector(`.src[data-n="${b.dataset.n}"]`);
    if (!d) return;
    d.open = true; d.classList.remove("flash"); void d.offsetWidth; d.classList.add("flash");
    d.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }));
}

/* ---------- briefing ---------- */
async function loadBrief() {
  const box = $("#brifing-body");
  box.innerHTML = `<p class="muted">Sastavljam brifing…</p>`;
  try {
    const b = await api(`/api/brifing?uloga=${role}`);
    const mailTask = Object.fromEntries(b.veze.map((v) => [v.mejl, v.zadatak]));
    const day = (d) => (d === b.datum ? "Danas" : "Sutra");
    box.innerHTML = `
      <h2>Prvo ovo</h2>
      <div class="focus"><ol>${b.prioriteti.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
        <div class="by">${b.prioriteti_izvor === "model" ? "Model je preformulisao stavke iz podataka ispod." : "Redosled po pravilima: prvo ono što kasni, pa današnji rokovi, pa mejlovi bez odgovora."}</div></div>
      <h2>Rokovi i zadaci</h2>
      <div class="list">${b.zadaci.map((t) => `
        <div class="item"><span class="tag ${t.stanje}">${t.stanje}</span><span>${esc(t.opis)}</span>
          <span class="meta">${esc(t.projekat)} · ${esc(t.odgovoran)} · rok ${esc(t.rok)}</span></div>`).join("") || `<p class="muted">Nema otvorenih rokova.</p>`}</div>
      <h2>Kalendar</h2>
      <div class="list">${b.dogadjaji.map((e) => `
        <div class="item"><span class="when">${day(e.datum)} ${esc(e.od)}</span><span>${esc(e.naslov)}</span>
          <span class="meta">${esc(e.mesto)} · ${esc(e.ucesnici.join(", "))}</span></div>`).join("") || `<p class="muted">Nema događaja.</p>`}</div>
      <h2>Mejlovi koji čekaju odgovor</h2>
      <div class="list">${b.mejlovi.map((m) => `
        <div class="item"><span class="when">${esc(m.datum.slice(5, 10).split("-").reverse().join(".") + ".")}</span><span><strong>${esc(m.naslov)}</strong> · ${esc(m.od.split("<")[0])}</span>
          <span class="meta">${esc(m.telo)}</span>
          ${mailTask[m.id] ? `<span class="link">Povezano sa zadatkom: ${esc(mailTask[m.id])}</span>` : ""}</div>`).join("") || `<p class="muted">Sve je odgovoreno.</p>`}</div>`;
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

/* ---------- meetings ---------- */
$("#primer-sastanka").onclick = () => { $("#tr").value = PRIMER_SASTANKA; };
$("#meet").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("#meet-btn"), out = $("#meet-out");
  const pristup = [...document.querySelectorAll('input[name="pristup"]:checked')].map((i) => i.value);
  btn.disabled = true; btn.textContent = "Model piše zapisnik…"; out.innerHTML = "";
  try {
    const n = await api("/api/sastanak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transkript: $("#tr").value, pristup }) });
    out.innerHTML = `<article class="note">
      <h3>${esc(n.naslov)}</h3><div class="muted">${esc(n.datum)}${n.projekat ? " · projekat " + esc(n.projekat) : ""}</div>
      <h4>Rezime</h4><p>${esc(n.rezime)}</p>
      ${n.odluke.length ? `<h4>Odluke</h4><ul>${n.odluke.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
      ${n.zadaci.length ? `<h4>Zadaci</h4><ul>${n.zadaci.map((z) => `<li><strong>${esc(z.ko)}</strong>: ${esc(z.sta)}${z.rok ? ` (rok ${esc(z.rok)})` : ""}</li>`).join("")}</ul>` : ""}
      <div class="saved">Zavedeno u sastanci/${esc(n.fajl)} i odmah dostupno za pitanja (vide: ${esc(n.pristup.join(", "))}).</div>
    </article>`;
    loadSources();
  } catch (err) {
    out.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false; btn.textContent = "Napravi zapisnik i zavedi";
  }
};

/* ---------- sources ---------- */
async function loadSources() {
  const [mine, info] = await Promise.all([api(`/api/izvori?uloga=${role}`), api("/api/info")]);
  $("#izvori-broj").textContent = `${mine.length}/${info.izvori}`;
  $("#izvori-info").textContent = `Ova uloga vidi ${mine.length} od ${info.izvori} izvora. Ostali se ne pretražuju i ne mogu da se pojave u odgovoru.`;
  const groups = {};
  mine.forEach((s) => (groups[s.tip] ||= []).push(s));
  $("#izvori-list").innerHTML = Object.entries(groups).map(([tip, list]) => `
    <div><h3>${esc(TIP[tip] || tip)} (${list.length})</h3><ul>${list.map((s) => `<li>${esc(s.naziv)}<span>${esc(s.projekat || "")}</span></li>`).join("")}</ul></div>`).join("");
}

init().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<p class="error" style="padding:16px">Server ne radi: ${esc(e.message)}</p>`); });
