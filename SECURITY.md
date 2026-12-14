# Security Policy

## Supported Scope

Security updates apply to the `main` branch of `DeveshBaderiya/rbu-rcoem-pyq-archive`, covering:
- **Ingestion & Analytics Pipeline (`pipeline/`)**
- **Static Web Portal (`web/`)**
- **Cloudflare Worker Proxy (`worker/`)**
- **GitHub Actions Workflows (`.github/workflows/`)**

## Security Architecture & Guardrails

1. **Workflow Supply-Chain Pinning & Least Privilege:**
   - All third-party `actions/*` steps in `.github/workflows/*.yml` are pinned to full 40-character commit SHAs.
   - `permissions:` are scoped at the job level (defaulting to `contents: read` where write access is unnecessary).
   - Workflow inputs and branch metadata are passed via `env:` bindings rather than direct shell interpolation.
   - Portfolio deployment (`build-site.yml`) authenticates with `GIT_ASKPASS` instead of embedding tokens in git remote URLs.

2. **Cloudflare Worker Hardening (`worker/`):**
   - `POST /` enforces strict `Origin` allowlisting (`ALLOWED_ORIGIN` + local `localhost`/`127.0.0.1` dev origins), Cloudflare `PING_RATE_LIMITER` (`5` requests / `60s` per IP), fail-closed `503` checks on GitHub Actions run status, positive-finite cooldown bounds, and sanitized upstream errors.
   - `GET /pdf` enforces `PDF_RATE_LIMITER` (`60` requests / `60s` per IP), strict URL allowlisting (`https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/.../*.pdf`), query-string stripping, origin-restricted CORS (no open `*` CORS relay), `Vary: Origin, Range`, `X-Content-Type-Options: nosniff`, and `Cross-Origin-Resource-Policy: cross-origin`.

3. **Static Frontend (`web/`):**
   - Zero backend database, zero user credentials, and strict Content Security Policy (`<meta http-equiv="Content-Security-Policy">`).

4. **Permanent Archival Integrity:**
   - `check-ftp.yml` enforces a mass-removal circuit breaker (`removed_count > max(100, int(0.05 * total_records))`) so partial or renamed FTP trees never trigger automated ingest runs. Existing manifest records and Release PDFs are never deleted.

## Reporting a Vulnerability

Please **do not** report security vulnerabilities, exposed secrets, or Worker/Actions bypasses through public GitHub Issues.

Instead, report them privately via:
- **GitHub Security Advisories:** https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/security/advisories/new
- **Direct Email:** `DeveshBaderiya@users.noreply.github.com`

Include reproduction steps, affected files or endpoints, and potential impact. Reports are acknowledged as soon as possible. For third-party PDF takedown requests (non-security content inquiries), see [`DISCLAIMER.md`](DISCLAIMER.md).
