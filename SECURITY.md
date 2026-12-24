# Security Policy

## Scope
PulseCare is a **portfolio demonstration project**. It is **not** intended for real clinical use and must **not** store real personal health information (PHI).

## Reporting a Vulnerability
If you discover a security issue in this repository, please open a private security advisory on GitHub instead of posting exploit details publicly.

## Security Baseline
- Patient-only self-registration with password complexity rules.
- Ownership checks (IDOR protection) across all patient and doctor endpoints.
- Environment-validated secrets (no hardcoded JWT or Super Admin fallbacks).
- Refresh token rotation with family-wide reuse revocation.
- Protected `/internal/cron/*` endpoints (`x-cron-secret` or Google OIDC).
- Formula-injection-safe CSV exports and AES-256-GCM encrypted OAuth token storage.
