"""Unit tests for RBU/RCOEM syllabus parsing, boilerplate stripping, and OCR fallback."""

from __future__ import annotations

import sys
import types
from types import SimpleNamespace

import pyq_pipeline.syllabus_parser as sp
from pyq_pipeline.syllabus_parser import (
    _clean_extracted_text,
    _parse_units_from_block,
    parse_syllabus_text,
    read_syllabus_text,
)


def test_parse_rbu_25_numeric_table_handbook_and_reject_stubs():
    raw_handbook = """
    Scheme and Syllabus
    B. Tech. in Electronics and Computer Science
    12 | P a g e
    Course Code Category Title L T P C
    COURSE Code Course
    Students will understand digital systems
    25HS04PR0202 HS Engineering Mathematics (II) 3 1 0 4
    Unit I: Linear Algebra (8 Lectures) CO1, CO2
    \uf0b7 Matrix Rank, Eigenvalues (Cayley-Hamilton), System of Equations)
    Unit II: Differential Equations (7 Lectures)
    \u2022 Exact equations; Cauchy-Euler equation
    Text / References:
    1. B.S. Grewal, Higher Engineering Mathematics
    ReferenceMaterial:
    2. Erwin Kreyszig

    24EC02PC0301 PC Signal Processing (Elective) 3 0 0 3
    Unit I: Sampling Theory (6 Lectures)
    Sampling theorem; aliasing; Nyquist rate
    Assessment Pattern:
    MSE 30 marks, ESE 70 marks
    Lab Syllabus:
    List of Experiments
    1. Verify sampling theorem using MATLAB
    """
    syllabi = parse_syllabus_text(raw_handbook, "syllabi/raw/be/ecs/ecs-sem3.pdf")
    codes = [s.course_code for s in syllabi]
    assert "25HS04PR0202" in codes
    assert "24EC02PC0301" in codes
    assert "COURSE" not in codes
    assert not any(s.course_name.lower() in {"code", "course", "to"} or "students will" in s.course_name.lower() for s in syllabi)

    math_syl = next(s for s in syllabi if s.course_code == "25HS04PR0202")
    assert len(math_syl.units) == 2
    assert math_syl.units[0].title == "Linear Algebra"
    assert "P a g e" not in math_syl.units[0].title
    assert "CO1" not in math_syl.units[0].title
    topics0 = " | ".join(math_syl.units[0].topics)
    assert "(Cayley-Hamilton)" in topics0
    assert "System of Equations)" not in topics0  # unbalanced trailing ')' stripped
    assert "System of Equations" in topics0
    assert "Grewal" not in " | ".join(u.title + " ".join(u.topics) for u in math_syl.units)

    sig_syl = next(s for s in syllabi if s.course_code == "24EC02PC0301")
    sig_all = " ".join(sig_syl.units[0].topics)
    assert "Assessment Pattern" not in sig_all
    assert "MATLAB" not in sig_all


def test_clean_extracted_text_and_bullet_splitting():
    cleaned = _clean_extracted_text("15 | P a g e\n\u200bTopic\u00a0Alpha\n\uf0b7 Topic One \u2022 Topic Two")
    assert "P a g e" not in cleaned
    assert "\u200b" not in cleaned

    units = _parse_units_from_block(
        "Scheme and Syllabus\nUnit 1: Graph Algorithms (9 Lectures)\n\uf0b7 BFS, DFS; Shortest Path (Dijkstra)\n"
    )
    assert len(units) == 1
    assert units[0].title == "Graph Algorithms"
    assert "Scheme and Syllabus" not in units[0].title
    assert any("Dijkstra)" in t for t in units[0].topics)


def test_read_syllabus_text_triggers_ocr_below_100_chars_per_page(tmp_path, monkeypatch):
    pdf_path = tmp_path / "scanned.pdf"
    pdf_path.write_bytes(b"%PDF-1.4 fake")

    class FakePage:
        def __init__(self, txt: str):
            self._txt = txt

        def get_text(self, mode: str = "text") -> str:
            return self._txt

    class FakeDoc:
        def __enter__(self):
            return [FakePage("P a g e 1"), FakePage("P a g e 2")]

        def __exit__(self, *args):
            return False

    fake_pymupdf = types.ModuleType("pymupdf")
    fake_pymupdf.open = lambda path: FakeDoc()
    monkeypatch.setitem(sys.modules, "pymupdf", fake_pymupdf)

    ocr_called: list[str] = []

    def fake_process_pdf(src, out_pdf, min_chars_for_digital_pdf=40):
        ocr_called.append(str(src))
        return SimpleNamespace(full_text="Course Code: CST201\nUnit I: Data Structures\nArrays, Linked Lists")

    monkeypatch.setattr(sp, "process_pdf", fake_process_pdf)

    text_with_ocr = read_syllabus_text(pdf_path, ocr_if_scanned=True)
    assert len(ocr_called) == 1
    assert "CST201" in text_with_ocr

    ocr_called.clear()
    text_no_ocr = read_syllabus_text(pdf_path, ocr_if_scanned=False)
    assert len(ocr_called) == 0
    assert "CST201" not in text_no_ocr


