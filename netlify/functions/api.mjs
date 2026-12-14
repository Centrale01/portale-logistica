// =============================================================================
//  Portale Logistica & Trasporti - Centrale del Latte di Torino
//  API serverless (Netlify Functions v2 + Netlify Blobs) - piano gratuito
// =============================================================================
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const TZ = "Europe/Rome";
const STORE_NAME = "logistica-cdl-torino";

const DEFAULT_CONFIG = {
  slotStart: "06:00",
  slotEnd: "18:00",
  slotMinutes: 60,
  docks: 2,
  workingDays: [1, 2, 3, 4, 5], // 0=domenica ... 6=sabato
  closedDates: [], // ["2026-12-25", ...]
  minNoticeHours: 2,
  maxDaysAhead: 60,
  sites: [],
  announcement: "",
  plantAddress: "",
  contactPhone: "",
  contactEmail: "",
};

const OPERATIONS = ["scarico", "carico", "scarico_carico"];
const STATUSES = ["confermato", "arrivato", "in_lavorazione", "completato", "non_presentato"];
const MAX_TRUCKS = 6;

// ---------------------------------------------------------------- utility ---
const store = () => getStore({ name: STORE_NAME, consistency: "strong" });

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const fail = (status, message) => json({ error: message }, status);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const clean = (v, max = 200) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
const plate = (v) => clean(v, 15).toUpperCase().replace(/\s+/g, "");
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z"));
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

function addDays(date, n) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekday = (date) => new Date(date + "T12:00:00Z").getUTCDay();

/** Ora "da muro" a Roma, restituita come stringa YYYY-MM-DDTHH:MM */
function romeNow(offsetHours = 0) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((p) => [p.type, p.value])
  );
  const wall = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute));
  wall.setUTCMinutes(wall.getUTCMinutes() + Math.round(offsetHours * 60));
  return wall.toISOString().slice(0, 16);
}

function genCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return "CLT-" + s.slice(0, 4) + "-" + s.slice(4);
}
const genId = () => crypto.randomBytes(6).toString("hex");

// ------------------------------------------------------------ config/slots ---
async function getConfig(st) {
  const saved = (await st.get("cfg", { type: "json" })) || {};
  return { ...DEFAULT_CONFIG, ...saved };
}

function slotTimes(cfg) {
  const out = [];
  const start = toMin(cfg.slotStart);
  const end = toMin(cfg.slotEnd);
  const step = Math.max(15, Number(cfg.slotMinutes) || 60);
  for (let m = start; m + step <= end; m += step) out.push(fromMin(m));
  return out;
}

function dayStatus(cfg, date) {
  if (cfg.closedDates.includes(date)) return { open: false, reason: "Stabilimento chiuso" };
  if (!cfg.workingDays.includes(weekday(date))) return { open: false, reason: "Giorno non operativo" };
  return { open: true, reason: "" };
}

const keyFor = (date, time, slot) => `bk/${date}/${time.replace(":", "")}/${slot}`;
function parseKey(key) {
  const [, date, hhmm, slot] = key.split("/");
  return { date, time: hhmm.slice(0, 2) + ":" + hhmm.slice(2), slot };
}

async function listDayKeys(st, date) {
  const { blobs } = await st.list({ prefix: `bk/${date}/` });
  return blobs.map((b) => b.key);
}

async function dayAvailability(st, cfg, date) {
  const status = dayStatus(cfg, date);
  const times = slotTimes(cfg);
  const keys = status.open ? await listDayKeys(st, date) : [];
  const cutoff = romeNow(cfg.minNoticeHours);
  const counts = {};
  for (const k of keys) {
    const { time, slot } = parseKey(k);
    if (slot.startsWith("d")) counts[time] = (counts[time] || 0) + 1;
  }
  const slots = times.map((time) => {
    const booked = counts[time] || 0;
    const free = Math.max(0, cfg.docks - booked);
    const tooLate = `${date}T${time}` < cutoff;
    return { time, capacity: cfg.docks, booked, free, past: tooLate, bookable: status.open && !tooLate && free > 0 };
  });
  return { date, ...status, slots };
}

