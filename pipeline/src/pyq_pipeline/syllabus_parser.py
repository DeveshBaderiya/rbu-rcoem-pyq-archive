"""Parse single-course or multi-course university syllabus files into structured units and topics."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import tempfile
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

from .config import DEPT_UI_LABELS, PROGRAM_LABELS, ROMAN_NUMERAL_MAP
from .metadata import (
    _are_similar_for_merge,
    _is_valid_course_code,
    clean_subject_fragment,
    is_placeholder_subject,
    normalize_subject_slug,
)
from .naming import canonicalize_program, resolve_department
from .ocr_worker import process_pdf

_LOG = logging.getLogger(__name__)
_ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")
_PAGE_HEADER_NOISE_RE = re.compile(
    r"(?:\b\d+\s*\|\s*P\s*a\s*g\s*e\b|\bP\s*a\s*g\s*e\b|\bPage\s+\d+(?:\s+of\s+\d+)?\b|"
    r"Ramdeobaba\s+University,?\s*Nagpur|Shri\s+Ramdeobaba\s+College\s+of\s+Engineering\s+and\s+Management|"
    r"(?:PROGRAMME?\s+)?Scheme\s*(?:&|and)\s*Syllabus\b[^\n]*|"
    r"Syllabus\s+for\s+Semester\s+[IVX\d]+[^\n]*|\bAcad\.?\s*Year\b|"
    r"School\s+of\s+[A-Za-z &]+|Department\s+of\s+[A-Za-z &]+|"
    r"B\.?\s*Tech\.?\s+(?:in\s+)?[A-Za-z &(),]+(?:\(RBU\))?)(?=\s|$)",
    re.IGNORECASE,
)

# Matches:
#   "Course Code: 24EE01TH0107   Course: Computer Architecture"
#   "Course Code: 24EE01TH0107\nCourse: Computer Architecture"
#   "CST201: Data Structures"
#   "25HS04PR0202 - 5 Stress Management Through Yoga & Meditation II 0 1 50"
_COURSE_HEADER_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:"
    r"Course\s*Code(?:\s*[:\-]\s*|\s+)([A-Z]{2,5}[ ]?\d{3,4}[A-Z]?(?:-\d{1,2})?|(?=[A-Z0-9\-]*\d)[A-Z0-9][A-Z0-9\-]{3,20})"
    r"(?:[ \t]*/[ \t]*[A-Z0-9][A-Z0-9\-]{2,20}|[ \t]*[–\-][ \t]*\d{1,2})*"
    r"(?:(?:[ \t]*\n[ \t]*(?:Category|Course\s*Category|Credits?|Semester|Type|Program(?:me)?)\b[^\n]*(?:\n[ \t]*(?!Course\b)[^\n]+)?)*"
    r"[ \t]*(?:\n[ \t]*)?Course(?!\s*(?:Outcomes?|Objectives?|Code|Category|Coordinator)\b)(?:\s*(?:Title|Name))?(?:\s*[:\-]\s*|\s+)([^\n]+))?"
    r"|([A-Z]{2,6}\d{3,4}[A-Z]?(?:-\d{1,2})?)\s*[:\-][ \t]*([A-Z][A-Za-z0-9 &,/()\-]{4,90})"
    r"|(\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3,5}(?:-\d{1,2})?)(?:[ \t]*[–\-:][ \t]*\d{1,2})?[ \t]+([A-Za-z(][^\n]{3,100})"
    r")",
    re.MULTILINE | re.IGNORECASE,
)

_UNIT_HEADER_RE = re.compile(
    r"(?:^|\n)[ \t]*(?:UNIT|MODULE|MOD)\s*[-:.]?\s*(I{1,3}|IV|VI{0,3}|[1-8])\b\s*[:\-]?\s*(.*?)"
    r"(?:[\[\(]\s*(\d+)\s*(?:Hrs?|Hours?|Lectures?|Lect\.?)\s*[\]\)](?:\s*[-–—]\s*CO\s*\d+)?)?[ \t]*(?=\n|$)",
    re.IGNORECASE,
)

_ROMAN_TO_INT = ROMAN_NUMERAL_MAP


@dataclass
class SyllabusUnit:
    unit_number: int
    title: str
    hours: int | None
    topics: list[str] = field(default_factory=list)
    raw_text: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class ParsedSyllabus:
    course_slug: str
    course_code: str | None
    course_name: str
    source_file: str
    units: list[SyllabusUnit] = field(default_factory=list)
    program: str = ""
    program_slug: str = ""
    department: str = ""
    dept_slug: str = ""
    scheme_year: int = 0
    source_date: int = 0
    is_latest: bool = False

    def to_dict(self) -> dict:
        data = {
            "course_slug": self.course_slug,
            "course_code": self.course_code,
            "course_name": self.course_name,
            "source_file": self.source_file,
            "units": [u.to_dict() for u in self.units],
            "scheme_year": self.scheme_year,
            "source_date": self.source_date,
            "is_latest": self.is_latest,
        }
        if self.program:
            data["program"] = self.program
        if self.program_slug:
            data["program_slug"] = self.program_slug
        if self.department:
            data["department"] = self.department
        if self.dept_slug:
            data["dept_slug"] = self.dept_slug
        return data


_PROGRAM_LABELS = PROGRAM_LABELS
_SYLLABUS_DEPT_LABELS = DEPT_UI_LABELS


def resolve_syllabus_origin(
    file_path: Path | None = None,
    raw_root: Path | None = None,
    *,
    source_name: str = "",
    course_code: str | None = None,
) -> tuple[str, str, str, str]:
    """Resolve `(program, program_slug, department_label, dept_slug)` for a syllabus file/entry."""
    if file_path is not None and raw_root is not None:
        try:
            rel_parts = file_path.resolve().relative_to(raw_root.resolve()).parts[:-1]
            if len(rel_parts) >= 2:
                raw_prog_slug = rel_parts[0].lower()
                dept_slug = rel_parts[1].lower()
                prog, prog_slug = canonicalize_program(None, raw_prog_slug)
                if prog_slug == "mtech" and dept_slug == "rai":
                    dept_label = "RAI"
                else:
                    dept_label = _SYLLABUS_DEPT_LABELS.get(dept_slug, dept_slug.upper())
                return prog, prog_slug, dept_label, dept_slug
        except ValueError:
            pass

    name = (source_name or (file_path.name if file_path else "")).upper()
    code_up = (course_code or "").upper()

    if "M.TECH" in name or "M-TECH" in name or "M.-TECH" in name:
        if "VLSI" in name:
            return "M. TECH", "mtech", "VLSI Design", "vlsi"
        if "ELECTRICAL-VEHICLE" in name or "ELECTRIC-VEHICLE" in name:
            return "M. TECH", "mtech", "Electric Vehicle Tech", "evt"
        if "ROBOTICS" in name or "AUTO" in name:
            return "M. TECH", "mtech", "RAI", "rai"
        return "M. TECH", "mtech", "General", "gen"
    if "BCA" in name:
        return "BCA", "bca", "General", "gen"
    if "BBA" in name:
        return "BBA", "bba", "General", "gen"
    if "MCAAIML" in name or "RBU-MCA" in name or "MCA" in name:
        return "MCA", "mca", "General", "gen"
    if "MBA" in name:
        return "MBA", "mba", "General", "gen"

    if "BIOMEDICAL" in name:
        return "B. E", "be", "Legacy", "legacy-biomed"
    if "IT-TEACHING" in name or "IT-NEP" in name or name.startswith("IT_"):
        return "B. E", "be", "Legacy", "legacy-it"
    if "FIRST YEAR" in name or "FIRST-YEAR" in name:
        return "B. E", "be", "First Year", "fy"
    if "RAI-" in name or "RAI_" in name or "ROBOTICS" in name:
        return "B. E", "be", "RAI", "rai"
    if "ECS" in name:
        return "B. E", "be", "ECS", "ecs"
    if "ECE" in name or name.startswith("EC_") or "EC-" in name:
        return "B. E", "be", "ECE", "ece"
    if "ELECTRICAL" in name:
        return "B. E", "be", "EE", "ee"
    if any(k in name for k in ("CIVIL", "NEP-III-YEAR", "RCOEM-VII-VIII")):
        return "B. E", "be", "CE", "ce"
    if any(k in name for k in ("MECHANICAL", "MECH-", "MECH_", "AICTE-SCHEME", "NEP-SCHEME")):
        return "B. E", "be", "ME", "me"
    if any(k in name for k in ("CSE", "AIML", "AIDS", "CYBER", "ARTIFICIAL-INTELLIGENCE", "NON-NEP")):
        return "B. E", "be", "CSE", "cse"

    # Fallback: infer from course code when generic filename provides no cue
    if code_up:
        dept = resolve_department("be", "OPEN ELECTIV All BRANCHES", code_up)
        if dept.slug != "common":
            return "B. E", "be", dept.ui_label, dept.slug
    return "", "", "", ""


def _clean_extracted_text(text: str) -> str:
    text = _ZERO_WIDTH_RE.sub("", text).replace("\u00a0", " ")
    text = re.sub(r"\b\d+\s*\|\s*P\s*a\s*g\s*e\b|\bP\s*a\s*g\s*e\b", " ", text, flags=re.IGNORECASE)
    return text


def read_syllabus_text(path: Path, ocr_if_scanned: bool = True) -> str:
    """Read plain text from PDF, Markdown, or TXT syllabus files (with optional OCR fallback)."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        chunks: list[str] = []
        try:
            import pymupdf

            with pymupdf.open(path) as doc:
                for page in doc:
                    chunks.append(page.get_text("text") or "")
        except (ImportError, OSError, PermissionError):
            from pypdf import PdfReader

            reader = PdfReader(str(path))
            for page in reader.pages:
                chunks.append(page.extract_text() or "")
        text = _clean_extracted_text("\n".join(chunks))
        chars_per_page = len(text.strip()) / max(len(chunks), 1)
        if ocr_if_scanned and chars_per_page < 100:
            try:
                with tempfile.TemporaryDirectory() as tmp_dir:
                    ocr_res = process_pdf(path, Path(tmp_dir) / "ocr.pdf", min_chars_for_digital_pdf=40)
                    text = _clean_extracted_text(ocr_res.full_text)
            except Exception as exc:  # noqa: BLE001 - optional OCR fallback may fail if tools are absent or PDF corrupt
                _LOG.debug("Syllabus OCR fallback skipped for %s: %s", path.name, exc)
        return text
    return _clean_extracted_text(path.read_text(encoding="utf-8", errors="replace"))


