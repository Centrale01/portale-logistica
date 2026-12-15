// Portale pubblico: disponibilità, prenotazione, gestione prenotazione
(() => {
  const { api, esc, addDays, wd, fmtShort, fmtLong, fmtNum, endTime, monday, toast, download, ics, truckFields, readTrucks, OP_LABEL, STATUS_LABEL, STATUS_CLASS } = CDL;
  const $ = (s, r = document) => r.querySelector(s);

  const state = { cfg: null, weekStart: null, days: [], selected: null };

  // ---- menu mobile
  $(".nav-toggle").addEventListener("click", (e) => {
    const open = $("#nav").classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", open);
  });
  document.querySelectorAll("#nav a").forEach((a) => a.addEventListener("click", () => $("#nav").classList.remove("open")));
  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  $("#year").textContent = new Date().getFullYear();

  // ---- avvio
  async function init() {
    try {
      state.cfg = await api("/config");
    } catch (e) {
      $("#boardWrap").innerHTML = `<div class="board-empty">Impossibile caricare il portale: ${esc(e.message)}</div>`;
      return;
    }
    const c = state.cfg;
    $("#factHours").textContent = `${c.slotStart}–${c.slotEnd}`;
    $("#factDocks").textContent = c.docks;
    $("#factSlot").textContent = c.slotMinutes >= 60 && c.slotMinutes % 60 === 0 ? `${c.slotMinutes / 60} ${c.slotMinutes === 60 ? "ora" : "ore"}` : `${c.slotMinutes} min`;
    $("#factNotice").textContent = c.minNoticeHours ? `${c.minNoticeHours} h` : "Nessuno";
    if (c.announcement) { $("#announceText").textContent = c.announcement; $("#announce").classList.remove("hidden"); }
    $("#sitesList").innerHTML = c.sites.map((s) => `<option value="${esc(s)}">`).join("");
    const contacts = [`Ufficio Logistica e Trasporti`];
    if (c.contactPhone) contacts.push(`Tel. <a href="tel:${esc(c.contactPhone)}">${esc(c.contactPhone)}</a>`);
    if (c.contactEmail) contacts.push(`<a href="mailto:${esc(c.contactEmail)}">${esc(c.contactEmail)}</a>`);
    if (c.plantAddress) contacts.push(esc(c.plantAddress));
    $("#footContacts").innerHTML = contacts.join("<br>");
    $("#jumpDate").min = c.today;
    $("#jumpDate").max = addDays(c.today, c.maxDaysAhead);
    state.weekStart = monday(c.today);
    await loadWeek();
  }

  // ---- calendario settimanale
  async function loadWeek() {
    const wrap = $("#boardWrap");
    wrap.classList.add("loading");
    try {
      const data = await api(`/availability?from=${state.weekStart}&days=7`);
      state.days = data.days;
      state.maxDate = data.maxDate;
      renderBoard();
    } catch (e) {
      wrap.innerHTML = `<div class="board-empty">${esc(e.message)}</div>`;
    } finally {
      wrap.classList.remove("loading");
    }
    const end = addDays(state.weekStart, 6);
    $("#rangeLabel").textContent = `${fmtShort(state.weekStart)} – ${fmtShort(end)}`;
    $("#prevWeek").disabled = state.weekStart <= monday(state.cfg.today);
    $("#nextWeek").disabled = addDays(state.weekStart, 7) > state.maxDate;
  }

  function renderBoard() {
    const days = state.days;
    const times = [...new Set(days.flatMap((d) => d.slots.map((s) => s.time)))].sort();
    if (!times.length) {
      $("#boardWrap").innerHTML = `<div class="board-empty">Nessuna fascia prenotabile in questa settimana. Prova con la settimana successiva.</div>`;
      return;
    }
    const today = state.cfg.today;
    let html = `<table class="board"><thead><tr><th class="time">Ora</th>`;
    for (const d of days) {
      html += `<th class="${d.date === today ? "is-today" : ""}">${fmtShort(d.date)}<small>${d.open ? (d.date === today ? "Oggi" : "&nbsp;") : esc(d.reason)}</small></th>`;
    }
    html += `</tr></thead><tbody>`;
    for (const t of times) {
      html += `<tr><th class="time">${t}</th>`;
      for (const d of days) {
        const s = d.slots.find((x) => x.time === t);
        if (!d.open || !s) { html += `<td class="${d.open ? "" : "closed-col"}"></td>`; continue; }
        let cls, label, sub;
        if (s.past) { cls = "past"; label = "—"; sub = "non prenotabile"; }
        else if (s.free === 0) { cls = "full"; label = "Completo"; sub = "vedi alternative"; }
        else if (s.free === 1) { cls = "few"; label = "1 baia"; sub = "libera"; }
        else { cls = "free"; label = `${s.free} baie`; sub = "libere"; }
        const sel = state.selected && state.selected.date === d.date && state.selected.time === t ? " selected" : "";
        html += `<td><button class="slot ${cls}${sel}" data-date="${d.date}" data-time="${t}" ${s.past ? "disabled" : ""} aria-label="${fmtLong(d.date)} ore ${t}: ${label} ${sub}">${label}<small>${sub}</small></button></td>`;
      }
      html += `</tr>`;
    }
    $("#boardWrap").innerHTML = html + `</tbody></table>`;
  }

  $("#boardWrap").addEventListener("click", (e) => {
    const b = e.target.closest(".slot");
    if (!b || b.disabled) return;
    const day = state.days.find((d) => d.date === b.dataset.date);
    const slot = day.slots.find((s) => s.time === b.dataset.time);
    if (slot.free === 0) return showFull(day.date, slot.time);
    openBooking(day.date, slot.time, slot.free);
  });
  $("#prevWeek").addEventListener("click", () => { state.weekStart = addDays(state.weekStart, -7); loadWeek(); });
  $("#nextWeek").addEventListener("click", () => { state.weekStart = addDays(state.weekStart, 7); loadWeek(); });
  $("#thisWeek").addEventListener("click", () => { state.weekStart = monday(state.cfg.today); loadWeek(); });
  $("#jumpDate").addEventListener("change", (e) => { if (e.target.value) { state.weekStart = monday(e.target.value); loadWeek(); } });

  // ---- slot occupato: suggerimenti
  async function findAlternatives(date, time, needed = 1) {
    // cerca nello stesso giorno e nei 13 giorni successivi le fasce più vicine
    const data = await api(`/availability?from=${date}&days=14`);
    const out = [];
    const base = +time.slice(0, 2) * 60 + +time.slice(3);
    const sameDay = data.days[0].slots.filter((s) => s.bookable && s.free >= needed && s.time !== time)
      .sort((a, b) => Math.abs(+a.time.slice(0, 2) * 60 + +a.time.slice(3) - base) - Math.abs(+b.time.slice(0, 2) * 60 + +b.time.slice(3) - base))
      .slice(0, 4).sort((a, b) => a.time.localeCompare(b.time));
    sameDay.forEach((s) => out.push({ date, ...s }));
    for (const d of data.days.slice(1)) {
      if (out.length >= 8) break;
      const s = d.slots.filter((x) => x.bookable && x.free >= needed)
        .sort((a, b) => Math.abs(+a.time.slice(0, 2) * 60 + +a.time.slice(3) - base) - Math.abs(+b.time.slice(0, 2) * 60 + +b.time.slice(3) - base))[0];
      if (s) out.push({ date: d.date, ...s });
    }
    return out;
  }

  async function showFull(date, time, message) {
    const dlg = $("#infoDlg");
    $("#infoTitle").textContent = "Fascia oraria non disponibile";
    $("#infoBody").innerHTML = `<div class="alert alert-error">${esc(message || `La fascia di ${fmtLong(date)} alle ${time} è già completa.`)}</div><p>Ricerca delle fasce libere più vicine…</p>`;
    $("#infoFoot").innerHTML = `<button class="btn btn-ghost" data-close>Chiudi</button>`;
    $("#infoFoot [data-close]").onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
    try {
      const alts = await findAlternatives(date, time);
      $("#infoBody").innerHTML = `<div class="alert alert-error">${esc(message || `La fascia di ${fmtLong(date)} alle ${time} è già completa.`)}</div>` +
        (alts.length
          ? `<p><strong>Fasce libere più vicine</strong> — clicca per prenotare direttamente:</p><div class="suggest">${alts.map((a) =>
              `<button class="btn btn-ghost btn-sm" data-alt="${a.date}|${a.time}|${a.free}">${a.date === date ? "Stesso giorno" : fmtShort(a.date)} · ${a.time} <span class="pill ok">${a.free} lib.</span></button>`).join("")}</div>`
          : `<p>Non ci sono fasce libere nei prossimi 14 giorni. Contatta la logistica di Torino per valutare un trasporto extra.</p>`) +
        `<p class="small muted" style="margin-top:1rem">Per un'urgenza non pianificabile contatta il responsabile logistica: può inserire manualmente un trasporto extra.</p>`;
      $("#infoBody").querySelectorAll("[data-alt]").forEach((b) => b.addEventListener("click", () => {
        const [d, t, f] = b.dataset.alt.split("|");
        dlg.close();
        openBooking(d, t, +f);
      }));
    } catch (e) { $("#infoBody").insertAdjacentHTML("beforeend", `<p class="muted">${esc(e.message)}</p>`); }
  }

  // ---- modulo prenotazione
  let draftTrucks = [];
  function renderTrucks(n) {
    const cur = readTrucks($("#trucks"));
    draftTrucks = cur.length ? cur : draftTrucks;
    $("#trucks").innerHTML = Array.from({ length: n }, (_, i) => truckFields(i, draftTrucks[i] || {})).join("");
  }
  function openBooking(date, time, free) {
    state.selected = { date, time, free };
    renderBoard();
    $("#bookError").innerHTML = "";
    $("#bookWhen").textContent = `${fmtLong(date)} · ${time}–${endTime(time, state.cfg.slotMinutes)} · ${free} ${free === 1 ? "baia libera" : "baie libere"}`;
    const max = Math.min(free, state.cfg.maxTrucks);
    const prev = +$("#fCount").value || 1;
    $("#fCount").innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1} ${i ? "bilici" : "bilico"}</option>`).join("");
    $("#fCount").value = Math.min(prev, max);
    renderTrucks(+$("#fCount").value);
    // ricorda i dati del referente su questo dispositivo
    try {
      const saved = JSON.parse(localStorage.getItem("cdl-referente") || "{}");
      for (const k of ["site", "contact", "email", "phone"]) { const el = $(`#bookForm [name=${k}]`); if (el && !el.value && saved[k]) el.value = saved[k]; }
    } catch {}
    $("#bookDlg").showModal();
  }
  $("#fCount").addEventListener("change", (e) => renderTrucks(+e.target.value));

  $("#bookForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = (m) => { $("#bookError").innerHTML = `<div class="alert alert-error">${esc(m)}</div>`; $("#bookDlg .dlg-body").scrollTop = 0; };
    const v = (n) => f.elements[n].value.trim();
    const trucks = readTrucks($("#trucks"));
    if (!v("site") || !v("contact")) return err("Compila sito di provenienza e referente.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v("email"))) return err("Inserisci un indirizzo email valido: servirà per ritrovare la prenotazione.");
    if (trucks.some((t) => !t.tractorPlate)) return err("Inserisci la targa della motrice per ogni bilico.");
    if (!f.elements.privacy.checked) return err("Conferma la correttezza dei dati per procedere.");
    const body = {
      date: state.selected.date, time: state.selected.time, operation: v("operation"), site: v("site"), contact: v("contact"),
      email: v("email"), phone: v("phone"), goods: v("goods"), pallets: v("pallets"), notes: v("notes"),
      privacy: true, website: v("website"), trucks,
    };
    const btn = $("#bookSubmit");
    btn.disabled = true; btn.textContent = "Invio in corso…";
    try {
      const res = await api("/bookings", { method: "POST", body });
      try { localStorage.setItem("cdl-referente", JSON.stringify({ site: body.site, contact: body.contact, email: body.email, phone: body.phone })); } catch {}
      $("#bookDlg").close();
      f.reset(); draftTrucks = [];
      showConfirmation(res, body);
      state.selected = null;
      loadWeek();
    } catch (ex) {
      if (ex.status === 409) {
        $("#bookDlg").close();
        loadWeek();
        showFull(body.date, body.time, ex.message);
      } else err(ex.message);
    } finally {
      btn.disabled = false; btn.textContent = "Conferma prenotazione";
    }
  });

  function bookingSummary(list) {
    const b = list[0];
    return `<dl class="kv">
      <dt>Data</dt><dd>${fmtLong(b.date)}</dd>
      <dt>Fascia oraria</dt><dd>${b.time}–${endTime(b.time, state.cfg.slotMinutes)}</dd>
      <dt>Operazione</dt><dd>${OP_LABEL[b.operation] || b.operation}</dd>
      <dt>Sito di provenienza</dt><dd>${esc(b.site)}</dd>
      <dt>Referente</dt><dd>${esc(b.contact)}</dd>
      ${b.goods ? `<dt>Merce</dt><dd>${esc(b.goods)}${b.pallets ? ` · ${b.pallets} pallet` : ""}</dd>` : ""}
    </dl>
    <div class="scroll" style="margin-top:1rem;max-height:none"><table class="list"><thead><tr><th>#</th><th>Baia</th><th>Motrice</th><th>Semirim.</th><th>Vettore</th><th>Autista</th><th>Stato</th></tr></thead><tbody>
    ${list.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.dock)}</td><td>${esc(t.tractorPlate)}</td><td>${esc(t.trailerPlate || "—")}</td><td>${esc(t.carrier || "—")}</td><td>${esc(t.driver || "—")}</td><td><span class="pill ${STATUS_CLASS[t.status] || ""}">${STATUS_LABEL[t.status] || t.status}</span></td></tr>`).join("")}
    </tbody></table></div>`;
  }

  function showConfirmation(res, body) {
    const dlg = $("#infoDlg");
    const b = res.bookings[0];
    $("#infoTitle").textContent = "Prenotazione confermata";
    $("#infoBody").innerHTML = `<div class="alert alert-ok">Lo slot è stato riservato. Conserva il codice: serve all'autista in portineria e per consultare o annullare la prenotazione.</div>
      <div class="confirm-code">${esc(res.code)}</div>${bookingSummary(res.bookings)}`;
    $("#infoFoot").innerHTML = `<button class="btn btn-ghost" id="cPrint">Stampa</button><button class="btn btn-ghost" id="cIcs">Aggiungi al calendario</button><button class="btn btn-ghost" id="cCopy">Copia codice</button><button class="btn btn-primary" data-close>Fatto</button>`;
    $("#infoFoot [data-close]").onclick = () => dlg.close();
    $("#cPrint").onclick = () => window.print();
    $("#cCopy").onclick = () => navigator.clipboard?.writeText(res.code).then(() => toast("Codice copiato"));
    $("#cIcs").onclick = () => download(`prenotazione-${res.code}.ics`, ics({
      code: res.code, date: b.date, time: b.time, minutes: state.cfg.slotMinutes,
      summary: `${OP_LABEL[b.operation]} CdL Torino – ${res.bookings.length} bilico/i`,
      description: `Codice: ${res.code}\nTarghe: ${res.bookings.map((x) => x.tractorPlate + (x.trailerPlate ? "/" + x.trailerPlate : "")).join(", ")}\nBaie: ${res.bookings.map((x) => x.dock).join(", ")}`,
      location: state.cfg.plantAddress || "Centrale del Latte di Torino",
    }), "text/calendar");
    if (!dlg.open) dlg.showModal();
  }

  // ---- consulta / annulla
  $("#lookupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("#lkCode").value.trim().toUpperCase(), email = $("#lkEmail").value.trim();
    const out = $("#lookupResult");
    out.innerHTML = `<p class="muted">Ricerca in corso…</p>`;
    try {
      const res = await api("/bookings/lookup", { method: "POST", body: { code, email } });
      if (!res.bookings.length) { out.innerHTML = `<div class="alert alert-info">La prenotazione <strong>${esc(code)}</strong> risulta annullata.</div>`; return; }
      const canCancel = res.bookings.every((b) => b.status === "confermato");
      out.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;margin-bottom:1rem"><h3 style="margin:0">Prenotazione ${esc(res.code)}</h3>
        ${canCancel ? `<button class="btn btn-danger btn-sm" id="doCancel">Annulla prenotazione</button>` : ""}</div>${bookingSummary(res.bookings)}
        <p class="small muted" style="margin:1rem 0 0">Per spostare il viaggio a un altro orario: annulla questa prenotazione e prenota la nuova fascia dalla sezione <a href="#prenota">Disponibilità</a>.</p></div>`;
      $("#doCancel")?.addEventListener("click", async () => {
        if (!confirm(`Annullare la prenotazione ${res.code}? Lo slot tornerà disponibile per gli altri siti.`)) return;
        try {
          await api("/bookings/cancel", { method: "POST", body: { code, email } });
          out.innerHTML = `<div class="alert alert-ok">Prenotazione <strong>${esc(code)}</strong> annullata. Lo slot è di nuovo disponibile.</div>`;
          toast("Prenotazione annullata");
          loadWeek();
        } catch (ex) { toast(ex.message, 5000); }
      });
    } catch (ex) { out.innerHTML = `<div class="alert alert-error">${esc(ex.message)}</div>`; }
  });

  init();
})();