async function readBookings(st, keys) {
  const items = await Promise.all(keys.map((k) => st.get(k, { type: "json" })));
  return items.filter(Boolean);
}

/** Occupa atomicamente `n` baie libere nello slot. Ritorna le chiavi occupate o lancia errore. */
async function claimDocks(st, cfg, date, time, records, { overCapacity = false } = {}) {
  const claimed = [];
  try {
    if (overCapacity) {
      for (const rec of records) {
        const key = keyFor(date, time, "x-" + genId());
        rec.key = key;
        rec.dock = "Extra";
        await st.setJSON(key, rec);
        claimed.push(key);
      }
      return claimed;
    }
    let dock = 1;
    for (const rec of records) {
      let ok = false;
      while (dock <= cfg.docks && !ok) {
        const key = keyFor(date, time, "d" + dock);
        rec.key = key;
        rec.dock = "Baia " + dock;
        const res = await st.setJSON(key, rec, { onlyIfNew: true });
        ok = res && res.modified !== false;
        if (ok) {
          // verifica di sicurezza: la baia deve risultare davvero nostra
          const check = await st.get(key, { type: "json" });
          ok = !!check && check.id === rec.id;
        }
        if (ok) claimed.push(key);
        dock++;
      }
      if (!ok) throw new HttpError(409, "Lo slot selezionato non ha più baie libere sufficienti. Scegli un altro orario.");
    }
    return claimed;
  } catch (err) {
    await Promise.all(claimed.map((k) => st.delete(k).catch(() => {})));
    throw err;
  }
}