_TRAILING_SYLLABUS_NOISE_RE = re.compile(
    r"(?:\b(?:Text\s*(?:/\s*Reference)?\s*(?:Books?|Materials?)|Text\s*/\s*References?|"
    r"Reference\s*(?:Books?|Material)|Referencebooks?|Suggested\s*(?:Text\s*)?(?:Books?|Readings?)|"
    r"Assessment\s+Pattern|Lab\s+Syllabus|List\s+of\s+Experiments|Name\s+of\s+Experiments(?:\s+Mapped\s+COs)?|"
    r"Course\s*(?:Outcomes?|Objectives?))\b.*$)",
    re.IGNORECASE,
)
_INLINE_CO_TAG_RE = re.compile(
    r"\b(?:Mapped\s+COs|CO\s*[-]?\s*\d+(?:\s*[,/]\s*(?:CO\s*)?\d+)*|BL\s*[-]?\s*\d+)\b",
    re.IGNORECASE,
)


def _strip_unbalanced_closers(text: str) -> str:
    s = text.strip(" .,:;-")
    while s.endswith(")") and s.count(")") > s.count("("):
        s = s[:-1].rstrip(" .,:;-")
    while s.endswith("]") and s.count("]") > s.count("["):
        s = s[:-1].rstrip(" .,:;-")
    while s.endswith("}") and s.count("}") > s.count("{"):
        s = s[:-1].rstrip(" .,:;-")
    return s


def _split_topics(body: str) -> list[str]:
    """Split a syllabus unit body into clean topic phrases."""
    body = _PAGE_HEADER_NOISE_RE.sub(" ", body)
    body = _TRAILING_SYLLABUS_NOISE_RE.sub("", body)
    normalized = re.sub(r"[•●▪\uf0b7\uf0a7➢❖]", ";", body)
    normalized = re.sub(r"\s*\n+\s*", " ", normalized)
    raw_parts = re.split(r"[;|]+|\.\s+(?=[A-Z])", normalized)
    topics: list[str] = []
    for part in raw_parts:
        sub_parts = [part] if len(part) < 90 else re.split(r",\s+(?![^()]*\))", part)
        for sub in sub_parts:
            sub = _INLINE_CO_TAG_RE.sub(" ", sub)
            clean = _strip_unbalanced_closers(re.sub(r"\s+", " ", sub))
            if (
                len(clean) >= 3
                and any(ch.isalpha() for ch in clean)
                and not re.fullmatch(r"\d*\s*(?:hrs?|hours?|lectures?|lect\.?)", clean, re.IGNORECASE)
                and not re.match(r"^(?:Text\s*/?\s*References?|Reference\s*Books?|Books?\s*\d*\)|Exp\.?\s*No\.?)$", clean, re.IGNORECASE)
            ):
                topics.append(clean)
    seen: set[str] = set()
    unique: list[str] = []
    for t in topics:
        key = t.lower()
        if key not in seen:
            seen.add(key)
            unique.append(t)
    return unique


def _validate_syllabus_code(raw_code: str | None) -> str | None:
    if not raw_code:
        return None
    cleaned = re.sub(r"\s+", "", raw_code.upper()).strip("-")
    base = re.sub(r"-\d{1,2}$", "", cleaned)
    return cleaned if _is_valid_course_code(base) else None


def _clean_course_name(raw_name: str, code: str | None) -> str:
    name = _ZERO_WIDTH_RE.sub("", raw_name)
    name = _PAGE_HEADER_NOISE_RE.sub(" ", name)
    if code:
        name = re.sub(rf"\b(?:Course\s*)?Code\s*[:\-]?\s*{re.escape(code)}\b", "", name, flags=re.IGNORECASE)
    # Strip interleaved parallel course codes (e.g. "Universal Human 25HS02TH0203 Values")
    name = re.sub(r"\b\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3,5}(?:-\d{1,2})?\b", " ", name)
    name = re.sub(r"^\s*(?:Course\s*)?(?:Title|Name)(?=[A-Z])", "", name)
    name = re.sub(r"^\s*Course(?:\s*(?:Title|Name))?(?:\s*[:\-]\s*|\s+|$)", "", name, flags=re.IGNORECASE)
    name = re.sub(r"\bCourse(?:\s*(?:Title|Name))?\s*[:\-]\s*", "", name, flags=re.IGNORECASE)
    name = re.sub(r"^\s*[-–—]\s*\d{1,2}\s+", "", name)
    name = re.sub(r"\s+(?:I|II|III|IV|V|VI|VII|VIII|\d)(?:\s+\d+){2,4}\s*$", "", name, flags=re.IGNORECASE)
    # Strip split table headers ("Schem e& Credits", "Sem-II", "VEC/ HSSM", "PCCr", "Semester IV Honors")
    name = re.sub(r"\s+\bSchem\s*e?(?:\s*&.*)?$", "", name, flags=re.IGNORECASE)
    name = re.sub(r"\s+\bScheme\s*(?:&|and)\b.*$", "", name, flags=re.IGNORECASE)
    name = re.sub(
        r"(?:\s*[-–]?\s*\(?(?:Sem(?:ester)?\s*[-–]?\s*(?:[IVX]{1,4}|\d+)|(?:I{1,3}|IV|V|VI)(?:st|nd|rd|th)?\s+Semester)(?:\s+(?:Honors?|Minors?))?\)?"
        r"|\s+\b(?:VEC|HSSM|BCC|BSC|ESC|PCCr?|PEC|PSE|OEC|HSMC|MDM|VSEC|AEC|IKS|VAC)\b(?:\s*[/]\s*(?:[A-Z]+)?)?)+$",
        "",
        name,
        flags=re.IGNORECASE,
    )
    name = re.sub(r"\s*\(\s*(?:PSE|PEC|PCC|ESC|BSC|HSMC|OEC)\s*\)\s*$", "", name, flags=re.IGNORECASE)
    # Strip trailing lecture-column label "L" left over from tabular headers
    name = re.sub(r"\s+L\s*$", "", name)
    name = clean_subject_fragment(name)
    return name


