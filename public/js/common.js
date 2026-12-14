// Funzioni condivise tra portale pubblico e area gestione
window.CDL = (() => {
  const OP_LABEL = { scarico: "Scarico", carico: "Carico", scarico_carico: "Scarico + Carico" };
  const STATUS_LABEL = {
    confermato: "Confermato", arrivato: "Arrivato", in_lavorazione: "In lavorazione",
    completato: "Completato", non_presentato: "Non presentato",
  };
  const STATUS_CLASS = { confermato: "", arrivato: "warn", in_lavorazione: "warn", completato: "ok", non_presentato: "bad" };
  const DAYS = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
  const DAYS_SHORT = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
  const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

  async function api(path, { method = "GET", body, token } = {}) {
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = "Bearer " + token;
    let res;
    try {
      res = await fetch("/api" + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw Object.assign(new Error("Connessione non disponibile. Controlla la rete e riprova."), { status: 0 });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Errore imprevisto (" + res.status + ")"), { status: res.status, data });
    return data;
  }

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const d = (iso) => new Date(iso + "T12:00:00Z");
  const addDays = (iso, n) => { const x = d(iso); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const wd = (iso) => d(iso).getUTCDay();
  const fmtShort = (iso) => `${DAYS_SHORT[wd(iso)]} ${d(iso).getUTCDate()} ${MONTHS[d(iso).getUTCMonth()]}`;
  const fmtLong = (iso) => `${DAYS[wd(iso)]} ${d(iso).getUTCDate()} ${["gennaio","febbraio","marzo","aprile","maggio","giugno","luglio","agosto","settembre","ottobre","novembre","dicembre"][d(iso).getUTCMonth()]} ${d(iso).getUTCFullYear()}`;
  const fmtNum = (iso) => iso.split("-").reverse().join("/");
  const endTime = (t, mins) => { const m = +t.slice(0, 2) * 60 + +t.slice(3) + mins; return String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
  const monday = (iso) => { const w = wd(iso); return addDays(iso, w === 0 ? -6 : 1 - w); };

  function toast(msg, ms = 3200) {
    let el = document.querySelector(".toast");
    if (!el) { el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), ms);
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function ics({ code, date, time, minutes, summary, description, location }) {
    const dt = (t) => date.replace(/-/g, "") + "T" + t.replace(":", "") + "00";
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const fold = (s) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
    return [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Centrale del Latte di Torino//Portale Logistica//IT", "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT", `UID:${code}@logistica-cdl-torino`, `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Europe/Rome:${dt(time)}`, `DTEND;TZID=Europe/Rome:${dt(endTime(time, minutes))}`,
      `SUMMARY:${fold(summary)}`, `DESCRIPTION:${fold(description)}`, location ? `LOCATION:${fold(location)}` : "",
      "END:VEVENT", "END:VCALENDAR",
    ].filter(Boolean).join("\r\n");
  }

  function truckFields(i, t = {}) {
    return `<fieldset class="truck" data-i="${i}"><legend>Bilico ${i + 1}</legend>
      <div class="grid-2">
        <div class="field"><label class="req">Targa motrice</label><input name="tractorPlate" value="${esc(t.tractorPlate)}" placeholder="AB123CD" autocomplete="off" style="text-transform:uppercase"></div>
        <div class="field"><label>Targa semirimorchio</label><input name="trailerPlate" value="${esc(t.trailerPlate)}" placeholder="XA123BC" autocomplete="off" style="text-transform:uppercase"></div>
        <div class="field"><label>Vettore / trasportatore</label><input name="carrier" value="${esc(t.carrier)}" placeholder="Ragione sociale del vettore"></div>
        <div class="field"><label>Autista</label><input name="driver" value="${esc(t.driver)}" placeholder="Nome e cognome"></div>
        <div class="field"><label>Cellulare autista</label><input name="driverPhone" type="tel" value="${esc(t.driverPhone)}" placeholder="+39 ..."></div>
      </div></fieldset>`;
  }
  const readTrucks = (root) => [...root.querySelectorAll("fieldset.truck")].map((fs) =>
    Object.fromEntries([...fs.querySelectorAll("input")].map((i) => [i.name, i.value.trim()])));

  return { api, esc, addDays, wd, fmtShort, fmtLong, fmtNum, endTime, monday, toast, download, ics, truckFields, readTrucks, OP_LABEL, STATUS_LABEL, STATUS_CLASS, DAYS, DAYS_SHORT };
})();
