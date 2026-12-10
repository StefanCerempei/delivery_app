# RELOQ — moving & delivery booking app

Web app behind **app.reloqmove.com**: customers book a move online, pay, and track it; dispatch plans the day; drivers run the job from their phone.

## Features

**Customers**
- 5-step booking: Route → Items → Vehicle → Schedule → Account & Payment
- Live price from distance, vehicle and items; time slots with availability
- Card / wallet payments (Stripe), optional PayPal
- **Special items** (pianos, safes, pool tables, hot tubs…): detected automatically from the items and notes, including misspellings (“Did you mean Piano?”). These orders skip online payment and go to dispatch for a fixed-price quote
- Account page: orders, status, receipts, payment links

**Dispatch (admin)**
- Schedule, orders list, tasks & reminders, customer profiles
- Assign drivers and vehicles, edit orders, refunds, discounts
- Special-item quotes: set a fixed price and choose *send payment link*, *pay cash* or *pay after the job*
- Pricing settings, service area, team users with roles
- Abandoned-booking recovery emails

**Drivers**
- Driver portal with today’s jobs
- Job page: labor timer (pause/resume), customer signatures, cash collection
- Evening reminder for tomorrow’s jobs

**Emails & documents:** booking confirmations, payment links, final receipts with PDF, review requests.

## Tech stack

| Part | Tech |
|---|---|
| Backend | Node.js 20+, Express 5 (ESM), MySQL / MariaDB (`mysql2`) |
| Frontend | React + Vite |
| Payments | Stripe (PaymentIntents, Checkout payment links), PayPal |
| Email / PDF | Nodemailer, PDFKit |

```
backend-api/       Express API + serves the built frontend
  server.js        entry point (index.cjs is the Hostinger loader)
  src/             business logic (orders, pricing, payments, emails…)
  src/routes/      HTTP routes (orders, account, admin, driver…)
frontend-client/   React app (Vite)
  src/features/booking/   booking steps
  src/pages/              account, admin, driver pages
```

The database tables are created and migrated automatically on startup.

## Run locally

Requirements: Node.js 20+, a MySQL or MariaDB database.

```bash
npm install
npm run build
```

Create `backend-api/.env` with the variables below, then:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

## Configuration

Set these as environment variables (on Hostinger: hPanel → the app → Environment variables). Never commit real values.

| Variable | Purpose |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Database connection |
| `JWT_SECRET` | Session signing key, at least 32 random characters |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First dispatch account, created on first start |
| `APP_URL` | Public URL, used in email links |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CURRENCY` | Online payments (optional) |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV` | PayPal button (optional) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Outgoing email |
| `ORDER_NOTIFY_EMAIL`, `ORDER_NOTIFY_EMAIL_2`, … | Where new-order alerts go |
| `CRON_SECRET` | Key for the daily driver-reminder cron call |
| `GOOGLE_REVIEW_URL`, `SAME_AS` | Review link and public business profiles (optional) |

## Deploy (Hostinger)

1. Push to the deployed branch.
2. In hPanel press **Redeploy** — it runs `npm run build` and starts `npm start`.

---

Built by **webshft** for RELOQ.