_STOPWORDS = frozenset({"and", "or", "of", "for", "to", "in", "the", "with", "on", "a", "an", "using"})


def slugs_compatible(slug_a: str, slug_b: str) -> bool:
    """Return True if two normalized subject slugs refer to the same subject rather than unrelated electives."""
    if not slug_a or not slug_b:
        return True
    if _are_similar_for_merge(slug_a, slug_b):
        return True
    toks_a = {t for t in slug_a.split("-") if t and t not in _STOPWORDS}
    toks_b = {t for t in slug_b.split("-") if t and t not in _STOPWORDS}
    return bool(toks_a and toks_b and (toks_a & toks_b))


_UNIT_BODY_CUTOFF_RE = re.compile(
    r"\n\s*(?:Textbooks?\b|Text\s*(?:/\s*Reference)?\s*(?:Books?|Materials?)|Text\s*/\s*References?|"
    r"Reference\s*(?:Books?|Material)|Referencebooks?|Suggested\s*(?:Text\s*)?(?:Books?|Readings?)|"
    r"Books?\s*(?:Recommended)?\s*[:\d]|Course\s*(?:Outcomes?|Objectives?)|"
    r"Assessment\s+Pattern|Lab\s+Syllabus|List\s+of\s+Experiments|Name\s+of\s+Experiments|CO\s*1\b)\b",
    re.IGNORECASE,
)


def _parse_units_from_block(block: str) -> list[SyllabusUnit]:
    matches = list(_UNIT_HEADER_RE.finditer(block))
    units: list[SyllabusUnit] = []
    for idx, match in enumerate(matches):
        token = match.group(1).upper()
        unit_num = int(token) if token.isdigit() else _ROMAN_TO_INT.get(token, idx + 1)
        # Stop if a subsequent course's Unit I starts inside an unsplit block
        if units and unit_num == 1 and any(u.unit_number >= 3 for u in units):
            break
        raw_hdr_rest = match.group(2) or ""
        hours = int(match.group(3)) if match.group(3) else None
        if hours is None:
            m_inline_hrs = re.search(
                r"[\[\(]\s*(\d+)\s*(?:Hrs?|Hours?|Lectures?|Lect\.?)\s*[\]\)]",
                raw_hdr_rest,
                re.IGNORECASE,
            )
            if m_inline_hrs:
                hours = int(m_inline_hrs.group(1))
        raw_title = re.sub(
            r"[\[\(]\s*\d+\s*(?:Hrs?|Hours?|Lectures?|Lect\.?)\s*[\]\)]",
            "",
            raw_hdr_rest,
            flags=re.IGNORECASE,
        )
        raw_title = _PAGE_HEADER_NOISE_RE.sub(" ", raw_title)
        raw_title = re.sub(r"[•●▪\uf0b7\uf0a7➢❖]", " ", raw_title)
        raw_title = re.sub(r"\s*[-–—]?\s*\bCO\s*\d+(?:\s*[,/]\s*L?\d+)*\b", "", raw_title, flags=re.IGNORECASE)
        title = re.sub(r"\s+", " ", raw_title).strip(" .,:;-–")

        body_start = match.end()
        body_end = matches[idx + 1].start() if idx + 1 < len(matches) else len(block)
        raw_body = block[body_start:body_end]
        raw_body = _UNIT_BODY_CUTOFF_RE.split(raw_body, maxsplit=1)[0]
        topics = _split_topics(raw_body)
        if not topics and title and ("," in title or ";" in title):
            topics = _split_topics(title)
        if (not title or re.fullmatch(r"[\W\d_]+", title)) and topics:
            title = topics[0][:70]
        units.append(
            SyllabusUnit(
                unit_number=unit_num,
                title=title or f"Unit {unit_num}",
                hours=hours,
                topics=topics,
                raw_text=re.sub(r"\s+", " ", raw_body).strip(),
            )
        )
    return units


_TITLE_CONT_STOP_RE = re.compile(
    r"^(?:L\s*[:\-]|T\s*[:\-]|P\s*[:\-]|Total\s*Credits?\b|Cred(?:its?)?\b|Contact\s+Hours\b|"
    r"Schem(?:e)?(?:\s*&|\b)|&\s*$|Pre-?requisites?\b|Co-?requisites?\b|"
    r"Course\s*(?:Code|Type|Category|Outcomes?|Objectives?|Pre-?requisite|Coordinator)\b|"
    r"Compulsory\b|Elective\s*[-:]|SYLLABUS\b|(?:UNIT|MODULE)\s*(?:[IVX\d]+|\d+|[:\-])|"
    r"(?:Sem(?:ester)?|Program(?:me)?|Regular)\s*$|\d{1,2}\s*$|Acad\.?\s*Year\b|"
    r"\(?Sem(?:ester)?\s*[-–]?\s*(?:[IVX]{1,4}|\d+)\b|\(?(?:I{1,3}|IV|V|VI)(?:st|nd|rd|th)?\s+Sem(?:ester)?\b|"
    r"(?:Honors?|Minors?|Professional\s+Core)\s*$|Category\b|"
    r"(?:VEC|HSSM|BCC|BSC|ESC|PCCr?|PEC|PSE|OEC|HSMC|MDM|VSEC|AEC|IKS|VAC|OE|SEC|CA|FE|L|T|P)(?:\s*/\s*[A-Z]+|\s*$)|"
    r"[•●▪\uf0b7\uf0a7➢❖]|\d+\.\s+)",
    re.IGNORECASE,
)

_SECONDARY_SYLLABUS_CODE_RE = re.compile(
    r"^(?:(?:\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3,5}(?:-\d{1,2})?)|(?:[A-Z]{2,6}\d{3,4}[A-Z]?(?:-\d{1,2})?))(?:\s*[/\-]\s*(?:\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3,5}(?:-\d{1,2})?|[A-Z]{2,6}\d{3,4}(?:-\d{1,2})?))?$"
)

_TABULAR_CATEGORY_STOP_RE = re.compile(
    r"^(?:Category\b|Course\s*(?:Title|Name|Type|Code|Coordinator)\b|Program(?:me)?\s*$|Acad\.?\s*Year\b|Regular\s*$|"
    r"(?:VEC|HSSM|BCC|BSC|ESC|PCCr?|PEC|PSE|OEC|HSMC|MDM|VSEC|AEC|IKS|VAC|OE|SEC)(?:\s*/\s*[A-Z]+|\s*$)|"
    r"\(?Sem(?:ester)?\s*[-–]?\s*(?:[IVX]{1,4}|\d+)\b|Sem(?:ester)?\s*$|"
    r"Contact\s+Hours\b|Hours\s*/\s*Week\b|Credits\b|L\s*$)",
    re.IGNORECASE,
)