// ------------------------------------------------------------- admin auth ---
function adminSecret() {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) throw new HttpError(503, "Area gestione non configurata: impostare la variabile ADMIN_PASSWORD su Netlify.");
  return crypto.createHash("sha256").update("cdl-torino|" + pw + "|" + (process.env.TOKEN_SECRET || "")).digest();
}
function signToken() {
  const payload = Buffer.from(JSON.stringify({ role: "admin", exp: Date.now() + 12 * 3600 * 1000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", adminSecret()).update(payload).digest("base64url");
  return payload + "." + sig;
}
function requireAdmin(req) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const [payload, sig] = token.split(".");
  if (!payload || !sig) throw new HttpError(401, "Sessione non valida. Effettua di nuovo l'accesso.");
  const expected = crypto.createHmac("sha256", adminSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "Sessione non valida.");
  const data = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (data.exp < Date.now()) throw new HttpError(401, "Sessione scaduta. Effettua di nuovo l'accesso.");
}
function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// --------------------------------------------------------- record builders ---
function buildCommon(body) {
  return {
    operation: OPERATIONS.includes(body.operation) ? body.operation : "scarico",
    site: clean(body.site, 80),
    contact: clean(body.contact, 80),
    email: clean(body.email, 120).toLowerCase(),
    phone: clean(body.phone, 30),
    goods: clean(body.goods, 200),
    pallets: Math.max(0, Math.min(99, parseInt(body.pallets, 10) || 0)),
    notes: clean(body.notes, 600),
  };
}
function buildTrucks(list) {
  if (!Array.isArray(list) || list.length < 1) throw new HttpError(400, "Indicare almeno un bilico.");
  if (list.length > MAX_TRUCKS) throw new HttpError(400, `Massimo ${MAX_TRUCKS} bilici per prenotazione.`);
  return list.map((t) => ({
    carrier: clean(t?.carrier, 80),
    tractorPlate: plate(t?.tractorPlate),
    trailerPlate: plate(t?.trailerPlate),
    driver: clean(t?.driver, 80),
    driverPhone: clean(t?.driverPhone, 30),
  }));
}
const publicView = (b) => ({
  code: b.code, date: b.date, time: b.time, dock: b.dock, operation: b.operation, site: b.site,
  contact: b.contact, carrier: b.carrier, tractorPlate: b.tractorPlate, trailerPlate: b.trailerPlate,
  driver: b.driver, goods: b.goods, pallets: b.pallets, status: b.status, notes: b.notes,
});

// ---------------------------------------------------------------- handlers ---
async function publicConfig(st) {
  const cfg = await getConfig(st);
  return json({
    slotStart: cfg.slotStart, slotEnd: cfg.slotEnd, slotMinutes: cfg.slotMinutes, docks: cfg.docks,
    workingDays: cfg.workingDays, minNoticeHours: cfg.minNoticeHours, maxDaysAhead: cfg.maxDaysAhead,
    sites: cfg.sites, announcement: cfg.announcement, plantAddress: cfg.plantAddress,
    contactPhone: cfg.contactPhone, contactEmail: cfg.contactEmail, maxTrucks: MAX_TRUCKS,
    today: romeNow().slice(0, 10),
  });
}

async function availability(st, url) {
  const cfg = await getConfig(st);
  const today = romeNow().slice(0, 10);
  let from = url.searchParams.get("from") || today;
  if (!isDate(from)) throw new HttpError(400, "Data non valida.");
  const days = Math.min(14, Math.max(1, parseInt(url.searchParams.get("days") || "7", 10)));
  const last = addDays(today, cfg.maxDaysAhead);
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    if (date < today || date > last) {
      out.push({ date, open: false, reason: date < today ? "Data passata" : "Oltre il periodo prenotabile", slots: [] });
    } else out.push(await dayAvailability(st, cfg, date));
  }
  return json({ days: out, docks: cfg.docks, maxDate: last, today });
}

async function createBooking(st, req) {
  const body = await req.json().catch(() => ({}));
  if (body.website) return json({ ok: true }); // honeypot anti-bot
  const cfg = await getConfig(st);
  const { date, time } = body;
  if (!isDate(date) || !isTime(time)) throw new HttpError(400, "Data o orario non validi.");
  const common = buildCommon(body);
  if (!common.site) throw new HttpError(400, "Indicare il sito di provenienza.");
  if (!common.contact) throw new HttpError(400, "Indicare il nominativo del referente.");
  if (!isEmail(common.email)) throw new HttpError(400, "Indirizzo email non valido.");
  if (!body.privacy) throw new HttpError(400, "È necessario accettare il trattamento dei dati.");
  const trucks = buildTrucks(body.trucks);
  for (const t of trucks) if (!t.tractorPlate && !t.trailerPlate) throw new HttpError(400, "Indicare almeno una targa per ogni bilico.");

  const ds = dayStatus(cfg, date);
  if (!ds.open) throw new HttpError(400, ds.reason + ": scegli un'altra data.");
  const today = romeNow().slice(0, 10);
  if (date > addDays(today, cfg.maxDaysAhead)) throw new HttpError(400, `Si può prenotare al massimo ${cfg.maxDaysAhead} giorni in anticipo.`);
  if (!slotTimes(cfg).includes(time)) throw new HttpError(400, "Fascia oraria non prevista.");
  if (`${date}T${time}` < romeNow(cfg.minNoticeHours))
    throw new HttpError(400, `La prenotazione richiede almeno ${cfg.minNoticeHours} ore di preavviso.`);

  const code = genCode();
  const now = new Date().toISOString();
  const records = trucks.map((t, i) => ({
    id: genId(), code, date, time, type: "standard", createdBy: "portale", createdAt: now,
    status: "confermato", truckIndex: i + 1, ...common, ...t,
  }));
  const keys = await claimDocks(st, cfg, date, time, records);
  await st.setJSON(`code/${code}`, { keys, email: common.email, createdAt: now });
  return json({ code, bookings: records.map(publicView) }, 201);
}

async function lookupBooking(st, body) {
  const code = clean(body.code, 20).toUpperCase();
  const email = clean(body.email, 120).toLowerCase();
  const idx = await st.get(`code/${code}`, { type: "json" });
  if (!idx || !safeEqual(idx.email, email)) throw new HttpError(404, "Nessuna prenotazione trovata con questo codice ed email.");
  const bookings = await readBookings(st, idx.keys);
  return { code, idx, bookings };
}

async function cancelBooking(st, req) {
  const body = await req.json().catch(() => ({}));
  const { code, idx, bookings } = await lookupBooking(st, body);
  if (!bookings.length) throw new HttpError(404, "La prenotazione risulta già annullata.");
  const now = romeNow();
  if (bookings.some((b) => `${b.date}T${b.time}` < now)) throw new HttpError(400, "Non è possibile annullare una prenotazione già iniziata. Contatta la logistica.");
  await Promise.all(idx.keys.map((k) => st.delete(k)));
  await st.setJSON(`code/${code}`, { ...idx, cancelledAt: new Date().toISOString() });
  return json({ ok: true });
}

// ------------------------------------------------------------ admin routes ---
async function adminDay(st, url) {
  const cfg = await getConfig(st);
  const date = url.searchParams.get("date") || romeNow().slice(0, 10);
  if (!isDate(date)) throw new HttpError(400, "Data non valida.");
  const keys = await listDayKeys(st, date);
  const bookings = (await readBookings(st, keys)).sort((a, b) => (a.time + a.dock).localeCompare(b.time + b.dock));
  const avail = await dayAvailability(st, cfg, date);
  return json({ ...avail, bookings, docks: cfg.docks });
}

async function adminRange(st, url) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, "Intervallo non valido.");
  const all = [];
  for (let d = from, i = 0; d <= to && i < 93; d = addDays(d, 1), i++) {
    all.push(...(await readBookings(st, await listDayKeys(st, d))));
  }
  all.sort((a, b) => (a.date + a.time + a.dock).localeCompare(b.date + b.time + b.dock));
  return json({ bookings: all });
}

