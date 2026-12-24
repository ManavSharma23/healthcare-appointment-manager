# Architectural Decisions

1. **PostgreSQL + Prisma Migrations (Replacing SQLite):** Cloud Run instances are ephemeral and stateless. Switching to PostgreSQL enables native enums, `Json` columns, `@db.Date`, foreign keys, partial unique indexes (`uniq_doc_slot`), and `FOR UPDATE SKIP LOCKED` outbox processing.
2. **Modular Vanilla ES Frontend (No Bundler Overhead):** Replaced the 2,225-line `public/app.js` monolith with clean ES modules under `public/js/` (`api.js`, `dom.js`, per-role views under `views/`). Zero build step is required for static assets, and every dynamic value is rendered via `textContent` to eliminate XSS.
3. **In-Memory Access Tokens + httpOnly Refresh Cookies:** Access tokens and 15-minute `superadmin`-scoped tokens never touch `localStorage` or `sessionStorage`. Refresh tokens use `httpOnly`, `SameSite=Lax` cookies with SHA-256 hashing and reuse detection.
4. **Honest Fallback Semantics:** When SMTP, Google Calendar OAuth, or Gemini are unconfigured, the app explicitly records/displays `log` transport, `skipped` calendar sync, or `rules` triage fallback instead of faking success.
5. **Removed Admin Impersonation Token Endpoint:** Deleted `POST /admin/doctors/token` because minting passwordless tokens for arbitrary doctors violates least-privilege principles.
6. **System Font Stack & Self-Hosted SVG Assets:** Dropped the external Google Fonts request so Helmet's CSP stays strict (`default-src 'self'`) with zero third-party tracking.
