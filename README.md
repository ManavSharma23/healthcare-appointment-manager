# PulseCare — Clinical Appointment & Operations Platform

![PulseCare Banner](public/og-image.png)

![CI](https://github.com/ManavSharma23/healthcare-appointment-manager/actions/workflows/ci.yml/badge.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)
![Node](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)

A full-stack **Express 5 + TypeScript + PostgreSQL + Prisma** healthcare appointment scheduling and operations platform built as a portfolio demonstration. It highlights concurrency-safe slot holds, timezone-aware schedules with lunch breaks, a transactional outbox worker, hardened RBAC and authentication, honest AI vs. rules-based triage labeling, and Google Cloud Run readiness.

> **Disclaimer:** Portfolio demonstration only. **Not HIPAA-compliant**, not medical advice, and **must not** be used to store real patient health information (PHI).

---

## Key Features

- **Patient Scheduling (`/app`):** Filter active doctors by specialisation, pick slots labeled in the doctor's IANA timezone (breaks automatically excluded), place atomic slot holds with a live countdown, submit pre-visit symptoms, download `.ics` calendar invites, print/save visit summaries as PDF, and join/leave a FIFO waitlist.
- **Doctor Agenda:** Date-filtered schedule in the doctor's timezone, intake triage labeled explicitly as **AI-generated** or **Rules-based fallback**, clinical notes, dynamic structured prescription builder (with automatic reminder replacement), and no-show status transitions.
- **Admin Console:** Provision doctors with shift hours, timezone, and lunch breaks (public registration is strictly patient-only), deactivate/reactivate doctors (revoking refresh tokens), delete zero-history accounts, schedule leave dates that atomically cancel conflicting bookings and notify patients, and retry/dismiss failed or dead-letter notifications.
- **Live Insights Dashboard:** Real-time KPIs, 7-day appointment volume bar chart, specialisation demand, triage urgency distribution, and AI-vs-rules breakdown queried directly from PostgreSQL (`/analytics/summary`).
- **Super Admin & Audit Workstation:** Requires an authenticated admin plus a short-lived (15 min) signed JWT with `scope: "superadmin"` held in memory only. Includes persisted PostgreSQL `SystemConfig`, safe expired-hold cleanup (preserving clinical forms), operational overview, and formula-injection-safe CSV audit log export.

---

## Screenshots

| Landing & Demo Entry | Patient Booking |
|---|---|
| ![Landing Page](docs/screenshots/landing.png) | ![Patient Workspace](docs/screenshots/patient.png) |

| Doctor Agenda | Admin Console |
|---|---|
| ![Doctor Agenda](docs/screenshots/doctor.png) | ![Admin Console](docs/screenshots/admin.png) |

---

## Architecture

```mermaid
flowchart LR
  Browser["Modular ES Frontend\n(public/index.html, app.html, js/*)"] --> API["Express 5 API\n(Helmet, CORS, Rate Limit, Pino)"]
  API --> DB["PostgreSQL 16\n(Prisma + Partial Unique Index)"]
  API --> Outbox["Transactional Outbox\n(FOR UPDATE SKIP LOCKED)"]
  Scheduler["Cloud Scheduler / Worker\n(POST /internal/cron/tick)"] --> Outbox
  Outbox --> Email["Email Transport\n(SMTP or Log-only Demo)"]
  Outbox --> AI["Gemini API\n(+ Word-Boundary Rules Fallback)"]
  Outbox --> GCal["Google Calendar OAuth\n(Optional, AES-256-GCM Tokens)"]
```

### Data Model Overview

```mermaid
erDiagram
  User ||--o| DoctorProfile : "has (if doctor)"
  User ||--o{ RefreshToken : "rotates"
  User ||--o{ Appointment : "patient / doctor"
  User ||--o{ WaitlistEntry : "joins"
  User ||--o{ Notification : "receives"
  User ||--o| CalendarToken : "encrypts"
  DoctorProfile ||--o{ DoctorLeave : "blocks dates"
  Appointment ||--o| SymptomForm : "pre-visit"
  Appointment ||--o| VisitNote : "post-visit"
  Appointment ||--o{ MedicationReminder : "schedules"
  Appointment ||--o| CalendarEvent : "syncs"
```

---

## Security Model

- **Role Escalation Prevented:** `POST /auth/register` accepts **only** `patient` accounts; emails are normalized lowercase; passwords require 10–72 chars with letters and numbers.
- **Object-Level Authorization (IDOR):** Every patient and doctor route checks resource ownership against `req.user.userId` and validates UUID/date params via Zod.
- **Token Architecture:** Short-lived (15m) access tokens and elevated superadmin tokens stay **in memory only**. Refresh tokens live in `httpOnly`, `SameSite=Lax` cookies, are hashed with SHA-256 in PostgreSQL, rotate on every refresh, and revoke the entire token family on reuse.
- **No Hardcoded Secrets:** `src/config/env.ts` validates all secrets at startup and refuses to boot in production if required keys are missing.
- **Hardened HTTP & Frontend:** Helmet CSP (`script-src 'self'`), strict CORS allowlist, `express-rate-limit` (global, auth, superadmin, demo AI), `X-Request-Id`, Pino secret redaction, formula-safe CSV export, and DOM construction using `textContent` (no unescaped user HTML interpolation).
- **Protected Cron Routes:** `/internal/cron/*` require either a timing-safe `x-cron-secret` header or a verified Google Cloud Scheduler OIDC ID token.

---

## Local Setup

### Prerequisites
- Node.js `>= 20`
- Docker (recommended for PostgreSQL 16) or a local PostgreSQL instance

### Steps

```bash
git clone https://github.com/ManavSharma23/healthcare-appointment-manager.git
cd HealthCare-App

# 1. Start PostgreSQL
docker compose up -d db

# 2. Configure environment
cp .env.example .env
# Fill in DATABASE_URL and strong secrets (e.g. openssl rand -hex 32)

# 3. Install, generate Prisma client, migrate, and seed
npm ci --legacy-peer-deps
npm run db:generate
npm run db:migrate
SEED_PASSWORD="DemoPassword123" npm run db:seed

# 4. Run development server (http://localhost:4000)
npm run dev
```

Demo accounts created by `prisma/seed.ts` (use the password you passed in `SEED_PASSWORD`):
- **Patient:** `patient@clinic.com`
- **Doctor:** `doctor@clinic.com` (also `mehta@clinic.com`, `rostova@clinic.com`, `lin@clinic.com`)
- **Admin:** `admin@clinic.com`

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes (prod) | Access & superadmin JWT signing key (`>= 32` chars) |
| `JWT_REFRESH_SECRET` | Yes (prod) | Refresh token signing key (`>= 32` chars) |
| `SUPERADMIN_ACCESS_KEY` | Yes (prod) | Key to unlock elevated 15m superadmin JWT (`>= 24` chars) |
| `CRON_SECRET` | Yes (prod) | Secret for `/internal/cron/*` (`>= 24` chars) |
| `TOKEN_ENC_KEY` | Yes (prod) | AES-256-GCM key for encrypting OAuth tokens (`>= 32` chars) |
| `CORS_ORIGINS` | No | Comma-separated allowed origins |
| `CLINIC_TIMEZONE` | No | Default IANA timezone (default `Asia/Kolkata`) |
| `DEMO_MODE` | No | Enables demo hints & AI daily cap (default `true` in dev, `false` in prod) |
| `GEMINI_API_KEY` | No | Enables Gemini summaries; otherwise uses explicit rules fallback |
| `GEMINI_MODEL` | No | Default `gemini-2.0-flash` |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` | No | Optional SMTP; otherwise emails run in log-only transport |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | No | Optional Google Calendar OAuth sync |

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start dev server with `tsx watch` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled production server (`node dist/server.js`) |
| `npm run worker` | Run background outbox & reminder worker (`--once` supported) |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm test` | Run Vitest unit & HTTP security tests (plus PG integration tests when `DATABASE_URL_TEST` is set) |
| `npm run db:migrate` | Apply Prisma PostgreSQL migrations |
| `npm run db:seed` | Run idempotent seed script |
| `npm run db:reset` | Reset clinical data (refuses in production without `--force`) |

---

## Testing

```bash
# Unit + HTTP security tests (no DB required)
npm test

# Full PostgreSQL integration suite (concurrency, RBAC, leave cascade)
docker compose --profile test up -d db-test
DATABASE_URL_TEST="postgresql://pulsecare:pulsecare@localhost:5433/pulsecare_test?schema=public" npm run db:migrate
DATABASE_URL_TEST="postgresql://pulsecare:pulsecare@localhost:5433/pulsecare_test?schema=public" npm run db:seed
DATABASE_URL_TEST="postgresql://pulsecare:pulsecare@localhost:5433/pulsecare_test?schema=public" npm test
```

---

## Deployment

See [deploy/cloudrun.md](deploy/cloudrun.md) for complete Google Cloud Run, Artifact Registry, Secret Manager, and Cloud Scheduler commands.

---

## Known Limitations

- Public demo uses log-only email transport unless SMTP credentials are supplied.
- Google Calendar OAuth stays disabled in `DEMO_MODE=true`; patients can download `.ics` files directly.
- Not audited for HIPAA, GDPR, or clinical regulatory compliance.

## Documentation

- Interactive API Explorer: **`/docs`** (enabled in dev/test and `DEMO_MODE=true`; raw spec at [docs/openapi.yaml](docs/openapi.yaml))
- Design System Showcase: **`/design`** ([public/design.html](public/design.html))
- [SYSTEM_DESIGN.md](SYSTEM_DESIGN.md)
- [docs/DECISIONS.md](docs/DECISIONS.md)
- [CONTRIBUTING.md](CONTRIBUTING.md)
- [SECURITY.md](SECURITY.md)
