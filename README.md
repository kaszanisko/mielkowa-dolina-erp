# Mielkowa Dolina ERP

> Production ERP / HACCP system for a small artisan cheese dairy — built and **running in real production**.
> Offline-first PWA, Google Apps Script backend, AI advisor, and a secure multi-tenant proxy on Cloudflare Workers.

**Status:** In daily production use on a working goat farm near Lublin, Poland. Single-author project.
**Role:** Solo developer — architecture, frontend, backend, deployment.

> ℹ️ This is a **showcase repository**. It contains the architecture, the backend/infrastructure code, and documentation. The full ERP application source is kept private as it is being developed into a commercial product.

---

## The problem

A small food-production business (dairy) has the same obligations as a large one — HACCP records, fridge-temperature logs, hygiene and pest-control registers, lab tests, traceability — but none of the budget for SAP-class software. In practice this is done on paper or scattered spreadsheets, which is slow, error-prone, and fails audits.

## The solution

A single-file Progressive Web App the owner runs on a phone in the dairy. It works **offline** (no signal in a cold store), syncs when back online, and covers the whole operation: sales, production recipes, warehouse, orders, fridge-temperature registers, lab tests, hygiene/pest-control logs, animal treatment, purchases, and label printing. An AI module answers cheesemaking and compliance questions in context.

Designed from day one to become **multi-tenant SaaS** for other small dairies.

---

## Screenshots

| ERP — module menu (mobile PWA) | CFO dashboard — KPIs & cash flow |
|---|---|
| ![Module menu](docs/screens/01-menu.png) | ![CFO KPIs](docs/screens/02-cfo-overview.png) |

| Revenue & cost breakdown + AI advisor | Sales points, annual targets & margin by category |
|---|---|
| ![Revenue breakdown and AI advisor](docs/screens/03-cfo-structure-ai.png) | ![Analytics](docs/screens/04-cfo-analytics.png) |

---

## Key features

- **Offline-first PWA** — Service Worker + background-sync queue; every action taken offline is queued and replayed when the network returns.
- **13 functional modules** — sales, production, warehouse, orders, temperature registers, lab tests, hygiene & pest control, animal treatment, purchases, knowledge base, labels, system data, settings.
- **Automated HACCP compliance** — scheduled Apps Script triggers auto-generate temperature and hygiene/pest-control entries within configured ranges, with randomized timing to mirror realistic manual logging.
- **AI advisor** — cheesemaking & compliance assistant, proxied server-side so the API key never reaches the browser.
- **CFO dashboard** — separate React 18 financial view (cost control, margins, maps).
- **Cloud-synced settings** — logo, image-host key, expiry rules stored centrally, cached to `localStorage` as offline fallback.

---

## Architecture

```
┌──────────────────────────┐         ┌───────────────────────────┐
│  PWA (single-file HTML)   │         │  CFO Dashboard (React 18) │
│  Vanilla JS, Tailwind,    │         │  Chart.js, Leaflet        │
│  Chart.js, Service Worker │         │                           │
└─────────────┬────────────┘         └─────────────┬─────────────┘
              │                                     │
              │   HTTPS                             │
              ▼                                     ▼
        ┌─────────────────────────────────────────────────┐
        │     Cloudflare Worker  (backend/worker.js)       │
        │  • per-tenant validation  • AI rate-limiting     │
        │  • secrets via `wrangler secret` (never in code) │
        │  • routes: /ai  /erp  /cfo  /zdrowie             │
        └───────────────┬──────────────────┬───────────────┘
                        │                  │
                        ▼                  ▼
              ┌──────────────────┐   ┌───────────────┐
              │  OpenRouter AI   │   │ Google Apps   │
              │  (Gemini Flash)  │   │ Script + Sheets│
              └──────────────────┘   └───────────────┘
```

Why this shape:

- **No server to run.** Google Sheets is the database; Apps Script is the API. Cost per tenant is effectively zero within free tiers — critical for a low-price SaaS.
- **Secrets never touch the client.** The browser calls the Cloudflare Worker; the Worker holds the OpenRouter key and applies a hard daily rate-limit per tenant, protecting against cost run-away.
- **One deploy, many tenants.** A tenant is selected by `?t=<id>`; the Worker validates it against a secret tenant map.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full technical write-up and [`docs/SETUP-GAS.md`](docs/SETUP-GAS.md) for backend configuration.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend (ERP) | Single-file PWA — Vanilla JS, Tailwind (CDN), Chart.js, QRCode.js, Service Worker |
| Frontend (CFO) | React 18 (CDN), Chart.js, Leaflet |
| Backend API | Google Apps Script + Google Sheets |
| Edge proxy | Cloudflare Workers (+ KV for rate-limiting) |
| AI | OpenRouter → Gemini 2.0 Flash |
| Hosting | Cloudflare Pages |

---

## What's in this repository

```
mielkowa-dolina-erp/
├── backend/
│   ├── worker.js        # Cloudflare Worker — AI proxy, rate-limit, tenant routing
│   ├── wrangler.toml    # Worker config (secrets injected separately)
│   └── apps-script.gs   # Google Apps Script backend (data layer + HACCP automation)
└── docs/
    ├── ARCHITECTURE.md  # Full technical design
    └── SETUP-GAS.md     # Backend setup & trigger configuration
```

---

## Roadmap

- [x] Production ERP + HACCP automation, live on a real farm
- [x] Offline sync, cloud-synced settings
- [x] Secure AI proxy with per-tenant rate-limiting
- [ ] Multi-tenant onboarding script (auto-provision Sheet + Apps Script per client)
- [ ] Auth (6-digit PIN / Cloudflare Access)
- [ ] Billing tiers

---

## Author

**Artur Mielko** — Production Manager (13 yrs, automotive Tier supplier) building practical Industry 4.0 / AgriTech tools.
Self-taught Python / web developer. Remote.