def test_colonless_multiline_headers_and_unanchored_noise_rejection():
    sample = """
    Course Code ITT5001
    Category PCC
    Course Title Compiler Design
    Course Outcomes:
    On successful completion of this course, students will be able to:
    1. Understand lexical analysis.
    Unit I: Lexical Analysis [8 Hrs]
    Finite automata; Lex and Flex; Symbol table organization.

    "Principles of Compiler Design", Addison-Wesley, 1986, Springer Edition.
    https://www.example.edu/compilers
    performed from the following list of experiments
    Course Code
    25EE01TP0101
    Category
    Engineering Science Course
    Course Title
    Basic Electronics and Computer Fundamentals
    Course Objective:
    By the end of this course, students will understand semiconductor diodes.
    Unit I: Circuit Elements [6 Hrs]
    Ohm law; Kirchhoff laws; Star-delta transformation.
    """
    parsed = parse_syllabus_text(sample, "be_ecs_2025_26.pdf")
    assert len(parsed) == 2
    by_code = {s.course_code: s for s in parsed}
    assert by_code["ITT5001"].course_name == "Compiler Design"
    assert by_code["25EE01TP0101"].course_name == "Basic Electronics and Computer Fundamentals"

    noisy = """
    Course Code: MBA101
    At the end of this course, learners will analyze financial statements.
    Unit I: Accounting [6 Hrs]
    Balance sheet; Cash flow statement.

    Course Code: MBA102
    https://www.codecademy.com/learn/learn-python-3
    Unit I: Python Basics [6 Hrs]
    Variables; Loops; Functions.

    Course Code: MBA103
    Reinartz, Wiley Publications, 2021 Edition
    Unit I: Analytics [6 Hrs]
    Regression; Clustering.

    Course Code: MBA104
    performed from the following list of experiments
    Unit I: Experiments [6 Hrs]
    Lab one; Lab two.

    Course Code: MBA105
    and the use of brand elements in retail marketing
    Unit I: Branding [6 Hrs]
    Brand equity; Positioning.
    """
    noisy_parsed = parse_syllabus_text(noisy, "mba_2025_26.pdf")
    for s in noisy_parsed:
        low = s.course_name.lower()
        assert "will" not in low
        assert "http" not in low
        assert "wiley" not in low
        assert "experiments" not in low
        assert not s.course_name[0].islower()


def test_read_syllabus_text_falls_back_to_pypdf_on_wdac_and_parses_real_ecs_it(tmp_path, monkeypatch):
    from pathlib import Path

    from pypdf import PdfWriter

    pdf_path = tmp_path / "fallback.pdf"
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    with pdf_path.open("wb") as fh:
        writer.write(fh)

    class _BlockedPymupdf:
        def open(self, _p):
            raise OSError("Windows WDAC blocked _mupdf.pyd")

    monkeypatch.setitem(sys.modules, "pymupdf", _BlockedPymupdf())
    assert read_syllabus_text(pdf_path, ocr_if_scanned=False) == ""

    repo_root = Path(__file__).resolve().parents[2]
    ecs_pdf = repo_root / "syllabi" / "raw" / "be" / "ecs" / "RBU_ECS_2025_26_-IBM_ECS-updated-on-8th-Aug.pdf"
    it_pdf = repo_root / "syllabi" / "raw" / "be" / "legacy-it" / "IT-Teaching-Scheme-Syllabus_2023-24_NEP-V-VI.pdf"
    if ecs_pdf.exists():
        ecs_parsed = parse_syllabus_text(read_syllabus_text(ecs_pdf, ocr_if_scanned=False), ecs_pdf.name)
        assert len(ecs_parsed) >= 20
        assert any(s.course_code == "25EE01TP0101" and "Basic Electronics" in s.course_name for s in ecs_parsed)
    if it_pdf.exists():
        it_parsed = parse_syllabus_text(read_syllabus_text(it_pdf, ocr_if_scanned=False), it_pdf.name)
        assert len(it_parsed) >= 12
        assert any(s.course_code == "ITT5001" and s.course_name == "Compiler Design" for s in it_parsed)


