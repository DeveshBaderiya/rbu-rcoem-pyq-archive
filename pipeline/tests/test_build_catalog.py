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
                        (
                            "RAMDEOBABA UNIVERSITY\nFIRST SEMESTER B.E.\nCourse Code : CST101\n"
                            "1. (a) Derive Gauss elimination pivoting method step by step. 6(CO1/L2)\n"
                        )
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
                    (
                        "RAMDEOBABA UNIVERSITY\nCourse Code : BCA102\nTime : 3 Hours\n"
                        "Instructions to Candidates :-\n1. All questions carry equal marks."
                    )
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

    p2_cid = "bca__gen__blueprint-notice"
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
                        (
                            "RAMDEOBABA UNIVERSITY\nFIRST SEMESTER B.E.\nCourse Code : CST101\n"
                            "1. (a) Derive LU decomposition method carefully. 6\n"
                        )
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


def test_per_branch_split_latest_legacy_routing_dedup_quarantine_and_require_embeddings(tmp_path, monkeypatch):
    import pytest

    monkeypatch.setattr(bc, "TextSimilarityBackend", _FakeBackend)

    # Setup active 2025-26 CSE syllabus + old 2022-23 CSE syllabus + legacy-it syllabus
    syl_cse = tmp_path / "syllabi" / "parsed" / "be" / "cse"
    syl_cse.mkdir(parents=True)
    (syl_cse / "active_ds.json").write_text(
        json.dumps(
            {
                "course_slug": "data-structures",
                "course_code": "25CS01TH0301",
                "course_name": "Data Structures",
                "program": "B. E",
                "program_slug": "be",
                "department": "CSE",
                "dept_slug": "cse",
                "source_file": "RBU-CSE-2025-26-updated.pdf",
                "scheme_year": 2026,
                "source_date": 20250909,
                "is_latest": True,
                "units": [{"unit_number": 1, "title": "Trees", "hours": 8, "topics": ["AVL tree rotations"], "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )
    (syl_cse / "old_mp.json").write_text(
        json.dumps(
            {
                "course_slug": "microprocessors",
                "course_code": "CST304",
                "course_name": "Microprocessors",
                "program": "B. E",
                "program_slug": "be",
                "department": "CSE",
                "dept_slug": "cse",
                "source_file": "RCOEM-Non-NEP-2022-23.pdf",
                "scheme_year": 2023,
                "source_date": 20230101,
                "is_latest": False,
                "units": [{"unit_number": 1, "title": "8086", "hours": 8, "topics": ["8086 segmentation"], "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )
    syl_it = tmp_path / "syllabi" / "parsed" / "be" / "legacy-it"
    syl_it.mkdir(parents=True)
    (syl_it / "itt5001.json").write_text(
        json.dumps(
            {
                "course_slug": "compiler-design",
                "course_code": "ITT5001",
                "course_name": "Compiler Design",
                "program": "B. E",
                "program_slug": "be",
                "department": "Legacy",
                "dept_slug": "legacy-it",
                "source_file": "IT-Teaching-Scheme-Syllabus_2023-24.pdf",
                "scheme_year": 2024,
                "source_date": 20250708,
                "is_latest": True,
                "units": [{"unit_number": 1, "title": "Lexical", "hours": 8, "topics": ["Lexical analysis"], "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )

    same_ds_text = "1. Explain AVL tree rotations with insertion example. [8 Marks]\n2. Compare stack and queue. [6 Marks]"
    r_cse_1 = _make_rec("c1", "/B. E/CSE/REGULAR/SUMMER-2025/DS.pdf", "B. E", "be", "CSE", 3, "Data Structures", "data-structures", "25CS01TH0301", 2025)
    r_cse_1["page_texts"] = [same_ds_text]
    r_cse_1["ocr_engine"] = "existing-text"

    # Exact text_hash duplicate with less complete metadata (Unknown session/exam, no year)
    r_cse_dup = _make_rec("c1dup", "/B. E/CSE/OLD/DS_DUP.pdf", "B. E", "be", "CSE", 3, "Data Structures", "data-structures", "", 2025)
    r_cse_dup["metadata"]["year"] = None
    r_cse_dup["metadata"]["session"] = "Unknown"
    r_cse_dup["metadata"]["exam_type"] = "Unknown"
    r_cse_dup["metadata"]["course_code"] = None
    r_cse_dup["page_texts"] = ["1.  Explain AVL tree rotations with insertion example. [8 Marks]   2. Compare stack and queue. [6 Marks]"]
    r_cse_dup["ocr_engine"] = "existing-text"

    # Quarantined failed OCR paper in same course
    r_cse_bad = _make_rec("c1bad", "/B. E/CSE/REGULAR/SUMMER-2024/DS_LOCKED.pdf", "B. E", "be", "CSE", 3, "Data Structures", "data-structures", "25CS01TH0301", 2024)
    r_cse_bad["page_texts"] = ["1. Ignored locked text. [5 Marks]"]
    r_cse_bad["ocr_engine"] = "encrypted-locked"

    # ECS Data Structures stays separate from CSE Data Structures even with identical title
    r_ecs = _make_rec("e1", "/B. E/ECS/REGULAR/SUMMER-2025/DS.pdf", "B. E", "be", "ECS", 3, "Data Structures", "data-structures", "25EE01TP0301", 2025)
    r_ecs["page_texts"] = ["1. Explain AVL tree rotations in ECS. [8 Marks]"]
    r_ecs["ocr_engine"] = "existing-text"

    # Old CSE course with only non-latest 2022-23 syllabus -> routed to Legacy with origin_branches=['CSE']
    r_old_cse = _make_rec("m1", "/B. E/CSE/REGULAR/SUMMER-2021/MP.pdf", "B. E", "be", "CSE", 5, "Microprocessors", "microprocessors", "CST304", 2021)
    r_old_cse["page_texts"] = ["1. Explain 8086 segmentation architecture. [7 Marks]"]
    r_old_cse["ocr_engine"] = "existing-text"

    # Legacy IT course -> Legacy with origin_branches=['IT']
    r_it = _make_rec("it1", "/B. E/INFORMATION TECHNOLOGY II, III & IV YEAR/REGULAR/SUMMER-2023/CD.pdf", "B. E", "be", "INFORMATION TECHNOLOGY II, III & IV YEAR", 5, "Compiler Design", "compiler-design", "ITT5001", 2023)
    r_it["page_texts"] = ["1. Explain lexical analysis and finite automata. [6 Marks]"]
    r_it["ocr_engine"] = "existing-text"

    manifest = {
        "records": {
            r["ftp_path"]: r
            for r in (r_cse_1, r_cse_dup, r_cse_bad, r_ecs, r_old_cse, r_it)
        }
    }
    cfg = PipelineConfig(repo_root=tmp_path)
    catalog = build_web_bundle(manifest, cfg)
    by_id = {c["course_id"]: c for c in catalog["courses"]}

    # Per-branch split: CSE and ECS are separate courses
    assert "be__cse__data-structures" in by_id
    assert "be__ecs__data-structures" in by_id

    cse_ds = by_id["be__cse__data-structures"]
    assert cse_ds["is_legacy"] is False
    assert cse_ds["branches"] == ["CSE"]
    assert cse_ds["origin_branches"] == ["CSE"]
    assert cse_ds["has_syllabus"] is True
    assert cse_ds["syllabus_is_latest"] is True
    assert cse_ds["paper_count"] == 3  # all 3 papers preserved in papers[]
    assert cse_ds["question_count"] == 2  # deduped + quarantined (NOT 4 or 5!)
    assert cse_ds["marks_coverage_pct"] == 100.0

    cse_ds_shard = json.loads((cfg.web_data_dir / "courses" / "be__cse__data-structures.json").read_text(encoding="utf-8"))
    papers_by_pid = {p["paper_id"]: p for p in cse_ds_shard["papers"]}
    assert papers_by_pid["c1"]["question_count"] == 2
    assert papers_by_pid["c1dup"]["question_count"] == 2  # copied from canon_pid
    assert papers_by_pid["c1bad"]["question_count"] == 0  # quarantined
    assert papers_by_pid["c1bad"]["ocr_engine"] == "encrypted-locked"

    # Old CSE course without 2025-26 syllabus -> Legacy with origin_branches=['CSE'], unit breakdown retained
    old_mp = by_id["be__cse__microprocessors"]
    assert old_mp["is_legacy"] is True
    assert old_mp["branches"] == ["Legacy"]
    assert old_mp["origin_branches"] == ["CSE"]
    assert old_mp["has_syllabus"] is False
    assert old_mp["syllabus_is_latest"] is False
    old_mp_shard = json.loads((cfg.web_data_dir / "courses" / "be__cse__microprocessors.json").read_text(encoding="utf-8"))
    assert old_mp_shard["syllabus"] is not None
    assert len(old_mp_shard["unit_stats"]) == 1

    # Legacy IT course -> Legacy with origin_branches=['IT'] & Pagefind filter + origin
    it_cd = by_id["be__legacy-it__compiler-design"]
    assert it_cd["is_legacy"] is True
    assert it_cd["branches"] == ["Legacy"]
    assert it_cd["origin_branches"] == ["IT"]
    it_stub = (cfg.search_stubs_dir / "be__legacy-it__compiler-design.html").read_text(encoding="utf-8")
    assert "data-pagefind-filter='branch:Legacy'" in it_stub
    assert "IT" in it_stub

    # require_embeddings=True raises RuntimeError when ST is inactive
    with pytest.raises(RuntimeError, match="SentenceTransformer embeddings required"):
        build_web_bundle(manifest, cfg, require_embeddings=True)


def test_reconcile_unresolved_code_buckets_upgrades_clipped_titles(tmp_path, monkeypatch):
    monkeypatch.setattr(bc, "TextSimilarityBackend", _FakeBackend)

    p_clean = _make_rec("ed1", "/B. E/ENT/REGULAR/SUMMER-2016/DESIGN.pdf", "B. E", "be", "ENT", 7, "Design Of Electronic Equipments", "design-of-electronic-equipments", "EDT401", 2016)
    p_clean["page_texts"] = ["1. Explain thermal design of PCB traces. 6"]
    p_clip = _make_rec("ed2", "/B. E/ENT/REGULAR/SUMMER-2017/SEVENTH.pdf", "B. E", "be", "ENT", 7, "Ime Design 3 Hours", "ime-design-3-hours", "EDT401", 2017)
    p_clip["page_texts"] = ["Course Code : EDT 401\nDESIGN\n1. Design a heat sink for power transistor. 6"]

    p_th_clean = _make_rec("mt1", "/M. TECH/HEAT POWER/MAKE-UP/2016/ATD.pdf", "M. TECH", "mtech", "Heat Power", 1, "Advanced Thermodynamics", "advanced-thermodynamics", "MET501", 2016)
    p_th_clean["page_texts"] = ["1. Derive Maxwell relations. 6"]
    p_th_other = _make_rec("mt2", "/M. TECH/HEAT POWER/REGULAR/2018/CRHT.pdf", "M. TECH", "mtech", "Heat Power", 1, "Conduction And Radiation Heat Transfer", "conduction-and-radiation-heat-transfer", "MET501", 2018)
    p_th_other["page_texts"] = ["1. Derive view factor algebra. 6"]
    p_th_clip = _make_rec("mt3", "/M. TECH/HEAT POWER/REGULAR/2016/FIRST.pdf", "M. TECH", "mtech", "Heat Power", 1, "First Semester-16", "first-semester-16", "MET501", 2016)
    p_th_clip["page_texts"] = ["Course Code : MET 501\nFirst Semester\nAD\n. Tech. Examination\n‘CED THERMODYNAMICS\n1. Explain exergy destruction. 6"]

    # Ambiguous code with 2 valid candidates and only "ADVANCED" on page 1 must NOT guess
    p_mc1 = _make_rec("mc1", "/MCA/REGULAR/2018/ADB.pdf", "MCA", "mca", "General", 2, "Advanced Databases", "advanced-databases", "MCT618", 2018)
    p_mc1["page_texts"] = ["1. Compare distributed locks. 6"]
    p_mc2 = _make_rec("mc2", "/MCA/REGULAR/2019/AOR.pdf", "MCA", "mca", "General", 2, "Advanced Operation Research", "advanced-operation-research", "MCT618", 2019)
    p_mc2["page_texts"] = ["1. Formulate dual simplex problem. 6"]
    p_mc_stub = _make_rec("mc3", "/MCA/MAKE-UP/2017/2nd_Sem.pdf", "MCA", "mca", "General", 2, "2Nd Sem", "2nd-sem", "MCT618", 2017)
    p_mc_stub["page_texts"] = ["Course Code : MCT 618-2\nADVANCED\n1. State dynamic programming principle. 6"]

    manifest = {
        "records": {r["ftp_path"]: r for r in (p_clean, p_clip, p_th_clean, p_th_other, p_th_clip, p_mc1, p_mc2, p_mc_stub)}
    }
    cfg = PipelineConfig(repo_root=tmp_path)
    catalog = build_web_bundle(manifest, cfg)
    by_id = {c["course_id"]: c for c in catalog["courses"]}

    assert "be__legacy-edt__design-of-electronic-equipments" in by_id
    assert by_id["be__legacy-edt__design-of-electronic-equipments"]["paper_count"] == 2
    assert "be__legacy-edt__design" not in by_id
    assert "mtech__hp__advanced-thermodynamics" in by_id
    assert by_id["mtech__hp__advanced-thermodynamics"]["paper_count"] == 2
    assert "mtech__hp__first-semester-16" not in by_id
    assert "mca__gen__2nd-sem" in by_id  # ambiguous MCT618 preserved honestly
