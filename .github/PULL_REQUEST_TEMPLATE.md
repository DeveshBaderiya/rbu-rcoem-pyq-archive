## Summary
<!-- Briefly describe what this PR changes and why. -->

## Area
- [ ] Pipeline (`pipeline/`)
- [ ] Web Portal (`web/`)
- [ ] Cloudflare Worker (`worker/`)
- [ ] CI/CD Workflows (`.github/workflows/`)
- [ ] Syllabi / Docs (`syllabi/raw/`, `README.md`)

## Verification
- [ ] `pytest pipeline/tests -v`
- [ ] `cd web && npx tsc -b && npm test && npm run build`
- [ ] `cd worker && npm run typecheck && npm test && npx wrangler deploy --dry-run`
- [ ] No generated artifacts (`web/public/data/`, `web/dist/`, `state/catalog_cache/`) are committed
