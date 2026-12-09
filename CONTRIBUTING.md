# Contributing to Campus PYQ Archive

Thank you for helping improve the RBU & RCOEM PYQ Archive!

## Ways to Contribute

### 1. Request or Submit Missing Question Papers / Syllabi
- **Report a missing paper or broken PDF**: Open a [Missing or Broken PYQ / Syllabus](.github/ISSUE_TEMPLATE/missing-paper.yml) issue with the program, branch, semester, course code, and source link.
- **Contribute official syllabi**: Drop `.pdf`, `.txt`, or `.md` syllabus files into `syllabi/raw/<program>/<dept>/` (for example `syllabi/raw/be/cse/`) and open a pull request. The `Build Catalog & Search Index` workflow automatically re-parses syllabi and refreshes the portal.

### 2. Code Contributions (`pipeline/`, `web/`, `worker/`)

#### Pipeline (Python 3.11+)
```bash
python -m venv pipeline/.venv
# Windows PowerShell: .\pipeline\.venv\Scripts\Activate.ps1
# Linux/macOS:        source pipeline/.venv/bin/activate
pip install -e "./pipeline[dev]"
pytest pipeline/tests -v
```
- Lightweight watcher/FTP commands (`pyq probe`, `pyq check-ftp`, `pyq notify`) only require `pip install -e ./pipeline`.
- OCR (`pyq sync-shard`) uses `pip install -e "./pipeline[ocr]"`.
- Catalog & semantic weightage analytics (`pyq build-web`, `pyq ingest-syllabi`) use `pip install -e "./pipeline[analytics]"`.

#### Web Frontend (`web/`)
```bash
cd web
npm ci
npx tsc -b
npm test
npm run build
```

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
- Keep pull requests focused and ensure `.github/workflows/ci.yml` checks pass cleanly.
