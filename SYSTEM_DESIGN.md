# System Design — PulseCare Clinical Appointment Platform

This document accurately reflects the implemented backend architecture in `src/` and `prisma/`.

## 1. Double-Booking Prevention & Concurrency Control

Double-booking is prevented by combining application-level transactional validation (`src/services/bookingService.ts`) with a hard **PostgreSQL partial unique index** defined in `prisma/migrations/20261224000100_constraints/migration.sql`:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_doc_slot"
ON "Appointment" ("doctor_id", "slot_start")
WHERE "status" IN ('held', 'confirmed');
```

Additional constraints in the same migration enforce:
- `slot_end > slot_start`
- `email = lower(email)`
- `slot_duration_min > 0`

Only Prisma error `P2002` (unique violation) is mapped to HTTP `409 Slot no longer available`; genuine database outages propagate cleanly as `500` with a `requestId`.

## 2. Timezone-Aware Slot Generation

`src/services/slotService.ts` is the single source of truth used by both `GET /patients/doctors/:id/slots` and `POST /patients/appointments`:
- Working hours, lunch breaks (`break_start`/`break_end`), leave dates (`@db.Date`), and day boundaries are computed in the doctor's **IANA timezone** using Luxon (DST-safe).
- Instants are stored in PostgreSQL as UTC timestamps and returned with the timezone label.
- Hold creation rejects inactive/deleted doctors, off-grid times, slots inside break windows, past slots (`min_lead_minutes`), dates beyond `max_booking_horizon_days`, patients exceeding `max_active_holds_per_patient`, and overlapping appointments for the same patient across doctors.

## 3. Appointment State Machine & Slot Hold Lifecycle

`src/services/appointmentStateMachine.ts` enforces strict lifecycle transitions:
- `held -> confirmed | cancelled`
- `confirmed -> cancelled | completed | no_show`
- `cancelled`, `completed`, `no_show` are terminal.

```mermaid
sequenceDiagram
  participant P as Patient
  participant API as Express API
  participant DB as PostgreSQL
  participant W as Worker / Cloud Scheduler

  P->>API: POST /patients/appointments
  API->>DB: TX: leave check + hold cap + conflict check + INSERT held
  DB-->>API: 201 Created (expires_at = now + hold_ttl_minutes)
  P->>API: POST /patients/appointments/:id/symptoms
  API->>DB: TX: upsert SymptomForm + enqueue OutboxEvent(ai.pre_visit_summary)
  P->>API: POST /patients/appointments/:id/confirm
  API->>DB: TX: status=confirmed + enqueue OutboxEvent(appointment.confirmed)
  W->>DB: Claim OutboxEvent (FOR UPDATE SKIP LOCKED)
  W->>DB: Deliver email + Calendar sync + async AI summary
```

### Expired Hold Cleanup
`expireHeldSlots()` preserves clinical data:
- Holds **with** related symptom forms, visit notes, or notifications are **soft-cancelled** (`status = 'cancelled'`, `cancel_reason = 'hold_expired'`).
- Empty abandoned holds with zero related rows are deleted.

## 4. Transactional Outbox & Notification Retries

Domain mutations never fire in-process `EventEmitter` side effects. Instead, they insert rows into `OutboxEvent` inside the **same database transaction**. Workers drain events atomically using PostgreSQL `FOR UPDATE SKIP LOCKED` (`src/services/outboxService.ts`), making multi-instance Cloud Run deployments safe from duplicate processing.

Email delivery (`src/services/notificationService.ts`):
- Stores the rendered `subject` and `body_html` (HTML-escaped, formatted in recipient timezone) on `Notification`.
- On failure, schedules exponential backoff retries (`1 min -> 5 min -> 15 min`).
- Once `retry_count >= max_retry_attempts` (read from persisted `SystemConfig`), transitions to terminal status **`dead`** for admin inspection.
- Manual admin retry resets status to `pending` with `retry_count = 0` and `next_retry_at = now()`, which the worker picks up and re-sends using the original stored email content.

## 5. Doctor Leave Conflict Handling

`addDoctorLeave()` executes in a single transaction:
1. Inserts `DoctorLeave` (unique on `(doctor_id, date)` -> `409 DUPLICATE_LEAVE` if repeated).
2. Finds all `held` and `confirmed` appointments inside the doctor's local day bounds (`getDayBoundsUtc`).
3. Marks them `cancelled` (`cancel_reason`) and enqueues `leave.conflict` outbox events.
4. Worker dispatches HTML-escaped reschedule emails and deletes linked Google Calendar events if synced.

## 6. FIFO Waitlist Lifecycle

1. Patients join via `POST /patients/doctors/:id/waitlist` (deduped via `@@unique([patient_id, doctor_id, preferred_date])`).
2. When a confirmed appointment is cancelled, the oldest `waiting` entry transitions to `notified` with `claim_expires_at = now + waitlist_claim_minutes` and an outbox email is enqueued.
3. If the patient holds a slot on that date, their entry becomes `claimed`.
4. Unclaimed offers past `claim_expires_at` are expired by `expireUnclaimedWaitlistOffers()` and automatically cascade to the next waiting patient.

## 7. Honest AI vs. Rules-Based Triage

`src/utils/llm.ts` wraps Gemini (`GEMINI_MODEL`, default `gemini-2.0-flash`) with a 10s timeout, retry, Zod schema validation, input sanitization, and XML-tag delimiting against prompt injection.
- Both `SymptomForm` and `VisitNote` record `ai_source` (`llm` | `rules` | `none`) alongside `ai_status`.
- When Gemini is unavailable or unconfigured, a word-boundary regex fallback (with red-flag emergency detection) runs and is **explicitly labeled** `rules` — never disguised as LLM output.
- All outputs include a non-medical-advice disclaimer.