async function adminCreate(st, req) {
  const body = await req.json().catch(() => ({}));
  const cfg = await getConfig(st);
  const { date, time } = body;
  if (!isDate(date) || !isTime(time)) throw new HttpError(400, "Data o orario non validi.");
  const type = body.type === "blocco" ? "blocco" : "extra";
  const now = new Date().toISOString();
  const code = genCode();
  let records;
  if (type === "blocco") {
    const avail = await dayAvailability(st, cfg, date);
    const slot = avail.slots.find((s) => s.time === time);
    const n = Math.min(Math.max(1, parseInt(body.count, 10) || 1), slot ? slot.free : 0);
    if (!n) throw new HttpError(409, "Lo slot non ha baie libere da bloccare.");
    records = Array.from({ length: n }, () => ({
      id: genId(), code, date, time, type, createdBy: "gestione", createdAt: now, status: "confermato",
      operation: "scarico", site: "Riservato", contact: "Logistica CdL Torino", email: "", phone: "",
      goods: "", pallets: 0, notes: clean(body.notes, 600) || "Slot riservato dalla logistica",
      carrier: "", tractorPlate: "", trailerPlate: "", driver: "", driverPhone: "",
    }));
  } else {
    const common = buildCommon(body);
    const trucks = buildTrucks(body.trucks);
    records = trucks.map((t, i) => ({
      id: genId(), code, date, time, type, createdBy: "gestione", createdAt: now, status: "confermato",
      truckIndex: i + 1, ...common, ...t,
    }));
  }
  const keys = await claimDocks(st, cfg, date, time, records, { overCapacity: !!body.overCapacity && type === "extra" });
  await st.setJSON(`code/${code}`, { keys, email: records[0].email || "", createdAt: now });
  return json({ code, bookings: records }, 201);
}

async function adminUpdate(st, req) {
  const body = await req.json().catch(() => ({}));
  const key = clean(body.key, 120);
  if (!key.startsWith("bk/")) throw new HttpError(400, "Chiave non valida.");
  const rec = await st.get(key, { type: "json" });
  if (!rec) throw new HttpError(404, "Prenotazione non trovata.");
  const patch = body.patch || {};
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new HttpError(400, "Stato non valido.");
    rec.status = patch.status;
    rec.statusLog = [...(rec.statusLog || []), { status: patch.status, at: new Date().toISOString() }];
  }
  for (const f of ["carrier", "driver", "driverPhone", "goods", "notes", "site", "contact", "phone"])
    if (typeof patch[f] === "string") rec[f] = clean(patch[f], f === "notes" ? 600 : 200);
  for (const f of ["tractorPlate", "trailerPlate"]) if (typeof patch[f] === "string") rec[f] = plate(patch[f]);
  if (patch.pallets !== undefined) rec.pallets = Math.max(0, Math.min(99, parseInt(patch.pallets, 10) || 0));
  if (patch.adminNotes !== undefined) rec.adminNotes = clean(patch.adminNotes, 600);
  rec.updatedAt = new Date().toISOString();
  await st.setJSON(key, rec);
  return json({ booking: rec });
}