_STANDALONE_CATEGORY_MARKER_RE = re.compile(
    r"^(?:(?:VEC|HSSM|BCC|BSC|ESC|PCCr?|PEC|PSE|OEC|HSMC|MDM|VSEC|AEC|IKS|VAC)(?:\s*/\s*[A-Z]+)?|"
    r"Contact\s+Hours(?:\s+per\s+Week)?|Regular)\s*$",
    re.IGNORECASE,
)

_FALSE_POSITIVE_SKIP_TITLE_RE = re.compile(
    r"^(?:Text\s+(?!books?\b|/)|Credit\s+(?!hours?\b|:|\d)|Unit\s+(?![IVX\d]+\b|:|-)|Module\s+(?![IVX\d]+\b|:|-))",
    re.IGNORECASE,
)

_STRICT_SYLLABUS_REJECT_RE = re.compile(
    r"(?:^(?:Type|Category|Week|Teaching\s+and\s+Evaluation\s+Scheme|Objectives?|Outcomes?|Course\s*(?:Type|Category|Outcomes?|Objectives?|Code|Coordinator)|"
    r"PROGRAMME?|PCC|PSE|PEC|ESC|BSC|HSMC|OEC|Regular|"
    r"Contact\s+Hours(?:\s+per\s+Week)?|Textbooks?|Text\s*(?:/\s*Reference)?\s*Books?|Schem(?:e)?\b|\bCred\b|"
    r"Credits?(?:\s*[:\-]|\s*\d|$)|\d+/[A-Z0-9]|Code\s*[:\-]|Brief\s+(?:introduction|overview)\b)$|"
    r"^(?:Type|Category|Week|Teaching\s+and\s+Evaluation\s+Scheme|Objectives?|Outcomes?|Course\s*(?:Type|Category|Outcomes?|Objectives?|Code|Coordinator)|"
    r"Contact\s+Hours(?:\s+per\s+Week)?|Textbooks?|Text\s*(?:/\s*Reference)?\s*Books?|Schem(?:e)?\b|Credits?\s*(?:[:\-]|\d|$)|\d+/[A-Z0-9]|Code\s*[:\-])|"
    r"\b(?:students?\s+will|learners?\s+will|will\s+be\s+able(?:\s+to)?|(?:upon|on)\s+successful\s+completion|(?:at|by)\s+the\s+end\s+of\s+(?:this\s+)?course|Springer|Wiley|Pearson|McGraw|Elsevier|Edition|Publications?)\b|"
    r"https?://|\bwww\.\S+|[\"“”\u201c\u201d]|\b(?:19|20)\d{2}\b)",
    re.IGNORECASE,
)


def _normalize_syllabus_layout(text: str) -> str:
    """Normalize line-wrapped and tabular RBU/RCOEM syllabus course headers before chunk splitting."""
    # Rejoin 12-char / hyphen-wrapped NEP codes split across lines ("24HS03TH021\n4" -> "24HS03TH0214", "26ESPSE04TH0703-\n3" -> "26ESPSE04TH0703-3")
    text = re.sub(r"(?m)^[ \t]*(\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3})[ \t]*\n[ \t]*(\d)\b", r"\1\2", text)
    text = re.sub(r"(?m)^[ \t]*(\d{2}[A-Z]{2,6}\d{2}[A-Z]{2,4}\d{3,5}-)[ \t]*\n[ \t]*(\d{1,2})\b", r"\1\2", text)
    text = re.sub(r"\bCourse\s*\n\s*(Code|Title|Name)\s*([:\-])", r"Course \1\2", text, flags=re.IGNORECASE)
    text = re.sub(r"(?m)^[ \t]*Code\s*[:\-]\s*([A-Z]{2,5}\s*\d{3,4}[A-Z]?(?:-\d{1,2})?)\b", r"Course Code: \1", text, flags=re.IGNORECASE)
    text = re.sub(r"\b([A-Z]{2,5})\s*/\s*[A-Z]{2,5}\s+(\d{3,4}(?:-\d{1,2})?)\b", r"\1\2", text)
    text = re.sub(
        r"(?m)^(Course\s*Code\s*[:\-]\s*[A-Z0-9\-]+)\s*/[ \t]*(?:\n[ \t]*[A-Z0-9\-]+)?([ \t]+Course\b)",
        r"\1\2",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"(?m)^(Course\s*Code\s*[:\-]\s*[^\n]+)\n(?:[ \t]*\n)+(Course(?:\s*(?:Title|Name))?\s*[:\-])",
        r"\1\n\2",
        text,
        flags=re.IGNORECASE,
    )
    lines = text.splitlines()
    out: list[str] = []
    i = 0
    while i < len(lines):
        cur = lines[i].strip()
        if re.fullmatch(r"Course\s*Code", cur, re.IGNORECASE):
            j = i + 1
            while j < len(lines) and not lines[j].strip():
                j += 1
            saw_title_col = False
            if j < len(lines) and re.fullmatch(r"Course\s*(?:Title|Name)", lines[j].strip(), re.IGNORECASE):
                saw_title_col = True
                j += 1
                while j < len(lines) and not lines[j].strip():
                    j += 1
            if j < len(lines) and re.fullmatch(r"Category", lines[j].strip(), re.IGNORECASE):
                j += 1
                while j < len(lines) and not lines[j].strip():
                    j += 1
            if saw_title_col and j < len(lines):
                cand_code = lines[j].strip().split("/")[0].strip().rstrip("-")
                if _validate_syllabus_code(cand_code):
                    title_parts: list[str] = []
                    k = j + 1
                    while k < len(lines) and len(title_parts) < 4:
                        tline = lines[k].strip()
                        if not tline:
                            k += 1
                            continue
                        if _TABULAR_CATEGORY_STOP_RE.match(tline) or _TITLE_CONT_STOP_RE.match(tline):
                            break
                        title_parts.append(tline)
                        k += 1
                    if title_parts:
                        out.append(f"Course Code: {cand_code}")
                        out.append(f"Course: {' '.join(title_parts)}")
                        i = k
                        continue
            # Stacked vertical card: "Course Code\n<code>\nProgram\n<prog>\nCourse Name\n<title>"
            if not saw_title_col and j < len(lines) and "/" not in lines[j]:
                cand_code = lines[j].strip().rstrip("-")
                if _validate_syllabus_code(cand_code):
                    found_name_idx = None
                    for scan in range(j + 1, min(len(lines), j + 8)):
                        if re.match(r"^Course\s*(?:Title|Name)\s*[:\-]?$", lines[scan].strip(), re.IGNORECASE):
                            found_name_idx = scan
                            break
                    if found_name_idx is not None:
                        title_parts = []
                        k = found_name_idx + 1
                        while k < len(lines) and len(title_parts) < 3:
                            tline = lines[k].strip()
                            if not tline:
                                k += 1
                                continue
                            if _TABULAR_CATEGORY_STOP_RE.match(tline) or _TITLE_CONT_STOP_RE.match(tline):
                                break
                            title_parts.append(_clean_course_name(tline, cand_code))
                            k += 1
                        if any(title_parts):
                            out.append(f"Course Code: {cand_code}")
                            out.append(f"Course: {' '.join(p for p in title_parts if p)}")
                            i = k
                            continue

        # Standalone code + title + explicit category/Contact Hours marker (e.g. Mech 2026-27 cards)
        if _SECONDARY_SYLLABUS_CODE_RE.match(cur) and "/" not in cur and out[-1:] != [f"Course Code: {cur}"]:
            cand_code = _validate_syllabus_code(cur.rstrip("-"))
            if cand_code:
                title_parts = []
                k = i + 1
                saw_marker = False
                while k < len(lines) and k <= i + 6:
                    tline = lines[k].strip()
                    if not tline:
                        k += 1
                        continue
                    if _STANDALONE_CATEGORY_MARKER_RE.match(tline):
                        saw_marker = bool(title_parts)
                        k += 1
                        break
                    if _TABULAR_CATEGORY_STOP_RE.match(tline) or _TITLE_CONT_STOP_RE.match(tline) or _validate_syllabus_code(tline):
                        break
                    if len(title_parts) >= 3:
                        break
                    title_parts.append(tline)
                    k += 1
                if saw_marker and title_parts:
                    out.append(f"Course Code: {cand_code}")
                    out.append(f"Course: {' '.join(title_parts)}")
                    i = k
                    continue

        # Title (PSE|PEC|...) followed by standalone code and Contact Hours per Week
        if (
            cur
            and len(cur) <= 95
            and re.search(r"\(\s*(?:PSE|PEC|PCC|OEC|ESC|BSC)\s*\)\s*$", cur, re.IGNORECASE)
            and i + 2 < len(lines)
        ):
            nxt1 = lines[i + 1].strip()
            nxt2 = lines[i + 2].strip()
            cand_code = _validate_syllabus_code(nxt1.rstrip("-"))
            if cand_code and _STANDALONE_CATEGORY_MARKER_RE.match(nxt2):
                out.append(f"Course Code: {cand_code}")
                out.append(f"Course: {_clean_course_name(cur, cand_code)}")
                i += 2
                continue

        out.append(lines[i])
        i += 1
    return "\n".join(out)


