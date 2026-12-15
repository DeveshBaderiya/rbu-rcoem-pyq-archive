<div align="center">

# Campus PYQ Archive — RBU & RCOEM Nagpur Exam Papers

**OCR-searchable previous year question papers (PYQs), official syllabus unit-weightage analytics, and repeated-question clustering for Ramdeobaba University (RBU), Nagpur & Shri Ramdeobaba College of Engineering and Management (RCOEM).**

[![Live Portal](https://img.shields.io/badge/Live%20Archive-deveshbaderiya.github.io%2Fprojects%2F1249-0ea5e9?style=for-the-badge&logo=githubpages&logoColor=white)](https://deveshbaderiya.github.io/projects/1249/)
[![CI](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/ci.yml/badge.svg)](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/ci.yml)
[![Build & Deploy Archive Site](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/build-site.yml/badge.svg)](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/build-site.yml)
[![Check FTP & Notify on Changes](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/check-ftp.yml/badge.svg)](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/actions/workflows/check-ftp.yml)
[![GitHub Stars](https://img.shields.io/github/stars/DeveshBaderiya/rbu-rcoem-pyq-archive?style=flat&logo=github)](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/stargazers)
[![GitHub Last Commit](https://img.shields.io/github/last-commit/DeveshBaderiya/rbu-rcoem-pyq-archive?style=flat&logo=git)](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/commits/main)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b?style=flat)](LICENSE)

![Papers Indexed](https://img.shields.io/badge/PYQ%20PDFs-12%2C742-16a34a?style=flat-square)
![Extracted Questions](https://img.shields.io/badge/Extracted%20Questions-213%2C856-2563eb?style=flat-square)
![Courses Indexed](https://img.shields.io/badge/Courses%20Indexed-1%2C834-0284c7?style=flat-square)
![Years Covered](https://img.shields.io/badge/Exam%20Sessions-2011%E2%80%932026-7c3aed?style=flat-square)
![Tech Stack](https://img.shields.io/badge/Stack-Python%203.12%20%7C%20React%2019%20%7C%20Pagefind%20%7C%20Cloudflare%20Workers-111827?style=flat-square)

[Explore Live Archive](https://deveshbaderiya.github.io/projects/1249/) •
[Coverage & Departments](#programs--department-coverage) •
[Known Issues & Backlog](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/10) •
[Architecture](#architecture) •
[Contributing](#contributing--missing-papers) •
[FAQ](#frequently-asked-questions) •
[Star History](#star-history)

<br />

<a href="https://deveshbaderiya.github.io/projects/1249/">
  <img src="web/public/og-preview.png" alt="Campus PYQ Archive Portal Preview" width="840" />
</a>

</div>

---

## Overview

**Campus PYQ Archive** indexes **12,742 scanned and digital question papers** (**213,856 deduplicated clean questions** across **1,834 courses**, **2011–2026**) from **Ramdeobaba University (RBU), Nagpur** (formerly **Shri Ramdeobaba College of Engineering and Management / RCOEM**). Every paper is fetched from the campus FTP archive, enhanced with an invisible `Ctrl+F`-searchable OCR text layer via `OCRmyPDF` + `Tesseract`, mapped unit-by-unit against official university syllabi, and published as a fast static web portal with client-side full-text search — with **zero paid servers or databases**.

### Key Capabilities

- **Permanent Append-Only PDF Archive:** All **12,742** indexed PDFs and **78** active GitHub Releases (**77** paginated `pyqs-*` PDF buckets `<= 1,000` assets each including `pyqs-be-pre2020`, plus `catalog-latest`) are **never deleted** — even when older files are removed or renamed on the campus FTP server.
- **Full-Text Searchable OCR PDFs & Quarantine Badges:** Converts image-only exam scans into `Ctrl+F`-searchable PDFs while preserving digital-native papers untouched, and flags unreadable/locked scans (`8` quarantined PDFs) in the UI while excluding them from question analytics.
- **Client-Side Instant Search (Pagefind) & Browser PDF Reader:** Searches question text, course codes, syllabus topics, and paper excerpts directly in the browser via Pagefind, with a built-in `pdf.js` `<dialog>` viewer and a course-name search tip banner/popup.
- **Syllabus Unit Weightage Analytics:** Maps extracted questions against **110 official RBU/RCOEM syllabus PDFs** (**107** parsed → **4,989** parsed syllabus files / **3,473** unique deduplicated syllabi; **841 / 1,834** courses mapped so far) using `BAAI/bge-small-en-v1.5` embeddings + `BM25` scoring, lift-based unit tiers (`High` / `Medium` / `Standard`), explicit marks coverage transparency (`64.9%`), and interactive year-bar weightage filtering.
- **Repeated Question Clustering & Clean Branch Routing:** Groups recurring past exam questions across years (`2011–2026`, excluding within-course duplicate-hash copies and exam instruction boilerplate), keeps overlapping courses across branches (`CSE` vs `ECS`) distinct, and restricts **`Legacy`** strictly to closed/phased-out college branches (`Biomedical`, `EDT`, `EN`, `IT`, `Industrial`) with origin branch tags preserved.
- **Rate-Limited FTP Watcher & Mass-Removal Guard:** Monitors the campus FTP every **10 days** (`17 3 1,11,21 * *`), pauses auto-ingest if a mass-removal circuit breaker trips (`> max(100, 5%)`), and supports on-demand checks via a Cloudflare Worker (`PING_RATE_LIMITER` + `PDF_RATE_LIMITER`, Origin allowlisting, and **90m** / **10d** workflow cooldowns).

---

## Programs & Department Coverage

| Metric | Current Archive Value |
|---|---|
| Total Archived Question Papers | **12,742** (`2011–2026`, append-only / zero deletion) |
| Total Courses Indexed | **1,834** (`1,438` active branch courses · `396` closed `Legacy` branch courses) |
| Total Clean Questions Indexed | **213,856** *(deduplicated & boilerplate-filtered in live catalog)* |
| Degree Programs Covered | **7** (`B.E / B.Tech`, `M.Tech`, `MBA (Integrated)`, `MBA`, `MCA`, `BCA`, `BBA`) |
| Official Syllabus Files | **110 PDFs** under `syllabi/raw/` (**107** parsed → **4,989** JSONs / **3,473** unique syllabi) |
| Active GitHub Releases | **78** (**77** paginated `pyqs-*` PDF buckets `<= 1,000` assets + `catalog-latest`) |

### Programs Breakdown

| Program | Courses | Archived Papers | Department Structure |
|---|---:|---:|---|
| **B.E. / B.Tech** | **1,168** | **8,757** | Active branches: **`CSE`** *(CS, AIML, AIDS, Cyber Security, Data Science, DSA & CS OE)*, **`ECS`**, **`ECE`**, **`EE`** *(incl. Electrical AI & Applications)*, **`CE`** *(incl. Civil & Infrastructure)*, **`ME`** *(incl. Automation & Smart Mfg)*, **`RAI`**, separated **`First Year`** *(Sem 1 & 2)*, **`Common`**, and closed-branch **`Legacy`** *(origin tags: `IT`, `EN`, `EDT`, `Industrial`, `Biomedical`)* |
| **M.Tech** | **316** | **1,447** | `CSE`, `AIML`, `CE`, `EE`, `RAI`, `VLSI Design`, `Structural`, `Geotechnical`, `Power Electronics`, `Industrial`, `Heat Power`, `Environmental`, `Construction Mgmt`, `Electric Vehicle Tech`, `Open Elective` |
| **MBA** *(incl. RBU MBA)* | **119** | **1,039** | `General` |
| **MBA (Integrated)** | **118** | **931** | `General` *(Sem 1–10)* |
| **MCA** *(incl. RBU MCA)* | **73** | **454** | `General` |
| **BCA** | **20** | **66** | `General` |
| **BBA** | **20** | **48** | `General` |

### Current Data Health & Known Gaps ([Issue #10](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/10))

> **Tip for students:** Searching directly by **course name** (e.g., `Computer Networks` or `Data Structures`) is preferred right now so papers with missing course codes or unmapped syllabi aren't missed.

- **Syllabus Mapping (`841 / 1,834` mapped — `45.9%`):** `205` courses match latest-scheme syllabi and `636` match older-scheme syllabi; **`993` courses** are still unmapped (notably `MBA (Integrated)` `118/118`, older `M.Tech` tracks `249/315`, and legacy/older B.E./MBA/MCA subjects), and `3` programme-scheme-only PDFs contain credit tables without unit descriptions.
- **Metadata & Marks Coverage:** Across `12,742` raw records, `102` lack course codes, `219` lack semesters, `60` lack years, and `2` grouped courses still carry placeholder names; explicit question marks are extracted on **`64.9%`** (`144,856 / 223,267`) of clean questions (`795` papers fall back to default mark weighting), with `8` non-searchable/quarantined scans (`6` encrypted-locked, `1` unreadable, `1` OCR fallback) visibly flagged in the UI.
- Full audit checklist and next cleanup milestones are tracked in **[Issue #10](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/10)**.

### Standardized PDF Filename Convention

Every PDF across GitHub Releases follows an 8-part URL-safe structure:

```text
<program>_<dept>_<course>_<coursecode>_sem<n>_<examtype>_<year-session>_<counter>.pdf
```

Examples:
- `be_cse_data-structure-and-program-design_cst201_sem3_makeup_2013-summer_1.pdf`
- `be_ee_electric-vehicle-fundamentals_24ee07ht0301_sem3_makeup_2025-winter_1.pdf`
- `be_fy_engineering-physics_pht101_sem2_regular_2023-summer_1.pdf`
- `mtech_vlsi_nanoelectronics_ent602_sem3_makeup_2017-winter_1.pdf`

---

## Architecture

> **Public-Repository CI Dependency:** Automated OCR sharding, catalog embedding generation (`BAAI/bge-small-en-v1.5`), and 10-day FTP polling rely on GitHub Actions' free minutes for **public repositories**. Private forks should limit workflow triggers or run `pyq` commands locally.

```mermaid
flowchart LR
    FTP["Campus FTP Server<br/>(vars.FTP_HOST)"] -->|"10-day cron or<br/>manual worker trigger"| GHA["GitHub Actions<br/>Check & Ingest Shards"]
    GHA -->|"OCRmyPDF + Tesseract"| REL["GitHub Releases<br/>(12,742 PDFs across 77 tags)"]
    GHA -->|"Append-only manifests + texts"| GIT["Git Repository<br/>state/manifest/ + state/texts/"]
    SYL["syllabi/raw & parsed<br/>(110 PDFs / 3,473 unique syllabi)"] --> CAT["build-catalog.yml<br/>BGE + BM25 + Incremental Cache"]
    GIT --> CAT
    CAT -->|"catalog-latest Release (#78)<br/>(JSON + Pagefind stubs + SEO)"| SITE["build-site.yml<br/>Vite + Pagefind (~1m web deploys)"]
    SITE -->|"Deploy /projects/1249"| WEB["GitHub Pages Portal<br/>deveshbaderiya.github.io/projects/1249"]
    WEB -->|"POST / & GET /pdf"| CFW["Cloudflare Worker<br/>(Rate Limit + Origin CORS + 90m/10d Lock)"]
    CFW -->|"workflow_dispatch"| GHA
```

### Repository Structure

- **[`pipeline/`](pipeline/)** *(Python 3.11+)*:
  - [`ftp_crawler.py`](pipeline/src/pyq_pipeline/ftp_crawler.py): Resilient Microsoft IIS / Unix FTP crawler (`cp1252` fallback, exponential backoff, explicit `parallel` traversal), atomic sharded manifest store (`state/manifest/<program>-<year>.json`), and diff engine.
  - [`ocr_worker.py`](pipeline/src/pyq_pipeline/ocr_worker.py): `OCRmyPDF` + `Tesseract` runner (`300s` timeout guard, truncated stderr diagnostics) with `PyMuPDF` embedded-text fast path and local `rapidocr-onnxruntime` fallback.
  - [`metadata.py`](pipeline/src/pyq_pipeline/metadata.py) & [`naming.py`](pipeline/src/pyq_pipeline/naming.py): Merges FTP cues with Page-1 exam headers, preserves `Legacy` origin branch marks, separates `First Year` `sem1`/`sem2`, and prevents asset collisions.
  - [`syllabus_parser.py`](pipeline/src/pyq_pipeline/syllabus_parser.py): Parses handbooks (including colonless RBU tables and OCR on scanned handbooks via `--ocr-scanned`, with `pypdf` fallback) under `syllabi/raw/<program>/<dept>/` into `syllabi/parsed/`.
  - [`question_ai.py`](pipeline/src/pyq_pipeline/question_ai.py): Segments extracted exam papers into numbered questions + marks, maps topics with `BAAI/bge-small-en-v1.5` + `BM25`, and computes unit weightage & repeated clusters.
  - [`release_sync.py`](pipeline/src/pyq_pipeline/release_sync.py) & [`rename_releases.py`](pipeline/src/pyq_pipeline/rename_releases.py): Uploads PDFs (`120s` `gh` timeout, `--latest=false`) with automatic `-p2`..`-p12` overflow handling past GitHub's `1,000`-asset release cap.
  - [`build_catalog.py`](pipeline/src/pyq_pipeline/build_catalog.py): Generates course JSON bundles (`web/public/data/`), Pagefind full-text HTML stubs (`web/public/search-docs/`), and SEO outputs (`web/public/c/`, `web/public/sitemap.xml`) with incremental caching.
- **[`web/`](web/)**: React 19 + TypeScript 5 + Vite 6 + Pagefind static frontend (`pdf.js` `<dialog>` viewer, course-name search tip popup, Vitest + Playwright E2E suite) deployed to `https://deveshbaderiya.github.io/projects/1249/`.
- **[`worker/`](worker/)**: Cloudflare Worker (`wrangler`) proxy with dual `[[ratelimits]]` (`PING_RATE_LIMITER` & `PDF_RATE_LIMITER`), strict Origin allowlisting on both `/` and `/pdf`, fail-closed GitHub Actions lock, and `/health` status reporting.
- **[`.github/workflows/`](.github/workflows/)**: SHA-pinned workflows (`ci.yml`, `build-catalog.yml`, `build-site.yml`, `check-ftp.yml`, `ingest-new.yml`, `backfill-ocr.yml`, `probe-ftp.yml`).

---

## Local Development & CLI Usage

### Pipeline Setup (Python 3.11+)

```bash
python -m venv pipeline/.venv
# Windows PowerShell: .\pipeline\.venv\Scripts\Activate.ps1
# Linux/macOS:        source pipeline/.venv/bin/activate
pip install -e "./pipeline[dev]"
# Optional extras: [ocr] for OCRmyPDF, [analytics] for sentence-transformers + PyMuPDF
```

Common CLI commands:

```bash
# Test connectivity & list FTP roots (requires FTP_HOST env var or --host)
pyq probe --host <ftp-host>

# Diff live FTP tree against state/manifest/
pyq check-ftp --status-out state/ftp-diff.json

# Re-parse raw syllabi (syllabi/raw/<program>/<dept>/) into syllabi/parsed/
pyq ingest-syllabi --ocr-scanned

# Build static web JSON catalog & Pagefind search stubs (strict BGE embeddings)
pyq build-web --require-embeddings

# Dry-run standardized GitHub Release filenames
pyq rename-releases --offline
```

Run lint and tests cleanly:

```bash
ruff check pipeline
pytest pipeline/tests -v
```

### Frontend (`web/`)

```bash
cd web
npm ci
npm run format:check
npm run lint
npx tsc -b
npm test
npm run build   # runs tsc -b, vite build, pagefind --site dist, and cleans dist/search-docs
npm run test:e2e
```

### Cloudflare Worker (`worker/`)

```bash
cd worker
npm ci
npm run typecheck
npm test
npx wrangler deploy --dry-run
```

### Contributing & Missing Papers

- **Missing or broken PYQ/Syllabus?** Submit a structured request via the [Missing or Broken PYQ / Syllabus](.github/ISSUE_TEMPLATE/missing-paper.yml) issue template.
- **Adding New Syllabi:** Drop `.pdf`, `.txt`, or `.md` syllabus files into `syllabi/raw/<program>/<dept>/` (for example `syllabi/raw/be/cse/`) and open a pull request or push to `main`. [`build-catalog.yml`](.github/workflows/build-catalog.yml) detects `syllabi/raw/` changes, updates `syllabi/parsed/`, rebuilds the catalog bundle, and triggers [`build-site.yml`](.github/workflows/build-site.yml).
- See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md) for guidelines and private security reporting.

---

## Frequently Asked Questions

**What university papers are indexed in Campus PYQ Archive?**
The archive covers previous year question papers from **Ramdeobaba University (RBU), Nagpur** and its predecessor autonomous institute **RCOEM (Shri Ramdeobaba College of Engineering and Management)** spanning **2011 to 2026** across 7 undergraduate and postgraduate programs (**12,742** PDFs total).

**Are old PDFs ever deleted if the campus FTP server removes or reorganizes folders?**
No. The archive follows a strict **no-PDF-deletion** policy: all **12,742** existing manifest records and all **77** PYQ GitHub Releases (including `pyqs-be-pre2020`) are preserved permanently even if source files disappear from FTP, and `check-ftp.yml` pauses automated ingest if a mass-removal anomaly is detected.

**Are scanned image PDFs searchable?**
Yes. Every scanned PDF without an embedded text layer is processed in parallel on GitHub Actions using `OCRmyPDF` and `Tesseract`, embedding an invisible selectable `Ctrl+F` text layer directly inside the downloadable PDF as well as indexing every question in Pagefind (any encrypted/unreadable file that fails OCR is flagged cleanly in the UI).

**How are `First Year`, branch courses, and `Legacy` papers organized?**
In `B.E / B.Tech`, `AIML`, `AIDS`, `Cyber Security`, `Data Science`, `DSA`, and CS Open Electives are organized under **`CSE`**, department-specific Open Electives are grouped under their owning department (`CSE`, `ECS`, `ECE`, `EE`, `CE`, `ME`, `RAI`), **`First Year`** courses stay separated, overlapping courses across branches (`CSE` vs `ECS`) stay separate, and **`Legacy`** is reserved strictly for closed/phased-out college branches (`IT`, `EN`, `EDT`, `Industrial`, `Biomedical`) with their origin branch marks preserved. Active branches (`CSE`, `ECS`, `ECE`, `EE`, `CE`, `ME`, `RAI`, etc.) keep their courses in their own branch filter regardless of syllabus mapping status.

**Does the archive require any paid backend servers or databases?**
No. PDFs are stored on public GitHub Releases, manifests and OCR caches live in Git (`state/manifest/` and `state/texts/`), search runs client-side with Pagefind on GitHub Pages, and on-demand FTP checks run through Cloudflare Workers' free tier (public-repo Actions depend on GitHub's free public-repo runner minutes).

---

## License & Attribution

- **Codebase & Portal:** Licensed under the standard [`MIT License`](LICENSE) — free to use, fork, and adapt. Please credit **[Devesh Baderiya](https://github.com/DeveshBaderiya)** and link back to [`DeveshBaderiya/rbu-rcoem-pyq-archive`](https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive) (see [`DISCLAIMER.md`](DISCLAIMER.md)).
- **University PDFs & Syllabi Disclaimer:** All previous year question papers and syllabus documents belong to their respective institution (**Ramdeobaba University (RBU) / RCOEM, Nagpur**), not the repository author, and are indexed strictly for educational student access. See [`DISCLAIMER.md`](DISCLAIMER.md) for takedown contact details.

---

## Star History

<a href="https://www.star-history.com/#DeveshBaderiya/rbu-rcoem-pyq-archive&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DeveshBaderiya/rbu-rcoem-pyq-archive&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=DeveshBaderiya/rbu-rcoem-pyq-archive&type=Date" />
   <img alt="Star History Chart for DeveshBaderiya/rbu-rcoem-pyq-archive" src="https://api.star-history.com/svg?repos=DeveshBaderiya/rbu-rcoem-pyq-archive&type=Date" />
 </picture>
</a>