async function adminDelete(st, url) {
  const key = url.searchParams.get("key") || "";
  if (!key.startsWith("bk/")) throw new HttpError(400, "Chiave non valida.");
  await st.delete(key);
  return json({ ok: true });
}

async function adminSaveConfig(st, req) {
  const body = await req.json().catch(() => ({}));
  const cur = await getConfig(st);
  const next = { ...cur };
  if (isTime(body.slotStart)) next.slotStart = body.slotStart;
  if (isTime(body.slotEnd)) next.slotEnd = body.slotEnd;
  if (toMin(next.slotEnd) <= toMin(next.slotStart)) throw new HttpError(400, "L'orario di fine deve essere successivo all'inizio.");
  if ([15, 20, 30, 45, 60, 90, 120].includes(Number(body.slotMinutes))) next.slotMinutes = Number(body.slotMinutes);
  if (body.docks !== undefined) next.docks = Math.max(1, Math.min(20, parseInt(body.docks, 10) || 1));
  if (Array.isArray(body.workingDays)) next.workingDays = [...new Set(body.workingDays.map(Number).filter((d) => d >= 0 && d <= 6))];
  if (Array.isArray(body.closedDates)) next.closedDates = [...new Set(body.closedDates.filter(isDate))].sort();
  if (body.minNoticeHours !== undefined) next.minNoticeHours = Math.max(0, Math.min(168, Number(body.minNoticeHours) || 0));
  if (body.maxDaysAhead !== undefined) next.maxDaysAhead = Math.max(1, Math.min(365, parseInt(body.maxDaysAhead, 10) || 60));
  if (Array.isArray(body.sites)) next.sites = body.sites.map((s) => clean(s, 80)).filter(Boolean).slice(0, 50);
  for (const f of ["announcement", "plantAddress", "contactPhone", "contactEmail"])
    if (typeof body[f] === "string") next[f] = clean(body[f], f === "announcement" ? 400 : 160);
  await st.setJSON("cfg", next);
  return json({ config: next });
}

// ------------------------------------------------------------------ router ---
export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/(\.netlify\/functions\/api|api)/, "").replace(/\/+$/, "") || "/";
  const m = req.method;
  try {
    const st = store();
    // --- pubbliche
    if (m === "GET" && path === "/config") return await publicConfig(st);
    if (m === "GET" && path === "/availability") return await availability(st, url);
    if (m === "POST" && path === "/bookings") return await createBooking(st, req);
    if (m === "POST" && path === "/bookings/lookup") {
      const { code, bookings } = await lookupBooking(st, await req.json().catch(() => ({})));
      return json({ code, bookings: bookings.map(publicView) });
    }
    if (m === "POST" && path === "/bookings/cancel") return await cancelBooking(st, req);
    // --- gestione
    if (m === "POST" && path === "/admin/login") {
      const body = await req.json().catch(() => ({}));
      adminSecret();
      if (!safeEqual(body.password || "", process.env.ADMIN_PASSWORD)) {
        await new Promise((r) => setTimeout(r, 800));
        throw new HttpError(401, "Password errata.");
      }
      return json({ token: signToken() });
    }
    if (path.startsWith("/admin/")) {
      requireAdmin(req);
      if (m === "GET" && path === "/admin/config") return json({ config: await getConfig(st) });
      if (m === "PUT" && path === "/admin/config") return await adminSaveConfig(st, req);
      if (m === "GET" && path === "/admin/day") return await adminDay(st, url);
      if (m === "GET" && path === "/admin/range") return await adminRange(st, url);
      if (m === "POST" && path === "/admin/bookings") return await adminCreate(st, req);
      if (m === "PATCH" && path === "/admin/bookings") return await adminUpdate(st, req);
      if (m === "DELETE" && path === "/admin/bookings") return await adminDelete(st, url);
    }
    return fail(404, "Risorsa non trovata.");
  } catch (err) {
    if (err instanceof HttpError) return fail(err.status, err.message);
    console.error(err);
    return fail(500, "Errore interno del server. Riprova tra qualche istante.");
  }
};

export const config = { path: "/api/*" };
