# Architecture — Mielkowa Dolina ERP

Technical design notes for the production ERP / HACCP system. Secrets, live endpoint URLs, and customer data have been removed from this public document.

---

## 1. System overview

Three independent front-ends and one shared edge proxy sit in front of a Google Apps Script + Google Sheets data layer:

- **ERP PWA** — single-file HTML app, the daily driver in the dairy. Vanilla JS, Tailwind, Chart.js, QRCode.js. Offline-capable via Service Worker.
- **CFO dashboard** — React 18 financial view (cost control, margins, map of sales). Desktop-first.
- **Cloudflare Worker** — edge proxy that holds all secrets, applies AI rate-limiting, and routes by tenant.
- **Google Apps Script** — the API; reads/writes Google Sheets used as the database.

Authentication model: access is currently URL-based per deployment; the multi-tenant design adds PIN / Cloudflare Access.

---

## 2. Data model (client object)

The whole dynamic state is a single object, swapped atomically on each refresh:

```javascript
BazaWiedzy.dynamic = {
  przepisy: [],            // production recipes
  magazyn_stany: [],       // warehouse stock     (each row carries a stable row_index)
  zamowienia_aktywne: [],  // active orders        (each row carries a stable row_index)
  lodowki: [],             // fridges for temperature registers
  ustawienia: {},          // settings: image-host key, logo URL, expiry rules
  // + prices, deposits, yoghurts, jars, maturing batches, ...
}
```

Main modules: routing/refresh (`App`), sales, production, orders, warehouse, temperature registers, knowledge base + AI, labels, lab tests, hygiene & pest control, animal treatment, purchases, system-data CRUD, settings, photo upload, and the offline sync manager.

---

## 3. Offline-first sync

A cold store has no signal, so the app is built offline-first:

- A **Service Worker** caches the shell; the app loads and runs with no network.
- Every mutating action offline is pushed to an **`OfflineQueue`** persisted in `localStorage`.
- On reconnect, `SyncManager` drains the queue to the backend, then triggers a silent refresh.
- `silentRefresh()` fetches fresh config, **replaces the entire `dynamic` object**, re-applies settings (logo, image-host key, expiry rules) to the DOM, and re-renders only data-dependent views.

`silentRefresh()` is asynchronous (`.then()`), so it never blocks the UI — a subtlety that caused real bugs (see §5).

---

## 4. Settings: cloud source-of-truth with offline fallback

Settings live in a Google Sheet (`Dane_Systemowe`, category `USTAWIENIA`) as simple key/value rows. Read path: `silentRefresh()` → `dynamic.ustawienia` → applied to DOM and mirrored to `localStorage`. Write path: dedicated save methods post to the existing Apps Script endpoint. If the network is down, `localStorage` is the fallback. Logo handling auto-promotes a locally-stored (base64) logo to a hosted URL once an image-host key is configured.

---

## 5. Engineering notes — non-obvious bugs solved

These are documented because they shaped the architecture:

**Stale-index race condition.** Lists rendered with the array index baked into the click handler — `onclick="Module.open(${idx})"`. After `silentRefresh()` swapped the array, that index pointed at a *different* record. **Fix:** never pass array indices through the DOM; pass a **stable key** (name or `row_index`) and look the record up at click time.

```javascript
// Bad — idx is invalidated by silentRefresh()
`<button onclick="Module.openForm(${idx})">`

// Good — resolve by a stable key when the user clicks
`<button onclick="Module.openForm('${safeName}')">`
openForm(name){ const item = dynamic.array.find(x => x.nazwa === name); }
```

**Async init returning early.** `await App.init(true)` resolved *before* the inner `silentRefresh()` promise settled, so freshly-saved records didn't appear. **Fix:** chain the actual refresh — `App.silentRefresh().then(() => Module.render())` — instead of awaiting a method that doesn't await its own refresh.

**Type coercion from Sheets.** Google Sheets returns numbers/dates where strings were assumed, so `.replace()` threw. **Fix:** normalize every field with `String(x ?? '')` and build HTML by concatenation rather than template literals when injecting external data.

---

## 6. Backend (Google Apps Script)

The Apps Script is the API and the HACCP automation engine. All client-specific values are extracted into a `const` config block at the top of the file (fridge ranges, cleaning agents, pest-control products, document-folder name, row limits). Scheduled time-based triggers auto-write temperature and hygiene/pest-control records:

- Temperature entries are generated from `LODOWKA` rows in `Dane_Systemowe`, within each fridge's configured min/max.
- Each run adds a **randomized 0–45 min delay** so automated entries don't appear at suspiciously regular times.
- The warehouse read is capped to the last N rows to avoid Apps Script execution timeouts.

Full setup and trigger configuration: [`SETUP-GAS.md`](SETUP-GAS.md).

---

## 7. Multi-tenant / SaaS direction

- **One Apps Script + Sheet per client** — isolation, simple logic, free-tier headroom per tenant.
- **One Cloudflare Pages deploy**, tenant selected via `?t=<id>`, validated against a secret tenant map in the Worker.
- Per-tenant config (name, owner label, webhook, brand color, enabled modules) externalized out of the app code.
- Planned phases: tenant engine → per-tenant personalization → ERP↔CFO integration → automated onboarding → auth + billing.
