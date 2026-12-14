# Portale Logistica & Trasporti — Centrale del Latte di Torino

Portale per prenotare gli slot di carico/scarico presso lo stabilimento di Torino.
Costo: **0 €** (GitHub + Netlify piano Free, database incluso con Netlify Blobs).

## Pubblicazione in 4 passi

1. **GitHub** – crea un nuovo repository (es. `portale-logistica`) e carica tutto il contenuto di questa cartella
   (Add file → Upload files, trascina i file, Commit).
2. **Netlify** – *Add new site → Import an existing project → GitHub* e scegli il repository.
   Le impostazioni di build vengono lette da `netlify.toml`: non serve cambiare nulla. Premi *Deploy*.
3. **Password gestione** – *Site configuration → Environment variables → Add a variable*:
   - `ADMIN_PASSWORD` = la password che userai per l'area gestione (scegline una lunga)
   - `TOKEN_SECRET` = una frase casuale lunga (facoltativa ma consigliata)
   Poi *Deploys → Trigger deploy → Deploy site* per applicarle.
4. **Primo accesso** – apri `https://TUO-SITO.netlify.app/admin.html`, accedi, vai in **Impostazioni** e inserisci:
   baie, orari, giorni di chiusura, elenco siti del gruppo, telefono/email/indirizzo.
   Facoltativo: *Domain management* per cambiare il nome del sito in qualcosa come `logistica-cdl-torino.netlify.app`.

## Come funziona
- I colleghi aprono il portale, vedono le baie libere per giorno/fascia e prenotano (1–6 bilici per fascia).
- Ogni baia di una fascia è occupata in modo atomico: due persone non possono prenotare la stessa baia.
- Se la fascia è piena il portale propone le alternative più vicine.
- Chi prenota riceve un codice `CLT-XXXX-XXXX`; con codice + email può consultare o annullare.
- Tu, dall'area gestione: planning per baia, **trasporti extra** (anche oltre capacità), **blocco/riserva slot**,
  cambio stato (arrivato / in lavorazione / completato / non presentato), note interne, elenco ed **export CSV**.

## Prova in locale (facoltativo)
```
npm install
npm test            # 12 test automatici sulle API
node tests/dev-server.mjs   # http://localhost:8888  (password: admin-test)
```

## Limiti del piano gratuito
Netlify Free include 125.000 chiamate/mese alle funzioni: ampiamente sufficiente per questo uso.
Il portale è raggiungibile da chiunque abbia il link (non indicizzato dai motori di ricerca).