def test_syllabus_version_ranking_ingest_load_and_latest_lookup(tmp_path):
    import json

    from pyq_pipeline.syllabus_parser import (
        extract_syllabus_scheme_year,
        extract_syllabus_source_date,
        ingest_syllabi_directory,
        load_parsed_syllabi,
        lookup_syllabus,
    )

    assert extract_syllabus_scheme_year("RBU-CSE-2025-26-updated.pdf") == 2026
    assert extract_syllabus_scheme_year("2024-2028-BCA-Course-Book_07.07.2025.pdf") == 2028
    assert extract_syllabus_scheme_year("MBA-2025-27-Scheme-Syllabus-2.pdf") == 2027
    assert extract_syllabus_scheme_year("NEP-III-year.pdf", "To be implemented from Session: 2023-24") == 2024

    assert extract_syllabus_source_date(source_name="EC_RBU_2025-26_05-August-2025.pdf", scheme_year=2026) == (20250805, True)
    assert extract_syllabus_source_date(source_name="RBU_ECS_2025_26-updated-on-8th-Aug.pdf", scheme_year=2026) == (20250808, True)
    assert extract_syllabus_source_date(source_name="2024-2028-BCA-Course-Book_07.07.2025.pdf", scheme_year=2028) == (20250707, True)
    assert extract_syllabus_source_date(source_name="MCAAIML-Coursebook-2025-26-2572025-.pdf", scheme_year=2026) == (20250725, True)
    assert extract_syllabus_source_date(source_name="MCAAIML-coursebook-2024-25-2352025.pdf", scheme_year=2025) == (20250523, True)

    raw_cse = tmp_path / "raw" / "be" / "cse"
    raw_cse.mkdir(parents=True)
    parsed_dir = tmp_path / "parsed"

    (raw_cse / "RCOEM-CSE-2022-23.txt").write_text(
        "Course Code: CST201\nCourse Title: Legacy Structures\nUnit I: Arrays [6 Hrs]\nStatic arrays.\n",
        encoding="utf-8",
    )
    (raw_cse / "RBU-CSE-2025-26-updated.txt").write_text(
        "Course Code: 25CS01TH0301\nCourse Title: Modern Algorithms\nUnit I: Graphs [8 Hrs]\nBFS and DFS.\n",
        encoding="utf-8",
    )

    ingested = ingest_syllabi_directory(tmp_path / "raw", parsed_dir, ocr_scanned=False)
    by_code = {s.course_code: s for s in ingested}
    assert by_code["CST201"].is_latest is False
    assert by_code["25CS01TH0301"].is_latest is True

    syl_map = load_parsed_syllabi(parsed_dir)
    assert lookup_syllabus(syl_map, program_slug="be", dept_slug="cse", course_codes=["CST201"], latest_only=True) is None
    assert lookup_syllabus(syl_map, program_slug="be", dept_slug="cse", course_codes=["CST201"], latest_only=False) is not None
    assert lookup_syllabus(syl_map, program_slug="be", dept_slug="cse", course_codes=["25CS01TH0301"], latest_only=True) is not None

    # Backward compatibility: older parsed JSON without `is_latest` key recomputes relative flags
    legacy_json_dir = tmp_path / "old_parsed" / "be" / "ece"
    legacy_json_dir.mkdir(parents=True)
    (legacy_json_dir / "old.json").write_text(
        json.dumps(
            {
                "course_slug": "signals",
                "course_code": "ECT201",
                "course_name": "Signals",
                "source_file": "2022-23_ECE_Syllabus.pdf",
                "units": [{"unit_number": 1, "title": "Intro", "hours": 6, "topics": ["Fourier"], "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )
    (legacy_json_dir / "new.json").write_text(
        json.dumps(
            {
                "course_slug": "vlsi-intro",
                "course_code": "25EE05TH0101",
                "course_name": "VLSI Intro",
                "source_file": "EC_RBU_2025-26_05-August-2025.pdf",
                "units": [{"unit_number": 1, "title": "MOS", "hours": 6, "topics": ["CMOS"], "raw_text": ""}],
            }
        ),
        encoding="utf-8",
    )
    recomputed = load_parsed_syllabi(tmp_path / "old_parsed")
    assert recomputed["be::ece::ECT201"].is_latest is False
    assert recomputed["be::ece::25EE05TH0101"].is_latest is True


def test_rbu_mech_vlsi_credit_wrapped_codes_and_date_regression():
    from pyq_pipeline.syllabus_parser import (
        extract_syllabus_source_date,
        parse_syllabus_text,
    )

    assert extract_syllabus_source_date(source_name="ECE_17-September-2026_FINAL.pdf", scheme_year=2027) == (20260917, True)

    sample = """
    Syllabus for Semester VI & VII, BBA
    Course Code: 24SM01TH0601-5/0701-5
    Course: Credit Management
    L: 3 Hrs, P: 0 Hrs
    UNIT I: Credit Appraisal (6 Hrs)
    Loan appraisal, disbursement, and NPA management.

    Course Code: 25CS01TH0801-01
    Course: Text Mining and Modelling
    Unit 1: Vector Space Models [6 Hrs]
    TF-IDF weighting and latent semantic indexing.

    Course Code: CST6005   Course: Program Elective -III: Software
    TestingL: 3 Hrs, T: 0 Hr, P: 0Hr, Per Week
    Unit I: Black Box Testing [5 Hrs]
    Boundary value analysis and equivalence partitioning.

    26ES04TP0103
    FUNDAMENTALS OF PROGRAMMING
    PCC
    Contact Hours per Week
    UNIT 1: Functions and Pointers (8 hours)
    Call by reference, recursion, and dynamic memory allocation.

    Course Code
    Course Title
    Category
    26ESPSE04TH0703-
    3
    Sustainability and Green Manufacturing
    PSE
    UNIT I: Green Supply Chains (6 Hrs)
    Life cycle assessment and remanufacturing processes.

    Course Code
    25ES04TP0603
    Program
    B.Tech. ME
    Course Name
    Applied Thermal Engineering Acad. Year
    UNIT - I: Positive Displacement Compressors (7 Hrs)
    Reciprocating compressor indicator diagrams and clearance volume.

    Course Code: 26ES03TH0606-3
    Course: 3-D Printing Technology
    PCC
    UNIT I: Additive Manufacturing (6 Hrs)
    Stereolithography, fused deposition modeling, and laser sintering.

    Course Code
    ITT8001
    Category
    Program Core Course
    PROGRAM SCHEME & SYLLABUS B. TECH. (INFORMATION TECHNOLOGY) 2023-2027 (NEP)
    Course Title
    Cyber Physical System
    Unit I: Embedded Control (6 Hrs)
    Real-time scheduling and cyber-physical interfaces.
    """
    parsed = parse_syllabus_text(sample, "MECH_2026-27_Scheme-and-Syllabus.pdf")
    by_code = {c.course_code: c.course_name for c in parsed}
    assert by_code["24SM01TH0601-5"] == "Credit Management"
    assert by_code["25CS01TH0801-01"] == "Text Mining and Modelling"
    assert by_code["CST6005"] == "Software Testing"
    assert by_code["26ES04TP0103"] == "FUNDAMENTALS OF PROGRAMMING"
    assert by_code["26ESPSE04TH0703-3"] == "Sustainability and Green Manufacturing"
    assert by_code["25ES04TP0603"] == "Applied Thermal Engineering"
    assert by_code["26ES03TH0606-3"] == "3-D Printing Technology"
    assert by_code["ITT8001"] == "Cyber Physical System"

    # Scheme code-matrix table must not synthesize bogus code titles; Syllabus:-only layout still yields units
    vlsi_and_matrix = """
    Course Code
    24EE01TH0506-1/24EE01PR0506-1
    24EE01TH0603-1/24EE01PR0603-1
    24EE01TH0702-1

    Course Code: 25EE51TP0102
    Course: Digital System Design
    L : 4 Hrs., P : 2 Hrs., Per week
    Syllabus:
    Hardware Description Languages
    Syntax and semantics of HDL, modeling styles, test benches, combinational and sequential circuits, finite state machines.
    System Design Flow
    Top-down methodology, data path and control path synthesis, critical path timing, clock skew and jitter.
    Text books:
    1. Samir Palnitkar, Verilog HDL.
    """
    vlsi_parsed = parse_syllabus_text(vlsi_and_matrix, "Scheme-M.-Tech.-VLSI-RBU-2025-26.pdf")
    assert len(vlsi_parsed) == 1
    assert vlsi_parsed[0].course_code == "25EE51TP0102"
    assert vlsi_parsed[0].course_name == "Digital System Design"
    assert len(vlsi_parsed[0].units) >= 2