def _is_clean_syllabus_title(cand: str, code: str | None) -> bool:
    if not cand or len(cand) > 90 or cand.endswith("."):
        return False
    if _STRICT_SYLLABUS_REJECT_RE.search(cand):
        return False
    if cand[0].islower() and len(cand.split()) > 3:
        return False
    if _FALSE_POSITIVE_SKIP_TITLE_RE.match(cand):
        return not is_placeholder_subject(cand, code)
    return _is_usable_syllabus_title(cand, code)


def _collect_wrapped_title_lines(lines: list[str], start_idx: int, initial_part: str = "") -> str:
    parts = [initial_part.strip()] if initial_part.strip() else []
    for raw in lines[start_idx : start_idx + 5]:
        s = raw.strip()
        if not s:
            if parts:
                break
            continue
        if _SECONDARY_SYLLABUS_CODE_RE.match(s):
            continue
        if (
            _TITLE_CONT_STOP_RE.match(s)
            or re.match(r"^\(?[A-Z]{2,5}\)?$", s)
            or re.search(r"\b(?:Professional\s+Core|Honors?|Minors?|Multidis[ci]+plinary)\b$", s, re.IGNORECASE)
        ):
            break
        parts.append(s)
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


def _extend_wrapped_title(name: str, chunk: str) -> str:
    if not name or not re.search(r"(?:&|,|\b(?:and|of|for|to|in|with))\s*$", name, re.IGNORECASE):
        return name
    lines = chunk.splitlines()
    for idx, line in enumerate(lines[:3]):
        if name.strip().lower() in line.strip().lower() and idx + 1 < len(lines):
            nxt = lines[idx + 1].strip()
            if (
                nxt
                and not _UNIT_HEADER_RE.match("\n" + nxt)
                and not re.match(
                    r"^(?:L\s*:|Total\s*Credits|SYLLABUS|Course\s*(?:Code|Title|Outcomes?|Objectives?)|T\s*:|P\s*:)",
                    nxt,
                    re.IGNORECASE,
                )
                and len(nxt) <= 70
            ):
                return f"{name.rstrip()} {nxt}"
    return name


_SKIP_SYLLABUS_TITLE_LINE_RE = re.compile(
    r"(?:^(?:L\s*:|T\s*:|P\s*:|Total\s*Credits|SYLLABUS|Course\s*(?:Code|Title|Name|Outcomes?|Objectives?)|"
    r"(?:Course\s*)?(?:Title|Name)\s*$|Pre-?requisites?|Co-?requisites?|Assessment|Evaluation|Teaching\s+Scheme|Examination\s+Scheme|"
    r"Module\b|Unit\b|Text\b|Reference|Books?\b|Category\b|Credits?\b|Scheme\b|By\s+|\d+\.\s+)|"
    r"(?-i:^[a-z])|"
    r"\b(?:students?\s+will|learners?\s+will|they\s+will|will\s+be\s+able(?:\s+to)?|"
    r"(?:upon|on)\s+successful\s+completion|(?:at|by)\s+the\s+end\s+of\s+(?:this\s+)?course|"
    r"the\s+objective\s+of|to\s+(?:equip|introduce)|this\s+course|"
    r"from\s+the\s+following\s+list\s+of\s+experiments|list\s+of\s+experiments|"
    r"Springer|Wiley|Pearson|McGraw|Elsevier|Edition|Publications?|Publishers?)\b|"
    r"https?://|\bwww\.\S+|[\"“”\u201c\u201d]|\b(?:19|20)\d{2}\b)",
    re.IGNORECASE,
)


def _is_usable_syllabus_title(cand: str, code: str | None) -> bool:
    if not cand or len(cand) > 90 or cand.endswith("."):
        return False
    if _SKIP_SYLLABUS_TITLE_LINE_RE.search(cand):
        return False
    return not is_placeholder_subject(cand, code)


def _scan_chunk_course_title(lines: list[str], code: str | None) -> str:
    """Scan initial lines of a course block for an explicit `Course/Course Title/Name` label."""
    for l_idx, raw_line in enumerate(lines):
        if re.match(r"^Course(?:\s*(?:Title|Name))?\s*[:\-]?\s*$", raw_line, re.IGNORECASE) and l_idx + 1 < len(lines):
            joined = _collect_wrapped_title_lines(lines, l_idx + 1)
            line_c = _clean_course_name(joined, code)
            if _is_clean_syllabus_title(line_c, code):
                return line_c
        m_title_line = re.search(
            r"(?:^|\s)Course(?!\s*(?:Outcomes?|Objectives?|Code|Category|Type|Credits?|Hours|Coordinator)\b)(?:\s*(?:Title|Name))?\s*[:\-]\s*(.+)$",
            raw_line,
            re.IGNORECASE,
        ) or re.match(
            r"^Course(?!\s*(?:Outcomes?|Objectives?|Code|Category|Type|Credits?|Hours|Coordinator)\b)(?:\s*(?:Title|Name))?\s+(.+)$",
            raw_line,
            re.IGNORECASE,
        )
        if m_title_line:
            joined = _collect_wrapped_title_lines(lines, l_idx + 1, m_title_line.group(1))
            line_c = _clean_course_name(joined, code)
            if _is_clean_syllabus_title(line_c, code):
                return line_c
    return ""


def _resolve_header_title(raw_title: str, chunk: str, code: str | None) -> str:
    chunk_lines = [ln.strip() for ln in chunk.splitlines()[:14] if ln.strip()]
    scanned = _scan_chunk_course_title(chunk_lines, code)
    name = _extend_wrapped_title(raw_title, chunk[:400])
    cleaned_hdr = _clean_course_name(name, code)
    if scanned and (
        not _is_clean_syllabus_title(cleaned_hdr, code)
        or (len(scanned) > len(cleaned_hdr) + 2 and scanned.lower().startswith(cleaned_hdr.lower()))
    ):
        return scanned
    return cleaned_hdr if _is_clean_syllabus_title(cleaned_hdr, code) else scanned


