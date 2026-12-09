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
