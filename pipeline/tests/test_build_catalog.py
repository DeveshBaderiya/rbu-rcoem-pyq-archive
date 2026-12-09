"""Unit tests for catalog sharding, cross-scheme merging, incremental cache, Pagefind stubs, and SEO outputs."""

from __future__ import annotations

import json
import numpy as np

import pyq_pipeline.build_catalog as bc
from pyq_pipeline.build_catalog import build_web_bundle
from pyq_pipeline.config import PipelineConfig
from pyq_pipeline.question_ai import analyze_course_questions


class _FakeBackend:
    def __init__(self, model_name: str = "fake"):
        self.model_name = model_name

    def encode_pair_space(self, texts_a, texts_b):
        emb_a = np.tile(np.array([[1.0, 0.0]], dtype=np.float32), (len(texts_a), 1)) if texts_a else np.zeros((0, 2), dtype=np.float32)
        emb_b = np.tile(np.array([[1.0, 0.0]], dtype=np.float32), (len(texts_b), 1)) if texts_b else np.zeros((0, 2), dtype=np.float32)
        return emb_a, emb_b


def _make_rec(
    paper_id: str,
    ftp_path: str,
    program: str,
    program_slug: str,
    branch: str,
    semester: int,
    course_name: str,
    subject_slug: str,
    course_code: str,
    year: int = 2024,
    questions: list[dict] | None = None,
) -> dict:
    return {
        "ftp_path": ftp_path,
        "pages": 1,
        "chars_per_page": 500,
        "low_confidence": False,
        "release_url": f"https://example.invalid/{paper_id}.pdf",
        "metadata": {
            "paper_id": paper_id,
            "ftp_path": ftp_path,
            "program": program,
            "program_slug": program_slug,
            "branch": branch,
            "raw_branch": branch,
            "semester": semester,
            "course_name": course_name,
            "subject_slug": subject_slug,
            "course_code": course_code,
            "course_id": f"{program_slug}__{subject_slug}",
            "exam_type": "Regular",
            "session": "Summer",
            "year": year,
            "max_marks": 60,
            "duration": "3 Hours",
            "release_asset_name": f"{paper_id}.pdf",
        },
        "questions": questions or [],
    }


