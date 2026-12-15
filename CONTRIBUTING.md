# Contributing to Campus PYQ Archive

Thank you for helping improve the RBU & RCOEM PYQ Archive!

## Repository Policies

### Single-Contributor & Bot-Free Commit Policy
- Automated workflows (`ingest-new.yml`, `backfill-ocr.yml`, `build-catalog.yml`, `build-site.yml`) and repository maintenance commits are authored solely as **`DeveshBaderiya <DeveshBaderiya@users.noreply.github.com>`** with **zero** AI attribution trailers or automated bot co-authors in commit history.
- External community Pull Requests are always welcome and are reviewed and integrated cleanly onto `main`.

### Permanent Archival (No-PDF-Deletion) Policy
- This archive is **strictly append-only** for university question papers. Even if a file is deleted, moved, or renamed on the campus FTP server, **never** delete existing records in `state/manifest/*.json` or assets across the **78 active GitHub Releases** (`77` paginated `pyqs-*` buckets including `pyqs-be-pre2020`, plus `catalog-latest`).
- `cmd_merge_shards` only upserts records, and `check-ftp.yml` pauses auto-ingest via a mass-removal circuit breaker when `removed_count > max(100, 5% of manifest)`.

---

## Ways to Contribute

### 1. Request or Submit Missing Question Papers / Syllabi
- **Tackle current data & syllabus gaps**: See **[Issue #10](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/10)** for the audited backlog (`993` unmapped courses led by `MBA(INTEGRATED)` & older `M.Tech` tracks, unresolved codes/placeholders, `8` quarantined scans, and `795` zero-mark papers).
- **Report a missing paper or broken PDF**: Open a [Missing or Broken PYQ / Syllabus](.github/ISSUE_TEMPLATE/missing-paper.yml) issue with the program, branch, semester, course code, and source link.
- **Contribute official syllabi**: Drop `.pdf`, `.txt`, or `.md` syllabus files into `syllabi/raw/<program>/<dept>/` (for example `syllabi/raw/be/cse/`) and open a pull request. The `Build Catalog & Search Index` workflow automatically re-parses syllabi (`pyq ingest-syllabi --ocr-scanned`) and refreshes the portal.

### 2. Code Contributions (`pipeline/`, `web/`, `worker/`)

#### Environment & Architecture Overview
- **FTP Host Configuration:** CI workflows read the GitHub repository variable `vars.FTP_HOST` (and disable LAN fallback via `FTP_FALLBACK_HOST=""`). No private campus LAN IP is hardcoded in repository code. For local runs, set `FTP_HOST` (and optional `FTP_FALLBACK_HOST`) in your shell environment.
- **Manifest & Text Cache Layout:** `state/manifest/*.json` stores compact paper metadata and GitHub `release_url`s (without redundant derived `"questions"`), while full per-page extracted OCR texts live in `state/texts/*.jsonl.gz`.
- **Public-Repo GitHub Actions:** Automated OCR sharding (`12` backfill / `4` incremental shards), catalog embeddings (`BAAI/bge-small-en-v1.5`), and scheduled 10-day FTP checks depend on GitHub Actions minutes for public repositories.

#### Pipeline (Python 3.11+)
```bash
python -m venv pipeline/.venv
# Windows PowerShell: .\pipeline\.venv\Scripts\Activate.ps1
# Linux/macOS:        source pipeline/.venv/bin/activate
pip install -e "./pipeline[dev]"
ruff check pipeline
pytest pipeline/tests -v
```
- Lightweight watcher/FTP commands (`pyq probe`, `pyq check-ftp`, `pyq notify`, `pyq merge-shards`) only require `pip install -e ./pipeline` (with core `pypdf>=5.0.0`).
- OCR (`pyq sync-shard`) uses `pip install -e "./pipeline[ocr]"`.
- Catalog & semantic weightage analytics (`pyq build-web --require-embeddings`, `pyq ingest-syllabi --ocr-scanned`) use `pip install -e "./pipeline[analytics]"`.

#### Web Frontend (`web/`)
```bash
cd web
npm ci
npm run format:check
npm run lint
npx tsc -b
npm test
npm run build
npm run test:e2e
```
- Optional environment variables: `VITE_BASE_PATH` (default `/projects/1249/`), `VITE_PING_WORKER_URL` (leave empty in local/fork builds to link PDFs directly without hitting upstream Worker quota), and `VITE_STATUS_GIST_URL`.

#### Cloudflare Worker (`worker/`)
```bash
cd worker
npm ci
npm run typecheck
npm test
npx wrangler deploy --dry-run
```

## Guidelines
- Do **not** commit generated outputs (`web/public/data/`, `web/public/search-docs/`, `web/public/c/`, `web/public/sitemap.xml`, `web/dist/`, `state/catalog_cache/`).
- Keep line endings normalized to LF (`\n`) per `.gitattributes`.
- Keep pull requests focused and ensure `.github/workflows/ci.yml` (`ruff check pipeline`, `pytest`, web `lint`/`tsc`/`vitest`/`build`, worker `typecheck`/`vitest`/`wrangler`) passes cleanly.
