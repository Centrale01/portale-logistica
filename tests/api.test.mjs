import assert from "node:assert/strict";
import fs from "node:fs";
import { start } from "./dev-server.mjs";

const dir = ".netlify/test-blobs";
fs.rmSync(dir, { recursive: true, force: true });
const { server, base } = await start({ port: 8899, dir });
const call = async (method, p, body, token) => {
  const r = await fetch(base + "/api" + p, { method, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
};
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("✓ " + name); };

// trova il prossimo giorno lavorativo a 3+ giorni
const cfg = (await call("GET", "/config")).data;
let date = cfg.today; const add = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
date = add(date, 3); while (![1,2,3,4,5].includes(new Date(date + "T12:00:00Z").getUTCDay())) date = add(date, 1);
const base_b = { date, time: "08:00", operation: "scarico", site: "Vicenza", contact: "Mario Rossi", email: "mario@example.com", phone: "333", privacy: true, trucks: [{ tractorPlate: "ab 123 cd", trailerPlate: "XA12345", carrier: "Trasporti Srl", driver: "Luca" }] };

let token, code;
await t("config pubblica", async () => { assert.equal(cfg.docks, 2); });
await t("disponibilità iniziale", async () => {
  const { data } = await call("GET", `/availability?from=${date}&days=1`);
  assert.equal(data.days[0].open, true); assert.equal(data.days[0].slots[2].time, "08:00"); assert.equal(data.days[0].slots[2].free, 2);
});
await t("validazione email", async () => { const r = await call("POST", "/bookings", { ...base_b, email: "x" }); assert.equal(r.status, 400); });
await t("prenotazione 1 bilico", async () => {
  const r = await call("POST", "/bookings", base_b); assert.equal(r.status, 201); code = r.data.code;
  assert.equal(r.data.bookings[0].tractorPlate, "AB123CD"); assert.equal(r.data.bookings[0].dock, "Baia 1");
});
await t("2 bilici su slot con 1 baia libera -> 409 e rollback", async () => {
  const r = await call("POST", "/bookings", { ...base_b, trucks: [base_b.trucks[0], base_b.trucks[0]] }); assert.equal(r.status, 409);
  const { data } = await call("GET", `/availability?from=${date}&days=1`); assert.equal(data.days[0].slots[2].free, 1);
});
await t("prenotazioni concorrenti: solo 1 vince", async () => {
  const rs = await Promise.all(Array.from({ length: 5 }, () => call("POST", "/bookings", base_b)));
  assert.equal(rs.filter((r) => r.status === 201).length, 1); assert.equal(rs.filter((r) => r.status === 409).length, 4);
});
await t("giorno chiuso (domenica)", async () => {
  let sun = date; while (new Date(sun + "T12:00:00Z").getUTCDay() !== 0) sun = add(sun, 1);
  const r = await call("POST", "/bookings", { ...base_b, date: sun }); assert.equal(r.status, 400);
});
await t("ricerca e annullo con codice", async () => {
  const w = await call("POST", "/bookings/lookup", { code, email: "wrong@x.it" }); assert.equal(w.status, 404);
  const l = await call("POST", "/bookings/lookup", { code, email: "MARIO@example.com" }); assert.equal(l.data.bookings.length, 1);
  const c = await call("POST", "/bookings/cancel", { code, email: "mario@example.com" }); assert.equal(c.status, 200);
  const { data } = await call("GET", `/availability?from=${date}&days=1`); assert.equal(data.days[0].slots[2].free, 1);
});
await t("admin: login errato/corretto", async () => {
  assert.equal((await call("POST", "/admin/login", { password: "no" })).status, 401);
  token = (await call("POST", "/admin/login", { password: "admin-test" })).data.token; assert.ok(token);
  assert.equal((await call("GET", `/admin/day?date=${date}`)).status, 401);
});
await t("admin: extra fuori capacità + blocco", async () => {
  const e = await call("POST", "/admin/bookings", { ...base_b, type: "extra", overCapacity: true }, token); assert.equal(e.status, 201); assert.equal(e.data.bookings[0].dock, "Extra");
  const b = await call("POST", "/admin/bookings", { date, time: "09:00", type: "blocco", count: 2 }, token); assert.equal(b.data.bookings.length, 2);
  const { data } = await call("GET", `/availability?from=${date}&days=1`); assert.equal(data.days[0].slots[3].free, 0); assert.equal(data.days[0].slots[2].free, 1);
});
await t("admin: planning, stato, eliminazione", async () => {
  const d = await call("GET", `/admin/day?date=${date}`, null, token); assert.equal(d.data.bookings.length, 4);
  const k = d.data.bookings[0].key;
  const u = await call("PATCH", "/admin/bookings", { key: k, patch: { status: "arrivato" } }, token); assert.equal(u.data.booking.status, "arrivato");
  assert.equal((await call("DELETE", `/admin/bookings?key=${encodeURIComponent(k)}`, null, token)).status, 200);
  const r = await call("GET", `/admin/range?from=${date}&to=${add(date, 2)}`, null, token); assert.equal(r.data.bookings.length, 3);
});
await t("admin: configurazione", async () => {
  const r = await call("PUT", "/admin/config", { docks: 3, slotMinutes: 30, closedDates: [date], sites: ["Vicenza", "Firenze"] }, token); assert.equal(r.data.config.docks, 3);
  const { data } = await call("GET", `/availability?from=${date}&days=1`); assert.equal(data.days[0].open, false);
  await call("PUT", "/admin/config", { docks: 2, slotMinutes: 60, closedDates: [] }, token);
});
console.log(`\n${ok} test superati`);
server.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