def test_minified_shards_topic_cap_seo_pagefind_and_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(bc, "TextSimilarityBackend", _FakeBackend)

    texts_dir = tmp_path / "state" / "texts"
    texts_dir.mkdir(parents=True)
    # Paper 1 uses gzipped JSONL shard (production format) with stale manifest question to prove re-segmentation
    import gzip

    with gzip.open(texts_dir / "be.jsonl.gz", "wt", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "paper_id": "p1",
                    "page_texts": [
                        "RAMDEOBABA UNIVERSITY\nFIRST SEMESTER B.E.\nCourse Code : CST101\n"
                        "1. (a) Derive Gauss elimination pivoting method step by step. 6(CO1/L2)\n"
                    ],
                }
            )
            + "\n"
        )
    # Paper 2 uses json fallback with header/instructions-only text -> 0 questions -> emits fallback full_text_excerpt at weight 0.8
    (texts_dir / "p2.json").write_text(
        json.dumps(
            {
                "paper_id": "p2",
                "page_texts": [
                    "RAMDEOBABA UNIVERSITY\nCourse Code : BCA102\nTime : 3 Hours\n"
                    "Instructions to Candidates :-\n1. All questions carry equal marks."
                ],
            }
        ),
        encoding="utf-8",
    )

    syl_dir = tmp_path / "syllabi" / "parsed" / "be" / "fy"
    syl_dir.mkdir(parents=True)
    many_topics = [f"Topic {i:02d} Concept" for i in range(1, 20)]
    (syl_dir / "cst101.json").write_text(
        json.dumps(
            {
                "course_slug": "computational-mathematics",
                "course_code": "CST101",
                "course_name": "Computational Mathematics",
                "program": "B. E",
                "program_slug": "be",
                "department": "First Year",
                "dept_slug": "fy",
                "source_file": "be/fy/math.pdf",
                "units": [{"unit_number": 1, "title": "Linear Systems", "hours": 8, "topics": many_topics, "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )

    manifest = {
        "records": {
            "/B. E/FIRST YEAR/REGULAR/SUMMER-2024/COMPUTATIONAL_MATHEMATICS.pdf": _make_rec(
                "p1",
                "/B. E/FIRST YEAR/REGULAR/SUMMER-2024/COMPUTATIONAL_MATHEMATICS.pdf",
                "B. E",
                "be",
                "First Year",
                1,
                "Computational Mathematics",
                "computational-mathematics",
                "CST101",
                questions=[
                    {
                        "question_id": "stale_q1",
                        "paper_id": "p1",
                        "course_id": "stale__wrong",
                        "year": 2024,
                        "session": "Summer",
                        "exam_type": "Regular",
                        "page_number": 1,
                        "label": "Q1",
                        "text": "Stale bad question text",
                        "marks": 5.0,
                    }
                ],
            ),
            "/BCA/REGULAR/SUMMER-2024/EMPTY_QS.pdf": _make_rec(
                "p2",
                "/BCA/REGULAR/SUMMER-2024/EMPTY_QS.pdf",
                "BCA",
                "bca",
                "General",
                2,
                "Blueprint Notice",
                "blueprint-notice",
                "BCA102",
            ),
        }
    }

    calls: list[str] = []
    orig_analyze = analyze_course_questions

    def spy_analyze(**kwargs):
        calls.append("called")
        return orig_analyze(**kwargs)

    monkeypatch.setattr(bc, "analyze_course_questions", spy_analyze)

    cfg = PipelineConfig(repo_root=tmp_path)
    catalog = build_web_bundle(manifest, cfg)
    assert len(calls) == 2

    # Minified JSON check
    catalog_raw = (cfg.web_data_dir / "catalog.json").read_text(encoding="utf-8")
    assert "\n" not in catalog_raw

    fy_entry = next(c for c in catalog["courses"] if c["course_id"].startswith("be__fy__"))
    assert len(fy_entry["topics"]) == 12

    shard_path = cfg.web_data_dir / "courses" / f"{fy_entry['course_id']}.json"
    shard_raw = shard_path.read_text(encoding="utf-8")
    assert "\n" not in shard_raw
    shard = json.loads(shard_raw)
    assert len(shard["questions"]) == 1
    assert "Gauss elimination" in shard["questions"][0]["text"]
    assert "Stale bad" not in shard["questions"][0]["text"]
    assert "course_id" not in shard["questions"][0]

    # Pagefind stubs: filters, weights, conditional full_text_excerpt
    fy_stub = (cfg.search_stubs_dir / f"{fy_entry['course_id']}.html").read_text(encoding="utf-8")
    assert f"<meta name='course_id' content='{fy_entry['course_id']}'>" in fy_stub
    assert "data-pagefind-filter='program:B. E'" in fy_stub
    assert "data-pagefind-filter='branch:First Year'" in fy_stub
    assert "data-pagefind-filter='semester:1'" in fy_stub
    assert "data-pagefind-weight='10'" in fy_stub
    assert "data-pagefind-weight='0.8'" not in fy_stub

    p2_cid = "bca__blueprint-notice"
    p2_stub = (cfg.search_stubs_dir / f"{p2_cid}.html").read_text(encoding="utf-8")
    assert "data-pagefind-weight='0.8'" in p2_stub
    assert "Course Code : BCA102" in p2_stub

    # SEO pages & sitemap.xml
    seo_html = (tmp_path / "web" / "public" / "c" / fy_entry["course_id"] / "index.html").read_text(encoding="utf-8")
    assert len(seo_html) < 2500
    assert "property='og:title'" in seo_html
    assert "rel='canonical'" in seo_html
    assert "http-equiv='refresh'" in seo_html

    sitemap = (tmp_path / "web" / "public" / "sitemap.xml").read_text(encoding="utf-8")
    assert f"https://deveshbaderiya.github.io/projects/1249/c/{fy_entry['course_id']}/" in sitemap

    # Incremental cache hit on unchanged second build skips analyze_course_questions
    calls.clear()
    build_web_bundle(manifest, cfg)
    assert len(calls) == 0

    # Changing paper page text invalidates only that course's cache
    with gzip.open(texts_dir / "be.jsonl.gz", "wt", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "paper_id": "p1",
                    "page_texts": [
                        "RAMDEOBABA UNIVERSITY\nFIRST SEMESTER B.E.\nCourse Code : CST101\n"
                        "1. (a) Derive LU decomposition method carefully. 6\n"
                    ],
                }
            )
            + "\n"
        )
    calls.clear()
    build_web_bundle(manifest, cfg)
    assert len(calls) == 1


def test_rbu_mba_mca_and_cross_scheme_merging_with_safety_guards(tmp_path, monkeypatch):
    monkeypatch.setattr(bc, "TextSimilarityBackend", _FakeBackend)

    manifest = {
        "records": {
            # Legacy MCA + RBU MCA same subject -> merged under mca__database-management-system
            "/MCA/REGULAR/SUMMER-2023/DBMS.pdf": _make_rec(
                "m1", "/MCA/REGULAR/SUMMER-2023/DBMS.pdf", "MCA", "mca", "General", 2, "Database Management System", "database-management-system", "MCT201", 2023
            ),
            "/RBU MCA/REGULAR/SUMMER-2025/DBMS.pdf": _make_rec(
                "m2", "/RBU MCA/REGULAR/SUMMER-2025/DBMS.pdf", "RBU MCA", "rbu-mca", "General", 2, "Database Management Systems", "database-management-systems", "24MC01PC0201", 2025
            ),
            # Singular/plural & 'Engineering' prefix variant in BE CSE -> merges
            "/B. E/CSE/REGULAR/SUMMER-2023/DATA STRUCTURE.pdf": _make_rec(
                "b1", "/B. E/CSE/REGULAR/SUMMER-2023/DATA STRUCTURE.pdf", "B. E", "be", "CSE", 3, "Data Structure", "data-structure", "CST201", 2023
            ),
            "/B. E/CSE/REGULAR/SUMMER-2025/DATA STRUCTURES.pdf": _make_rec(
                "b2", "/B. E/CSE/REGULAR/SUMMER-2025/DATA STRUCTURES.pdf", "B. E", "be", "CSE", 3, "Data Structures", "data-structures", "24CS01PC0301", 2025
            ),
            # Distinct Part I vs Part II must NOT merge
            "/B. E/ME/REGULAR/SUMMER-2023/THERMODYNAMICS I.pdf": _make_rec(
                "t1", "/B. E/ME/REGULAR/SUMMER-2023/THERMODYNAMICS I.pdf", "B. E", "be", "ME", 3, "Applied Thermodynamics I", "applied-thermodynamics-i", "MET201", 2023
            ),
            "/B. E/ME/REGULAR/SUMMER-2024/THERMODYNAMICS II.pdf": _make_rec(
                "t2", "/B. E/ME/REGULAR/SUMMER-2024/THERMODYNAMICS II.pdf", "B. E", "be", "ME", 4, "Applied Thermodynamics II", "applied-thermodynamics-ii", "MET202", 2024
            ),
            # Distinct Lab vs Theory must NOT merge
            "/B. E/CSE/REGULAR/SUMMER-2024/DATA STRUCTURE LAB.pdf": _make_rec(
                "l1", "/B. E/CSE/REGULAR/SUMMER-2024/DATA STRUCTURE LAB.pdf", "B. E", "be", "CSE", 3, "Data Structure Lab", "data-structure-lab", "CSL201", 2024
            ),
        }
    }

    cfg = PipelineConfig(repo_root=tmp_path)
    catalog = build_web_bundle(manifest, cfg)
    cids = {c["course_id"] for c in catalog["courses"]}

    # RBU MCA unified into MCA
    assert "RBU MCA" not in catalog["facets"]["programs"]
    assert "MCA" in catalog["facets"]["programs"]
    mca_dbms = [c for c in catalog["courses"] if c["program"] == "MCA" and "Database" in c["course_name"]]
    assert len(mca_dbms) == 1
    assert mca_dbms[0]["paper_count"] == 2

    # Singular/plural Data Structure(s) merged, Lab kept separate
    ds_theory = [c for c in catalog["courses"] if "Data Structure" in c["course_name"] and "Lab" not in c["course_name"]]
    assert len(ds_theory) == 1
    assert ds_theory[0]["paper_count"] == 2
    assert any("Lab" in c["course_name"] for c in catalog["courses"])

    # Part I and Part II remain separate
    thermo = [c for c in catalog["courses"] if "Thermodynamics" in c["course_name"]]
    assert len(thermo) == 2
    assert len(cids) == 5