def _parse_fallback_syllabus_units(chunk: str) -> list[SyllabusUnit]:
    """Extract coarse topic units when a syllabus block uses `Syllabus:` without explicit Unit headers."""
    m_start = re.search(r"(?im)^\s*(?:Syllabus|Course\s+Contents?)\s*[:\-]?\s*$", chunk)
    if not m_start:
        return []
    raw_body = chunk[m_start.end() :]
    raw_body = _UNIT_BODY_CUTOFF_RE.split(raw_body, maxsplit=1)[0]
    cleaned_body = _PAGE_HEADER_NOISE_RE.sub(" ", raw_body)
    lines = [ln.strip() for ln in cleaned_body.splitlines()]
    sections: list[tuple[str, list[str]]] = []
    cur_title = ""
    cur_lines: list[str] = []
    for ln in lines:
        if not ln:
            continue
        is_heading = (
            3 <= len(ln) <= 75
            and ":" not in ln
            and "." not in ln
            and "," not in ln
            and not ln[0].islower()
            and len(ln.split()) <= 8
        )
        if is_heading and (not cur_lines or len(cur_lines) >= 2 or cur_lines[-1].endswith(".")):
            if cur_lines:
                sections.append((cur_title, cur_lines))
            cur_title = ln
            cur_lines = []
        else:
            if not cur_title and ":" in ln:
                head_part = ln.split(":", 1)[0].strip()
                if 3 <= len(head_part) <= 65:
                    cur_title = head_part
            cur_lines.append(ln)
    if cur_lines:
        sections.append((cur_title, cur_lines))
    if not sections:
        return []
    units: list[SyllabusUnit] = []
    for idx, (sec_title, sec_lines) in enumerate(sections[:8], start=1):
        sec_text = "\n".join(sec_lines)
        topics = _split_topics(sec_text)
        if not topics and not sec_title:
            continue
        title = sec_title or (topics[0][:70] if topics else f"Topic {idx}")
        units.append(
            SyllabusUnit(
                unit_number=idx,
                title=title,
                hours=None,
                topics=topics or [title],
                raw_text=re.sub(r"\s+", " ", sec_text).strip(),
            )
        )
    return units if sum(len(u.raw_text) for u in units) >= 80 else []


def parse_syllabus_text(text: str, source_name: str) -> list[ParsedSyllabus]:
    """Parse one raw text blob into one or multiple ParsedSyllabus objects."""
    text = _normalize_syllabus_layout(_clean_extracted_text(text))
    scheme_year = extract_syllabus_scheme_year(source_name, text[:2500])
    source_date, _ = extract_syllabus_source_date(source_name=source_name, scheme_year=scheme_year)
    header_matches = list(_COURSE_HEADER_RE.finditer(text))
    slices: list[tuple[str | None, str, str]] = []

    if len(header_matches) >= 2:
        for idx, m in enumerate(header_matches):
            raw_code = m.group(1) or m.group(3) or m.group(5) or ""
            code = _validate_syllabus_code(raw_code)
            raw_title = (m.group(2) or m.group(4) or m.group(6) or "").strip()
            start = m.start()
            end = header_matches[idx + 1].start() if idx + 1 < len(header_matches) else len(text)
            chunk = text[start:end]
            has_unit_or_syllabus = bool(
                _UNIT_HEADER_RE.search(chunk) or re.search(r"(?im)^\s*(?:Syllabus|Course\s+Contents?)\s*[:\-]?\s*$", chunk)
            )
            if has_unit_or_syllabus:
                chunk_lines = [ln.strip() for ln in chunk.splitlines()[:14] if ln.strip()]
                name = _resolve_header_title(raw_title, chunk, code)
                is_code_matrix = bool(chunk_lines and sum(1 for ln in chunk_lines[1:6] if "/" in ln and _validate_syllabus_code(ln.split("/")[0])) >= 2)
                if not name:
                    if is_code_matrix:
                        continue
                    for raw_line in chunk_lines[1:8]:
                        if _UNIT_HEADER_RE.match("\n" + raw_line) or _STRICT_SYLLABUS_REJECT_RE.search(raw_line):
                            continue
                        line_c = _clean_course_name(raw_line, code)
                        if _is_clean_syllabus_title(line_c, code):
                            name = line_c
                            break
                    if not name and m.start() > 0:
                        pre_lines = [ln.strip() for ln in text[max(0, m.start() - 250) : m.start()].splitlines() if ln.strip()]
                        for raw_line in reversed(pre_lines[-3:]):
                            if _UNIT_HEADER_RE.match("\n" + raw_line) or _STRICT_SYLLABUS_REJECT_RE.search(raw_line):
                                continue
                            line_c = _clean_course_name(raw_line, code)
                            if _is_clean_syllabus_title(line_c, code):
                                name = line_c
                                break
                clean_name = _clean_course_name(name, code)
                if not _is_clean_syllabus_title(clean_name, code):
                    if is_code_matrix:
                        continue
                    clean_name = code or Path(source_name).stem.replace("_", " ").replace("-", " ").strip()
                slices.append((code, clean_name, chunk))

    if not slices:
        code = None
        readable_stem = Path(source_name).stem.replace("_", " ").replace("-", " ").strip()
        name = readable_stem
        if header_matches:
            m0 = header_matches[0]
            raw_code = m0.group(1) or m0.group(3) or m0.group(5) or ""
            code = _validate_syllabus_code(raw_code)
            raw_title = (m0.group(2) or m0.group(4) or m0.group(6) or "").strip()
            resolved = _resolve_header_title(raw_title, text[m0.start() : m0.start() + 900], code)
            if resolved:
                name = resolved
            elif code:
                name = code
        slices.append((code, name, text))

    results: list[ParsedSyllabus] = []
    for code, name, chunk in slices:
        units = _parse_units_from_block(chunk)
        if not units:
            units = _parse_fallback_syllabus_units(chunk)
        if not units:
            continue
        cleaned = _clean_course_name(name, code)
        if cleaned and not is_placeholder_subject(cleaned, code):
            clean_name = cleaned
        elif name and not is_placeholder_subject(name, code):
            clean_name = re.sub(r"\s+", " ", name).strip()
        else:
            clean_name = code or Path(source_name).stem.replace("_", " ").replace("-", " ").strip() or "Course"
        results.append(
            ParsedSyllabus(
                course_slug=normalize_subject_slug(clean_name),
                course_code=code,
                course_name=clean_name,
                source_file=source_name,
                units=units,
                scheme_year=scheme_year,
                source_date=source_date,
            )
        )
    return results


_MONTH_NUMS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


