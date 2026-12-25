# PulseCare — Concurrency-Safe Clinical Scheduling & Operations Platform

![PulseCare Banner](public/og-image.png)

![CI](https://github.com/ManavSharma23/healthcare-appointment-manager/actions/workflows/ci.yml/badge.svg)
![Tests](https://img.shields.io/badge/Vitest-30%2F30%20passing-10b981.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict%20Clean-2563eb.svg)
![DOM Security](https://img.shields.io/badge/DOM%20Safety-0%20innerHTML-0f766e.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-teal.svg)

A full-stack **Express 5 + TypeScript + PostgreSQL + Prisma** healthcare appointment scheduling, clinical triage, and operations platform. Built as a portfolio showcase demonstrating database-level concurrency control, transactional outbox workers, timezone-aware schedules, hardened RBAC & session rotation, and an interactive multi-page engineering lab.

> **Disclaimer:** Portfolio demonstration only. **Not HIPAA-compliant**, not medical advice, and **must not** be used to store real patient health information (PHI).

---

## Multi-Page Interactive Showcase & Workspaces

| Route           | Purpose            | Highlights                                                                                                                                                                                                                        |
| --------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`             | **Home**           | Hero with 450 ms zoom-into-app transition, role theme switcher (`Patient` Teal / `Doctor` Blue / `Admin` Amber), interactive slot-hold widget, request lifecycle diagram, rules-based triage sandbox, and workspace accordion     |
| `/features`     | **Features**       | Role capabilities + interactive simulators (`Simulate` lock conflict, `Trace` outbox, clickable CSP/CORS/Rate-Limit rules, live `GET /health` probe)                                                                              |
| `/lab`          | **Live Lab**       | Real `POST /patients/appointments` double-booking concurrency race, 4-step booking replay with Pause, 3D depth screenshot carousel, Before/After theme slider, spiral gallery, and one-click copy demo logins                     |
| `/architecture` | **Architecture**   | Unified 5-column interactive slot-race story diagram with `Break the email` dead-letter toggle, `Explode layers` 3D stack view, live ASCII ECG telemetry, and Problem/Solution notes                                              |
| `/security`     | **Security**       | 5-layer attack simulator with ordered-dither explosion (`Rate limit` → `CORS` → `Validation` → `Role & session guard` → `Safe render`), verified RBAC matrix, animated session lifecycle, and Super Admin control room safeguards |
| `/design`       | **Design System**  | Full-width token & component reference with WCAG contrast badges, click-to-copy hex codes, dual light/dark previews, core icon gallery, form/button states, modal specimen, and Do/Don't guide                                    |
| `/docs`         | **API Docs**       | Interactive OpenAPI (`docs/openapi.yaml`) documentation (enabled in dev/test and `DEMO_MODE`)                                                                                                                                     |
| `/app`          | **Live Workspace** | Full SPA with Patient, Doctor, Admin, Insights, and elevated Super Admin consoles, collapsing title bar, floating mobile pill nav, swipe between tabs, and `⌘K` search                                                            |

---

## Live Workspace Screenshots

| Patient Scheduling (`Forest Teal`)                          | Doctor Agenda (`Clinical Blue`)                        | Admin Console (`Dark Slate + Amber`)                  |
| ----------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| ![Patient Workspace](public/assets/screenshots/patient.png) | ![Doctor Agenda](public/assets/screenshots/doctor.png) | ![Admin Console](public/assets/screenshots/admin.png) |

---

## System Architecture Diagrams

### 1. End-to-End Platform Architecture

```mermaid
flowchart LR
  Browser["Modular ES Frontend\n(0 innerHTML, textContent only)"] --> Static["Static & HTML Routes\n(/, /features, /lab, /architecture, /security, /design, /app)"]
  Browser --> Limiter["API Rate Limiters\n(global, auth, superadmin, aiDemo)"]
  Limiter --> API["Express 5 + Helmet CSP + CORS + Zod"]
  API --> DB["PostgreSQL\n(Prisma + Partial Unique Index uniq_doc_slot)"]
  API --> Outbox["Transactional Outbox\n(Same $transaction commit)"]
  Scheduler["Worker / Cron\n(POST /internal/cron/tick)"] --> Outbox
  Outbox -->|FOR UPDATE SKIP LOCKED| Delivery["Email / .ics / Gemini AI or Rules Fallback"]
```

### 2. Double-Booking Race & Atomic Hold Sequence

```mermaid
sequenceDiagram
  autonumber
  actor A as Patient A
  actor B as Patient B
  participant API as Express 5 API (POST /patients/appointments)
  participant PG as PostgreSQL (uniq_doc_slot)
  participant OB as Outbox Table

  par Parallel clicks on 11:30
    A->>API: POST /patients/appointments { doctorId, slotStart }
    B->>API: POST /patients/appointments { doctorId, slotStart }
  end

  API->>PG: BEGIN $transaction (Patient A)
  API->>PG: BEGIN $transaction (Patient B)
  PG-->>A: INSERT appointments (status='held') + outbox row -> COMMIT
  PG-->>B: Unique index violation (23505 / active slot conflict) -> ROLLBACK
  A-->>API: 201 Created (Slot held for 5 min)
  B-->>API: 409 Conflict (SLOT_UNAVAILABLE)
```

### 3. Appointment Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> held : POST /patients/appointments (5 min TTL)
  held --> confirmed : POST /patients/appointments/:id/confirm
  held --> cancelled : Patient cancel / TTL expiry / Leave cascade
  confirmed --> completed : Doctor saves clinical notes & Rx
  confirmed --> no_show : Doctor marks no-show
  confirmed --> cancelled : Patient cancel (before cutoff) / Leave cascade / Super Admin force-cancel
```

### 4. Transactional Outbox & Dead-Letter Recovery

```mermaid
flowchart LR
  Tx["Booking / Leave / Note Commit"] --> Row["outbox_events (status='pending')"]
  Row --> Poll["Worker: SELECT ... FOR UPDATE SKIP LOCKED"]
  Poll --> Send{"Delivery succeeds?"}
  Send -->|Yes| Done["status = 'sent'"]
  Send -->|No & attempts < max| Retry["Increment attempts + exponential backoff"]
  Retry --> Poll
  Send -->|No & attempts >= max| Dead["status = 'dead_letter'"]
  Dead -->|Super Admin| Requeue["POST /superadmin/outbox/:id/requeue"]
  Requeue --> Poll
```

### 5. Auth, Refresh Token Rotation & Super Admin Elevation

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser (Memory + httpOnly Cookie)
  participant Auth as /auth/*
  participant SA as /superadmin/*

  U->>Auth: POST /auth/login or /auth/demo-login
  Auth-->>U: 15m Access JWT (in memory) + Refresh Cookie (httpOnly, SHA-256 in DB)
  U->>Auth: POST /auth/refresh (rotates cookie)
  alt Stolen old refresh token replayed
    Auth-->>U: 401 Reuse Detected -> Revokes entire token family
  else Valid rotation
    Auth-->>U: New Access JWT + New Refresh Cookie
  end
  U->>SA: POST /superadmin/verify-key or /demo-unlock (Admin only)
  SA-->>U: 15m Elevated Super Admin JWT (memory only)
```

### 6. Database ER Diagram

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

## Most Important Engineering Questions & How They Are Solved

### 1. How do you guarantee zero double-bookings when two patients click the exact same slot at the same millisecond?

- **Problem:** Application-level `"SELECT ... if free then INSERT"` fails under concurrent requests because two transactions can both read the slot as free before either commits.
- **Solution:** `prisma/schema.prisma` + migrations enforce a **PostgreSQL partial unique index** (`uniq_doc_slot`) on `(doctor_id, slot_start) WHERE status IN ('held', 'confirmed')`. Even under 20 parallel requests (`tests/concurrency.test.ts`), PostgreSQL guarantees **strictly 1 winner** (`201 Created`) and rejects all racing callers (`409 Conflict`).

### 2. How do you avoid lost emails, slow AI calls, or partial failures during booking/leave cancellation?

- **Problem:** Calling SMTP, Google Calendar, or Gemini directly inside an HTTP handler slows down responses and causes state drift if the DB commits but the external call fails (or vice versa).
- **Solution:** Domain writes and `outbox_events` inserts happen inside the **same Prisma `$transaction`**. A background worker (`src/workers/outboxWorker.ts`) claims rows using `FOR UPDATE SKIP LOCKED`, processes notifications and AI/rules-based triage asynchronously, retries transient failures, and moves exhausted items to `dead_letter` for inspection and requeue.

### 3. Why can static assets cause `429 Too Many Requests` if middleware is ordered naively?

- **Problem:** Mounting `globalRateLimiter` before `express.static()` counts every HTML, CSS, JS module, and screenshot request against the API quota, causing browser refreshes to hit `429`.
- **Solution:** In `src/app.ts`, `express.static(publicDir)` and all HTML entrypoints (`/`, `/features`, `/lab`, `/architecture`, `/security`, `/design`, `/app`) are mounted **before** `app.use(globalRateLimiter)`, so rate limiting protects `/auth`, `/patients`, `/doctors`, `/admin`, `/superadmin`, and `/internal` without throttling UI asset loads.

### 4. How do you prevent XSS, privilege escalation, and IDOR across 4 roles?

- **Zero `.innerHTML`:** Every frontend file in `public/js/` constructs DOM nodes with `document.createElement` and `textContent` (verified across the codebase) alongside Helmet CSP (`script-src 'self'`, `object-src 'none'`).
- **Role-Locked Signup:** `POST /auth/register` ignores any client-supplied role and strictly creates `patient` accounts (verified in `tests/concurrency.test.ts`).
- **Route & Object-Level Guards:** `patientRoutes.ts` (`authorizeRoles('patient')`), `doctorRoutes.ts` (`authorizeRoles('doctor')`), `adminRoutes.ts` (`authorizeRoles('admin')`), `internalRoutes.ts` (`authorizeRoles('admin', 'doctor')`), and `superAdminRoutes.ts` (`authorizeRoles('admin'), verifySuperAdmin`) enforce ownership and role boundaries.

### 5. How are refresh token theft and replay attacks mitigated?

- **Solution:** Access tokens live strictly in memory (never `localStorage`). Refresh tokens are stored in `httpOnly`, `SameSite=Lax` cookies, persisted as SHA-256 hashes, rotated on every `/auth/refresh` call, and trigger immediate **token-family revocation** if a rotated token is reused.

### 6. How do you handle clinic timezones, doctor lunch breaks, and leave cascades?

- **Solution:** Doctor schedules (`workingHours`, `breakStart`, `breakEnd`, `slotDurationMin`) are anchored in the clinic's IANA timezone (`CLINIC_TIMEZONE`, default `Asia/Kolkata`) and converted safely to UTC for persistence. When an Admin schedules doctor leave, conflicting appointments are atomically cancelled inside a transaction with conflict previews and patient notifications queued in the outbox.

### 7. What separates Super Admin from regular Admin?

- **Solution:** Super Admin requires an authenticated `admin` to unlock a short-lived (15-minute) elevated JWT held only in memory, granting root-level controls:
  - **Booking Maintenance Mode** (1-click platform-wide kill-switch)
  - **Live Appointments & Holds Override** (force-cancel any appointment or release stuck holds)
  - **Outbox Queue Inspector** (inspect payloads, retry pending events, requeue `dead_letter` items)
  - **User & Session Governance** (change roles, suspend/restore, force password reset, PII anonymization, revoke individual sessions or **revoke all sessions** platform-wide)
  - **System Config Diff & Rollback** + **Compliance JSON Bundle** (including PostgreSQL `pg_database_size` telemetry)

---

## Deploy on Render (1-Click Blueprint for Resume & GitHub)

This repository includes a [`render.yaml`](render.yaml) Blueprint so recruiters and visitors can test the full app online with zero local setup:

1. In Render, click **New + → Blueprint** and select `ManavSharma23/healthcare-appointment-manager`.
2. Render automatically provisions the free **PostgreSQL** database (`pulsecare-db`), builds TypeScript, runs `prisma migrate deploy` + `prisma db seed`, generates all required secrets, and sets `DEMO_MODE=true`.
3. Once live, share the Render URL (`https://<your-service>.onrender.com`) on your GitHub repo description and resume — anyone can click **Launch Patient Demo**, **Doctor**, **Admin**, or run the **Live Lab** double-booking race directly in their browser.

_(If you are reusing an existing Render PostgreSQL database, connect a Web Service manually and set `DATABASE_URL` to your Internal Database URL with `?schema=pulsecare`.)_

---

## Local Setup

### Prerequisites

- Node.js `>= 20`
- PostgreSQL 14+ (local or via Docker)

### Quick Start

```bash
git clone https://github.com/ManavSharma23/healthcare-appointment-manager.git
cd HealthCare-App

# 1. Start PostgreSQL (or use your local Postgres service)
docker compose up -d db

# 2. Configure environment
cp .env.example .env
# Set DATABASE_URL (and secrets for production)

# 3. Install, generate Prisma client, migrate, and seed
npm ci --legacy-peer-deps
npm run db:generate
npm run db:migrate
SEED_PASSWORD="DemoPassword123" npm run db:seed

# 4. Build and start (http://localhost:4000)
npm run build
DEMO_MODE=true npm start
```

Demo accounts seeded by `prisma/seed.ts`:

- **Patient:** `patient@clinic.com`
- **Doctor:** `doctor@clinic.com` (also `mehta@clinic.com`, `rostova@clinic.com`, `lin@clinic.com`)
- **Admin / Super Admin:** `admin@clinic.com`

---

## Verification & Tests

```bash
# TypeScript strict check
npm run typecheck

# Prettier formatting check
npm run format:check

# Full test suite (30 tests across 3 files: unit, security routes, Postgres concurrency)
DATABASE_URL_TEST="postgresql://nehasharma@localhost:5432/pulsecare?schema=public" npm test
```

| Suite                           | Scope                                                                          | Verified Result   |
| ------------------------------- | ------------------------------------------------------------------------------ | ----------------- |
| `tests/unit.test.ts`            | Validation schemas, timezone slots, rules-based triage, CSV formula escaping   | `16 / 16` passing |
| `tests/security-routes.test.ts` | RBAC guards, CSP headers, auth fail-closed checks, `/config/public` leak check | `11 / 11` passing |
| `tests/concurrency.test.ts`     | 20 parallel PostgreSQL holds (1 winner), patient-only signup, leave cascade    | `3 / 3` passing   |
