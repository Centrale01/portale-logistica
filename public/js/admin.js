// Area gestione
(() => {
  const { api, esc, addDays, fmtLong, fmtNum, endTime, toast, download, truckFields, readTrucks, OP_LABEL, STATUS_LABEL, STATUS_CLASS, DAYS_SHORT } = CDL;
  const $ = (s, r = document) => r.querySelector(s);
  let token = sessionStorage.getItem("cdl-admin") || "";
  let cfg = null, today = null, dayData = null, listData = [];

  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

  const call = async (path, opt = {}) => {
    try { return await api(path, { ...opt, token }); }
    catch (e) { if (e.status === 401 && token) { logout(); toast("Sessione scaduta: accedi di nuovo"); } throw e; }
  };

  // ---- login
  function logout() { token = ""; sessionStorage.removeItem("cdl-admin"); $("#appView").classList.add("hidden"); $("#loginView").classList.remove("hidden"); $("#logout").classList.add("hidden"); }
  $("#logout").onclick = logout;
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/admin/login", { method: "POST", body: { password: $("#pw").value } });
      token = r.token; sessionStorage.setItem("cdl-admin", token); $("#pw").value = ""; $("#loginErr").innerHTML = "";
      start();
    } catch (ex) { $("#loginErr").innerHTML = `<div class="alert alert-error">${esc(ex.message)}</div>`; }
  });

  async function start() {
    try {
      cfg = (await call("/admin/config")).config;
      today = (await api("/config")).today;
    } catch { return; }
    $("#loginView").classList.add("hidden"); $("#appView").classList.remove("hidden"); $("#logout").classList.remove("hidden");
    $("#dDate").value = today; $("#lFrom").value = today; $("#lTo").value = addDays(today, 7);
    $("#adSites").innerHTML = cfg.sites.map((s) => `<option value="${esc(s)}">`).join("");
    fillSettings();
    loadDay();
  }

  // ---- tab
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
    ["plan", "list", "settings"].forEach((n) => $("#tab-" + n).classList.toggle("hidden", n !== t.dataset.tab));
  }));

  // ---- planning
  async function loadDay() {
    const date = $("#dDate").value || today;
    try { dayData = await call(`/admin/day?date=${date}`); } catch (e) { $("#planWrap").innerHTML = `<div class="board-empty">${esc(e.message)}</div>`; return; }
    $("#dLabel").textContent = fmtLong(date) + (dayData.open ? "" : " — " + dayData.reason);
    const b = dayData.bookings;
    const kp = (n, l) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`;
    $("#kpis").innerHTML = kp(b.filter((x) => x.type !== "blocco").length, "Viaggi in programma") + kp(b.filter((x) => x.status === "arrivato" || x.status === "in_lavorazione").length, "In stabilimento") +
      kp(b.filter((x) => x.status === "completato").length, "Completati") + kp(b.filter((x) => x.type === "extra").length, "Extra inseriti") + kp(b.filter((x) => x.status === "non_presentato").length, "Non presentati");
    const docks = dayData.docks;
    let h = `<table class="plan"><thead><tr><th class="time">Ora</th>${Array.from({ length: docks }, (_, i) => `<th>Baia ${i + 1}</th>`).join("")}<th>Extra</th></tr></thead><tbody>`;
    for (const s of dayData.slots) {
      h += `<tr><th class="time">${s.time}</th>`;
      const at = b.filter((x) => x.time === s.time);
      for (let i = 1; i <= docks; i++) {
        const bk = at.find((x) => x.dock === "Baia " + i);
        h += `<td>${bk ? card(bk) : `<button class="cell-empty" data-add="${s.time}" ${dayData.open ? "" : "disabled"}>+</button>`}</td>`;
      }
      h += `<td>${at.filter((x) => x.dock === "Extra").map(card).join("") || ""}</td></tr>`;
    }
    $("#planWrap").innerHTML = h + "</tbody></table>";
  }
  function card(b) {
    const label = b.type === "blocco" ? "Riservato" : esc(b.site);
    return `<button class="bcard t-${b.type} s-${b.status}" data-key="${esc(b.key)}"><b>${label}</b>${b.type === "blocco" ? esc(b.notes || "") : `${esc(b.tractorPlate || "—")}${b.trailerPlate ? " / " + esc(b.trailerPlate) : ""}<br><span class="muted">${OP_LABEL[b.operation]} · ${STATUS_LABEL[b.status]}</span>`}</button>`;
  }
  $("#planWrap").addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]"); if (add) return openAdd($("#dDate").value, add.dataset.add);
    const c = e.target.closest("[data-key]"); if (c) openDetail(dayData.bookings.find((x) => x.key === c.dataset.key));
  });
  $("#dDate").onchange = loadDay;
  $("#dPrev").onclick = () => { $("#dDate").value = addDays($("#dDate").value, -1); loadDay(); };
  $("#dNext").onclick = () => { $("#dDate").value = addDays($("#dDate").value, 1); loadDay(); };
  $("#dToday").onclick = () => { $("#dDate").value = today; loadDay(); };
  $("#printDay").onclick = () => window.print();
  $("#addExtra").onclick = () => openAdd($("#dDate").value, null);

  // ---- inserimento extra / blocco
  function fillTimes(sel) {
    const times = dayData ? dayData.slots.map((s) => s.time) : [];
    $("#aTime").innerHTML = times.map((t) => `<option>${t}</option>`).join("");
    if (sel) $("#aTime").value = sel;
  }
  function renderATrucks() {
    const keep = readTrucks($("#aTrucks"));
    const n = +$("#aCount").value;
    $("#aTrucks").innerHTML = Array.from({ length: n }, (_, i) => truckFields(i, keep[i] || {})).join("");
  }
  function openAdd(date, time) {
    $("#addForm").reset(); $("#addErr").innerHTML = "";
    $("#aDate").value = date; fillTimes(time);
    $("#aType").value = "extra"; toggleType(); renderATrucks();
    $("#addWhen").textContent = fmtLong(date);
    $("#addDlg").showModal();
  }
  function toggleType() {
    const blk = $("#aType").value === "blocco";
    $("#extraFields").classList.toggle("hidden", blk); $("#blockFields").classList.toggle("hidden", !blk);
  }
  $("#aType").onchange = toggleType;
  $("#aCount").onchange = renderATrucks;
  $("#aDate").onchange = async () => {
    try { const d = await call(`/admin/day?date=${$("#aDate").value}`); dayData = d; fillTimes(); } catch {}
  };
  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget, v = (n) => f.elements[n]?.value?.trim() ?? "";
    const type = v("type");
    const body = { type, date: v("date"), time: v("time"), notes: v("notes") };
    if (type === "blocco") body.count = v("count");
    else {
      Object.assign(body, { operation: v("operation"), site: v("site"), contact: v("contact"), email: v("email"), phone: v("phone"), goods: v("goods"), pallets: v("pallets"), overCapacity: f.elements.overCapacity.checked, trucks: readTrucks($("#aTrucks")) });
      if (!body.site) body.site = "Extra";
      if (!body.contact) body.contact = "Logistica CdL Torino";
    }
    try {
      await call("/admin/bookings", { method: "POST", body });
      $("#addDlg").close(); toast(type === "blocco" ? "Slot riservato" : "Trasporto extra inserito");
      $("#dDate").value = body.date; loadDay();
    } catch (ex) { $("#addErr").innerHTML = `<div class="alert alert-error">${esc(ex.message)}</div>`; }
  });

  // ---- dettaglio
  let cur = null;
  function openDetail(b) {
    if (!b) return; cur = b;
    $("#detTitle").textContent = b.type === "blocco" ? "Slot riservato" : `${b.site} — ${b.tractorPlate || "senza targa"}`;
    $("#detSub").textContent = `${fmtNum(b.date)} · ${b.time} · ${b.dock} · Codice ${b.code} · ${b.type === "extra" ? "Extra (gestione)" : b.type === "blocco" ? "Riserva" : "Da portale"}`;
    const f = (n, l, v, t = "text") => `<div class="field"><label>${l}</label><input data-f="${n}" type="${t}" value="${esc(v)}"></div>`;
    $("#detBody").innerHTML = `
      <div class="field"><label>Stato</label><select data-f="status">${Object.entries(STATUS_LABEL).map(([k, l]) => `<option value="${k}" ${b.status === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      ${b.type === "blocco" ? "" : `<div class="grid-2">${f("tractorPlate", "Targa motrice", b.tractorPlate)}${f("trailerPlate", "Targa semirimorchio", b.trailerPlate)}${f("carrier", "Vettore", b.carrier)}${f("driver", "Autista", b.driver)}${f("driverPhone", "Cell. autista", b.driverPhone)}${f("goods", "Merce", b.goods)}${f("pallets", "Pallet", b.pallets, "number")}${f("site", "Sito", b.site)}${f("contact", "Referente", b.contact)}${f("phone", "Telefono referente", b.phone)}</div>
      <p class="small muted">Email referente: ${esc(b.email || "—")} · Operazione: ${OP_LABEL[b.operation]}</p>`}
      <div class="field"><label>Note del richiedente</label><textarea data-f="notes">${esc(b.notes)}</textarea></div>
      <div class="field"><label>Note interne (visibili solo alla gestione)</label><textarea data-f="adminNotes">${esc(b.adminNotes || "")}</textarea></div>`;
    $("#detDlg").showModal();
  }
  $("#detSave").onclick = async () => {
    const patch = {};
    $("#detBody").querySelectorAll("[data-f]").forEach((el) => { patch[el.dataset.f] = el.value; });
    try { await call("/admin/bookings", { method: "PATCH", body: { key: cur.key, patch } }); $("#detDlg").close(); toast("Salvato"); loadDay(); }
    catch (e) { toast(e.message, 5000); }
  };
  $("#detDel").onclick = async () => {
    if (!confirm("Eliminare definitivamente questo viaggio? La baia tornerà libera.")) return;
    try { await call(`/admin/bookings?key=${encodeURIComponent(cur.key)}`, { method: "DELETE" }); $("#detDlg").close(); toast("Eliminato"); loadDay(); }
    catch (e) { toast(e.message, 5000); }
  };

  // ---- elenco / CSV
  async function loadList() {
    try {
      listData = (await call(`/admin/range?from=${$("#lFrom").value}&to=${$("#lTo").value}`)).bookings;
      renderList();
    } catch (e) { $("#listWrap").innerHTML = `<div class="board-empty">${esc(e.message)}</div>`; }
  }
  function filtered() {
    const q = $("#lFilter").value.trim().toLowerCase();
    return q ? listData.filter((b) => JSON.stringify(b).toLowerCase().includes(q)) : listData;
  }
  function renderList() {
    const rows = filtered();
    if (!rows.length) { $("#listWrap").innerHTML = `<div class="board-empty">Nessun viaggio nell'intervallo.</div>`; return; }
    $("#listWrap").innerHTML = `<table class="list"><thead><tr><th>Data</th><th>Ora</th><th>Baia</th><th>Tipo</th><th>Operazione</th><th>Sito</th><th>Motrice</th><th>Semirim.</th><th>Vettore</th><th>Autista</th><th>Pallet</th><th>Stato</th><th>Codice</th></tr></thead><tbody>${rows.map((b) =>
      `<tr><td>${fmtNum(b.date)}</td><td>${b.time}</td><td>${esc(b.dock)}</td><td>${b.type}</td><td>${OP_LABEL[b.operation]}</td><td>${esc(b.site)}</td><td>${esc(b.tractorPlate)}</td><td>${esc(b.trailerPlate)}</td><td>${esc(b.carrier)}</td><td>${esc(b.driver)}</td><td>${b.pallets || ""}</td><td><span class="pill ${STATUS_CLASS[b.status] || ""}">${STATUS_LABEL[b.status]}</span></td><td>${esc(b.code)}</td></tr>`).join("")}</tbody></table>`;
  }
  $("#lLoad").onclick = loadList;
  $("#lFilter").oninput = renderList;
  $("#lCsv").onclick = () => {
    const rows = filtered();
    if (!rows.length) return toast("Nessun dato da esportare");
    const h = ["Data", "Ora", "Baia", "Tipo", "Operazione", "Sito", "Referente", "Email", "Telefono", "Vettore", "Motrice", "Semirimorchio", "Autista", "Cell. autista", "Merce", "Pallet", "Stato", "Codice", "Note", "Note interne"];
    const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
    const lines = rows.map((b) => [fmtNum(b.date), b.time, b.dock, b.type, OP_LABEL[b.operation], b.site, b.contact, b.email, b.phone, b.carrier, b.tractorPlate, b.trailerPlate, b.driver, b.driverPhone, b.goods, b.pallets, STATUS_LABEL[b.status], b.code, b.notes, b.adminNotes].map(q).join(";"));
    download(`viaggi_${$("#lFrom").value}_${$("#lTo").value}.csv`, "﻿" + h.map(q).join(";") + "\r\n" + lines.join("\r\n"), "text/csv;charset=utf-8");
  };

  // ---- impostazioni
  function fillSettings() {
    const f = $("#cfgForm").elements;
    for (const k of ["slotStart", "slotEnd", "slotMinutes", "docks", "minNoticeHours", "maxDaysAhead", "announcement", "plantAddress", "contactPhone", "contactEmail"]) f[k].value = cfg[k] ?? "";
    f.closedDates.value = cfg.closedDates.join("\n"); f.sites.value = cfg.sites.join("\n");
    $("#wdays").innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="check"><input type="checkbox" data-wd="${d}" ${cfg.workingDays.includes(d) ? "checked" : ""}> ${DAYS_SHORT[d]}</label>`).join("");
  }
  $("#cfgForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget.elements, lines = (s) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const body = {
      slotStart: f.slotStart.value, slotEnd: f.slotEnd.value, slotMinutes: +f.slotMinutes.value, docks: f.docks.value,
      minNoticeHours: f.minNoticeHours.value, maxDaysAhead: f.maxDaysAhead.value, announcement: f.announcement.value,
      plantAddress: f.plantAddress.value, contactPhone: f.contactPhone.value, contactEmail: f.contactEmail.value,
      closedDates: lines(f.closedDates.value), sites: lines(f.sites.value),
      workingDays: [...document.querySelectorAll("[data-wd]:checked")].map((x) => +x.dataset.wd),
    };
    try {
      cfg = (await call("/admin/config", { method: "PUT", body })).config;
      $("#cfgMsg").innerHTML = `<div class="alert alert-ok">Impostazioni salvate.</div>`;
      $("#adSites").innerHTML = cfg.sites.map((s) => `<option value="${esc(s)}">`).join("");
      loadDay();
    } catch (ex) { $("#cfgMsg").innerHTML = `<div class="alert alert-error">${esc(ex.message)}</div>`; }
  });

  if (token) start();
})();
