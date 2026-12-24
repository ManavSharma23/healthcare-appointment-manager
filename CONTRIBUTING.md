# Contributing to PulseCare

Thank you for checking out PulseCare!

## Development Workflow
1. Branch off `main` using conventional prefixes (`feat/`, `fix/`, `docs/`, `chore/`).
2. Run typecheck, build, and tests before opening a PR:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
3. Never commit `.env`, database files, real patient data, or hardcoded credentials.
4. Update `SYSTEM_DESIGN.md` or `docs/openapi.yaml` whenever changing routes, schema, or scheduling logic.
5. Use conventional commit messages (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