def _parse_year_range_token(blob: str) -> int:
    m4 = re.search(r"(20\d{2})\s*[-–_]\s*(20\d{2})", blob)
    if m4:
        y1, y2 = int(m4.group(1)), int(m4.group(2))
        if 2015 <= y2 <= 2035 and 0 <= y2 - y1 <= 6:
            return y2
    m2 = re.search(r"(20\d{2})\s*[-–_]\s*(\d{2})(?!\d)", blob)
    if m2:
        y1 = int(m2.group(1))
        y2 = (y1 // 100) * 100 + int(m2.group(2))
        if 2015 <= y2 <= 2035 and 0 <= y2 - y1 <= 6:
            return y2
    ms = re.search(r"(?<!\d)(\d{2})\s*[-–_]\s*(\d{2})(?!\d)", blob)
    if ms:
        y1, y2 = int(ms.group(1)), int(ms.group(2))
        if 15 <= y1 <= 35 and 1 <= y2 - y1 <= 6:
            return 2000 + y2
    return 0


def extract_syllabus_scheme_year(source_name: str, header_text: str = "") -> int:
    """Extract normalized academic scheme end-year (e.g. 2025-26 -> 2026, 2024-2028 -> 2028)."""
    yr = _parse_year_range_token(source_name or "")
    if yr > 0:
        return yr
    head = (header_text or "")[:2500]
    if head:
        m_sess = re.search(
            r"(?:To\s+be\s+implemented\s+from\s+Session|Session|Academic\s+Year|w\.?\s*e\.?\s*f\.?(?:\s*AY)?)\s*[:\-]?\s*([^\n]{4,30})",
            head,
            re.IGNORECASE,
        )
        if m_sess:
            yr = _parse_year_range_token(m_sess.group(1))
            if yr > 0:
                return yr
        yr = _parse_year_range_token(head)
        if yr > 0:
            return yr
    m_single = re.search(r"(20\d{2})\s*[-_ ]*scheme", source_name or "", re.IGNORECASE)
    if m_single:
        return int(m_single.group(1)) + 1
    return 0


def _valid_yyyymmdd(yr: int, mm: int, dd: int) -> int:
    if not (2015 <= yr <= 2035):
        return 0
    try:
        date(yr, mm, dd)
        return yr * 10000 + mm * 100 + dd
    except ValueError:
        return 0


def _extract_pdf_metadata_date(path: Path) -> int:
    candidates: list[int] = []
    try:
        from pypdf import PdfReader

        meta = PdfReader(str(path)).metadata or {}
        for key in ("/ModDate", "/CreationDate"):
            val = str(meta.get(key) or "")
            m = re.search(r"D:(\d{4})(\d{2})(\d{2})", val)
            if m:
                d_val = _valid_yyyymmdd(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                if d_val:
                    candidates.append(d_val)
    except Exception as exc:  # noqa: BLE001 - pypdf can raise varied PdfReadError subclasses on damaged headers
        _LOG.debug("pypdf metadata date read failed for %s: %s", path.name, exc)
    if not candidates:
        try:
            import pymupdf

            with pymupdf.open(path) as doc:
                meta = doc.metadata or {}
                for key in ("modDate", "creationDate"):
                    val = str(meta.get(key) or "")
                    m = re.search(r"D:(\d{4})(\d{2})(\d{2})", val)
                    if m:
                        d_val = _valid_yyyymmdd(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                        if d_val:
                            candidates.append(d_val)
        except Exception as exc:  # noqa: BLE001 - optional pymupdf fallback
            _LOG.debug("pymupdf metadata date read failed for %s: %s", path.name, exc)
    if not candidates:
        try:
            raw = path.read_bytes()
            chunk = raw[:8192] + raw[-8192:]
            for m in re.finditer(rb"/(?:ModDate|CreationDate)\s*\(D:(\d{4})(\d{2})(\d{2})", chunk):
                d_val = _valid_yyyymmdd(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                if d_val:
                    candidates.append(d_val)
        except OSError as exc:
            _LOG.debug("Raw PDF metadata scan failed for %s: %s", path.name, exc)
    return max(candidates, default=0)


def extract_syllabus_source_date(
    path: Path | None = None,
    *,
    source_name: str = "",
    scheme_year: int = 0,
) -> tuple[int, bool]:
    """Return `(YYYYMMDD, has_explicit_doc_date)` from filename, PDF metadata, or file mtime."""
    name = source_name or (path.name if path else "")
    stem = Path(name).stem if name else ""

    # 1. Named month dates: 05-August-2025, 01-July-2025, 17-September-2026_FINAL, 8th-Aug, 4-July
    m_mon = re.search(
        r"(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[.\s_-]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:[.\s_-]+(20\d{2}))?(?!\d)",
        stem,
        re.IGNORECASE,
    )
    if m_mon:
        dd = int(m_mon.group(1))
        mm = _MONTH_NUMS[m_mon.group(2).lower()]
        if m_mon.group(3):
            yr = int(m_mon.group(3))
        elif scheme_year > 0:
            yr = scheme_year - 1 if mm >= 6 else scheme_year
        else:
            yr = 0
        d_val = _valid_yyyymmdd(yr, mm, dd)
        if d_val:
            return d_val, True

    # 2. Dotted/dashed DD.MM.YYYY: 07.07.2025, 12.07.2025
    m_dmy = re.search(r"(?<!\d)(\d{1,2})[._-](\d{1,2})[._-](20\d{2})(?!\d)", stem)
    if m_dmy:
        d_val = _valid_yyyymmdd(int(m_dmy.group(3)), int(m_dmy.group(2)), int(m_dmy.group(1)))
        if d_val:
            return d_val, True

    # 3. Compact 7/8 digit dates: 2572025 -> 25/07/2025, 2352025 -> 23/05/2025
    for m_comp in re.finditer(r"(?<!\d)(\d{7,8})(?!\d)", stem):
        tok = m_comp.group(1)
        if len(tok) == 8:
            d_val = _valid_yyyymmdd(int(tok[:4]), int(tok[4:6]), int(tok[6:8])) or _valid_yyyymmdd(
                int(tok[4:]), int(tok[2:4]), int(tok[:2])
            )
            if d_val:
                return d_val, True
        else:
            yyyy = int(tok[-4:])
            d_val = _valid_yyyymmdd(yyyy, int(tok[2:3]), int(tok[:2])) or _valid_yyyymmdd(
                yyyy, int(tok[1:3]), int(tok[:1])
            )
            if d_val:
                return d_val, True

    # 4. PDF metadata /ModDate or /CreationDate
    if path is not None and path.suffix.lower() == ".pdf" and path.exists():
        pdf_date = _extract_pdf_metadata_date(path)
        if pdf_date:
            return pdf_date, True

    # 5. File mtime fallback
    if path is not None and path.exists():
        dt = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
        return dt.year * 10000 + dt.month * 100 + dt.day, False

    return 0, False


def _is_updated_syllabus_name(name: str) -> bool:
    norm = re.sub(r"[_.-]+", " ", name or "")
    return bool(re.search(r"\b(?:latest|updated|final)\b", norm, re.IGNORECASE))


def ingest_syllabi_directory(
    raw_dir: Path,
    parsed_dir: Path,
    ocr_scanned: bool = True,
) -> list[ParsedSyllabus]:
    """Parse all syllabus files in raw_dir and write normalized JSON files to parsed_dir."""
    parsed_dir.mkdir(parents=True, exist_ok=True)
    if not raw_dir.exists():
        return []

    source_files = [
        p
        for p in sorted(raw_dir.rglob("*"))
        if p.is_file()
        and p.suffix.lower() in {".pdf", ".txt", ".md"}
        and p.name.lower() != "readme.md"
    ]
    if not source_files:
        return []

    for old_json in parsed_dir.rglob("*.json"):
        old_json.unlink()

    grouped_files: dict[tuple[str, str], list[dict]] = {}
    for file_path in source_files:
        text = read_syllabus_text(file_path, ocr_if_scanned=ocr_scanned)
        parsed_list = parse_syllabus_text(text, file_path.name)
        first_code = parsed_list[0].course_code if parsed_list else None
        prog, prog_slug, dept_label, dept_slug = resolve_syllabus_origin(
            file_path=file_path,
            raw_root=raw_dir,
            source_name=file_path.name,
            course_code=first_code,
        )
        scheme_year = extract_syllabus_scheme_year(file_path.name, text[:2500])
        source_date, has_doc_date = extract_syllabus_source_date(
            file_path, source_name=file_path.name, scheme_year=scheme_year
        )
        is_updated = _is_updated_syllabus_name(file_path.name)
        grouped_files.setdefault((prog_slug, dept_slug), []).append(
            {
                "file_path": file_path,
                "parsed_list": parsed_list,
                "origin": (prog, prog_slug, dept_label, dept_slug),
                "scheme_year": scheme_year,
                "source_date": source_date,
                "rank": (scheme_year, int(has_doc_date), source_date, int(is_updated)),
            }
        )

    all_syllabi: list[ParsedSyllabus] = []
    for _grp_key, items in sorted(grouped_files.items()):
        max_rank = max(item["rank"] for item in items)
        for item in items:
            file_path = item["file_path"]
            is_latest = item["rank"] == max_rank
            prog, prog_slug, dept_label, dept_slug = item["origin"]
            for syl in item["parsed_list"]:
                p_lbl, p_slug, d_lbl, d_slug = resolve_syllabus_origin(
                    file_path=file_path,
                    raw_root=raw_dir,
                    source_name=syl.source_file,
                    course_code=syl.course_code,
                )
                syl.program = p_lbl or prog
                syl.program_slug = p_slug or prog_slug
                syl.department = d_lbl or dept_label
                syl.dept_slug = d_slug or dept_slug
                syl.scheme_year = item["scheme_year"]
                syl.source_date = item["source_date"]
                syl.is_latest = is_latest

                src_hash = hashlib.sha1(
                    f"{syl.program_slug}/{syl.dept_slug}/{syl.source_file}:{syl.course_code}:{syl.course_slug}".encode()
                ).hexdigest()[:6]
                code_part = f"{syl.course_code.lower()}__" if syl.course_code else ""
                target_dir = (
                    (parsed_dir / syl.program_slug / syl.dept_slug)
                    if (syl.program_slug and syl.dept_slug)
                    else parsed_dir
                )
                target_dir.mkdir(parents=True, exist_ok=True)
                out_file = target_dir / f"{code_part}{syl.course_slug}__{src_hash}.json"
                out_file.write_text(json.dumps(syl.to_dict(), indent=2), encoding="utf-8")
                all_syllabi.append(syl)

    return all_syllabi


def load_parsed_syllabi(parsed_dir: Path) -> dict[str, ParsedSyllabus]:
    """Load parsed syllabus JSONs keyed globally and by `(program_slug, dept_slug, code/slug)`."""
    mapping: dict[str, ParsedSyllabus] = {}
    if not parsed_dir.exists():
        return mapping

    def _syl_rank(syl: ParsedSyllabus) -> tuple[int, int, int, int, int]:
        valid = int(not is_placeholder_subject(syl.course_name, syl.course_code))
        return (int(syl.is_latest), syl.scheme_year, syl.source_date, valid, len(syl.units))

    def put_best(key: str, syl: ParsedSyllabus) -> None:
        existing = mapping.get(key)
        if existing is None or _syl_rank(syl) > _syl_rank(existing):
            mapping[key] = syl

    loaded_entries: list[tuple[ParsedSyllabus, bool]] = []
    for json_file in sorted(parsed_dir.rglob("*.json")):
        data = json.loads(json_file.read_text(encoding="utf-8"))
        units = [SyllabusUnit(**u) for u in data.get("units", [])]
        prog = data.get("program", "")
        prog_slug = data.get("program_slug", "")
        dept_label = data.get("department", "")
        dept_slug = data.get("dept_slug", "")
        if not (prog_slug and dept_slug):
            rel = json_file.relative_to(parsed_dir).parts
            if len(rel) >= 3:
                prog_slug = rel[0].lower()
                dept_slug = rel[1].lower()
                prog = prog or _PROGRAM_LABELS.get(prog_slug, prog_slug.upper())
                dept_label = dept_label or _SYLLABUS_DEPT_LABELS.get(dept_slug, dept_slug.upper())
            else:
                prog, prog_slug, dept_label, dept_slug = resolve_syllabus_origin(
                    source_name=data.get("source_file", json_file.name),
                    course_code=data.get("course_code"),
                )
        if prog_slug or prog:
            prog, prog_slug = canonicalize_program(prog, prog_slug)

        source_file = data.get("source_file", json_file.name)
        scheme_year = int(data.get("scheme_year") or 0)
        if scheme_year == 0:
            scheme_year = extract_syllabus_scheme_year(source_file)
        source_date = int(data.get("source_date") or 0)
        if source_date == 0:
            source_date, _ = extract_syllabus_source_date(source_name=source_file, scheme_year=scheme_year)

        has_explicit_latest = "is_latest" in data
        syl = ParsedSyllabus(
            course_slug=data["course_slug"],
            course_code=data.get("course_code"),
            course_name=data["course_name"],
            source_file=source_file,
            units=units,
            program=prog,
            program_slug=prog_slug,
            department=dept_label,
            dept_slug=dept_slug,
            scheme_year=scheme_year,
            source_date=source_date,
            is_latest=bool(data.get("is_latest", False)),
        )
        loaded_entries.append((syl, has_explicit_latest))

    # Recompute relative latest flags per (program_slug, dept_slug) if any JSON lacks explicit `is_latest`.
    by_group: dict[tuple[str, str], list[tuple[ParsedSyllabus, bool]]] = {}
    for entry in loaded_entries:
        by_group.setdefault((entry[0].program_slug, entry[0].dept_slug), []).append(entry)

    for group in by_group.values():
        if all(has_flag for _s, has_flag in group):
            continue
        has_any_ver = any((s.scheme_year > 0 or s.source_date > 0) for s, _f in group)
        if has_any_ver:
            max_ver = max(
                (s.scheme_year, s.source_date, int(_is_updated_syllabus_name(s.source_file)))
                for s, _f in group
            )
            for s, has_flag in group:
                if not has_flag:
                    s.is_latest = (s.scheme_year, s.source_date, int(_is_updated_syllabus_name(s.source_file))) == max_ver
        else:
            max_sf = max(s.source_file for s, _f in group)
            for s, has_flag in group:
                if not has_flag:
                    s.is_latest = s.source_file == max_sf

    for syl, _has_flag in loaded_entries:
        prog_slug = syl.program_slug
        dept_slug = syl.dept_slug
        is_legacy_dept = dept_slug.startswith("legacy")
        put_best(syl.course_slug, syl)
        if prog_slug:
            if not is_legacy_dept:
                put_best(f"{prog_slug}::{syl.course_slug}", syl)
            if dept_slug:
                put_best(f"{prog_slug}::{dept_slug}::{syl.course_slug}", syl)
        if syl.course_code:
            code_up = syl.course_code.upper()
            put_best(code_up, syl)
            if prog_slug:
                if not is_legacy_dept:
                    put_best(f"{prog_slug}::{code_up}", syl)
                if dept_slug:
                    put_best(f"{prog_slug}::{dept_slug}::{code_up}", syl)
    return mapping


def lookup_syllabus(
    syllabi_map: dict[str, ParsedSyllabus],
    *,
    program_slug: str = "",
    dept_slug: str = "",
    course_codes: list[str] | tuple[str, ...] = (),
    subject_slug: str = "",
    latest_only: bool = False,
) -> ParsedSyllabus | None:
    """Resolve the best matching syllabus preferring `(program_slug, dept_slug)` within program scope."""
    _, p = canonicalize_program(None, program_slug) if program_slug else ("", "")
    d = (dept_slug or "").lower().strip()
    s = (subject_slug or "").strip()
    subj_is_placeholder = not s or is_placeholder_subject(s.replace("-", " "))
    allow_prog_wide = d in {"", "fy", "common"} or not latest_only

    def _slug_keys(slug_val: str) -> tuple[str, ...]:
        if p:
            keys = [f"{p}::{d}::{slug_val}"] if d else []
            if allow_prog_wide:
                keys.append(f"{p}::{slug_val}")
            return tuple(keys)
        return (slug_val,)

    def _code_keys(code_val: str) -> tuple[str, ...]:
        if p:
            keys = [f"{p}::{d}::{code_val}"] if d else []
            if allow_prog_wide:
                keys.append(f"{p}::{code_val}")
            return tuple(keys)
        return (code_val,)

    if s and not subj_is_placeholder:
        for key in _slug_keys(s):
            if key and key in syllabi_map:
                hit = syllabi_map[key]
                if latest_only and not hit.is_latest:
                    continue
                if not is_placeholder_subject(hit.course_name, hit.course_code):
                    return hit

    placeholder_fallback: ParsedSyllabus | None = None
    for raw_code in course_codes:
        c = (raw_code or "").upper().strip()
        if not c:
            continue
        for key in _code_keys(c):
            if key and key in syllabi_map:
                hit = syllabi_map[key]
                if latest_only and not hit.is_latest:
                    continue
                hit_placeholder = is_placeholder_subject(hit.course_name, hit.course_code)
                if not hit_placeholder:
                    if subj_is_placeholder or slugs_compatible(s, hit.course_slug):
                        return hit
                elif "MDM" not in (hit.course_name or "").upper() and placeholder_fallback is None:
                    placeholder_fallback = hit
    return placeholder_fallback
