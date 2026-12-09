"""Question segmentation, syllabus topic matching, weightage analytics, and repeat detection."""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from dataclasses import asdict, dataclass, field

import numpy as np
from rank_bm25 import BM25Okapi

from .syllabus_parser import ParsedSyllabus

_BOILERPLATE_LINE_RE = re.compile(
    r"^\s*(?:P\.?\s*T\.?\s*O\.?|(?:\d{1,2}\s+)?Contd\.?(?:\s+\d{1,2})?|Roll\s*No\.?.*|Seat\s*No\.?.*|"
    r"[-\s=]*Page\s*\d+(?:\s+of\s+\d+)?[-\s=]*|Time\s*[:\-].*|Max(?:imum)?\.?\s*Marks\s*[:\-].*|Note\s*[:\-].*|"
    r"Total\s*No\.?\s*of\s*Pages.*|[A-Z]{2,6}/[A-Z]{1,4}\s*[–\-]?\s*\d{2}\s*/\s*\d+(?:\s*Contd\.?)?|"
    r"\d{1,2}\s+\d{2,3}\s+[A-Z]|RAMDEOBABA\s+UNIVERSITY.*|SHRI\s+RAMDEOBABA.*|"
    r"\(?\s*Self\s+Financed\s+University.*|University\s+Grant\s+Commission.*|"
    r"[\-_=\*]{4,})\s*$",
    re.IGNORECASE,
)

_PAPER_RESET_RE = re.compile(
    r"^\s*(?:Course\s*Code\s*[:\-]|RAMDEOBABA\s+UNIVERSITY\b|SHRI\s+RAMDEOBABA\b|"
    r"(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s+Sem(?:ester)?\b.*\bExam(?:ination)?\b)",
    re.IGNORECASE,
)

_INSTRUCTION_START_RE = re.compile(
    r"\b(?:General\s+Instructions|Instructions\s+to\s+Candidates|Instructions\s*[:\-—]+)\b",
    re.IGNORECASE,
)

_INSTRUCTION_CONT_RE = re.compile(
    r"^(?:wherever\s+necessary|and\s+adequate\s+dimensions|calculator\s+is\s+permitted|"
    r"marks\s+as\s+indicated|carry\s+marks|compulsory\.?|prohibited\.?|necessary\.?)\b",
    re.IGNORECASE,
)

_PURE_INSTRUCTION_Q_RE = re.compile(
    r"(?:\bAll\s+questions\s+(?:are\s+compulsory|carry\s+(?:equal\s+)?marks)\b|"
    r"\b(?:Due\s+)?credit\s+will\s+be\s+given\s+to\s+neatness\b|"
    r"\bAssume\s+suitable\s+data\b|\bDraw\s+neat\s+(?:sketches|diagrams)\s+wherever\b|"
    r"\bIllustrate\s+(?:your\s+)?answers\s+wherever\b|\bFigures\s+to\s+the\s+right\s+indicate\b|"
    r"\bUse\s+of\s+(?:non-?programmable\s+)?(?:scientific\s+)?calculator\s+is\s+permitted\b|"
    r"\bMobile\s+phones?\s+(?:is|are)\s+(?:strictly\s+)?prohibited\b|"
    r"\bInstructions\s+to\s+Candidates\b|\bGive\s+proper\s+justification\s+citing\s+examples\b|"
    r"\b(?:Attempt|Answer|Solve)\s+any\s+(?:one|two|three|four|five|six|seven|eight|\d+)\s+(?:questions?|of\s+the\s+following)\.?\s*$)",
    re.IGNORECASE,
)

_STEM_ONLY_HEADER_RE = re.compile(
    r"^(?:(?:Attempt|Answer|Solve)\s+(?:any\s+)?(?:one|two|three|four|five|six|seven|eight|\d+)?\s*(?:of\s+the\s+following\s+)?(?:questions?|of\s+the\s+following)?|"
    r"Write\s+short\s+notes?\s+on(?:\s+(?:any\s+)?(?:one|two|three|\d+|the\s+following))?)\s*[.:;\-—]*$",
    re.IGNORECASE,
)

# Matches "1.", "Q.1", "Q1 (a) ...", "1. (a) ..." including standalone "1." on its own line
_MAIN_Q_RE = re.compile(
    r"^\s*(?:(Q(?:uestion)?\.?\s*(\d{1,2})\.?)|(\d{1,2})\.)(?:\s+(.*)|\s*)$",
    re.IGNORECASE,
)
# Matches "(a)", "(a) text", "a) text" including standalone "(a)" on its own line
_SUB_Q_RE = re.compile(
    r"^\s*(?:\(([a-h])\)|([a-h])\)|([ivx]{1,4})\))(?:\s+(.*)|\s*)$",
    re.IGNORECASE,
)
# Matches trailing marks such as "5(CO1/L2)", "6 (CO 3)", "8(CO1,2)", "[8 Marks]", "(7 Marks)", "6"
_MARKS_END_RE = re.compile(
    r"(?:\[\s*(\d{1,2}(?:\.\d+)?)\s*(?:Marks?|M)?\s*\]"
    r"|\(\s*(\d{1,2}(?:\.\d+)?)\s*(?:Marks?|M)\s*\)"
    r"|\s+(\d{1,2}(?:\.\d+)?)\s*(?:\(\s*CO\s*\d+(?:[,/\s]*(?:O?L\s*\d+|K\d+|\d+))*\s*\)|Marks?\b)"
    r"|(?<=[?.:)])\s+(\d{1,2}))\s*$",
    re.IGNORECASE,
)
_INLINE_CO_PAREN_RE = re.compile(
    r"\s*(?:\(\s*CO\s*\d+(?:\s*[,/\-]\s*(?:O?L\s*\d+|K\d+|CO\s*\d+|\d+))*\s*\)|"
    r"\[\s*CO\s*\d+[^\]]*\])",
    re.IGNORECASE,
)
_INLINE_NEXT_SUB_RE = re.compile(
    r"(\d{1,2}\s*(?:\(\s*CO\s*\d+[^)]*\)|Marks?)|[.?])\s+(\([a-h]\))\s+",
    re.IGNORECASE,
)
_TOKEN_RE = re.compile(r"[a-z0-9]+")

_EXAM_STOPWORDS = frozenset({
    "the", "of", "and", "or", "in", "to", "for", "a", "an", "with", "on", "by", "from",
    "is", "are", "be", "as", "at", "that", "this", "which", "what", "why", "how", "explain",
    "define", "describe", "discuss", "write", "short", "note", "notes", "state", "list",
    "compare", "differentiate", "illustrate", "example", "examples", "suitable", "neat",
    "diagram", "diagrams", "sketches", "following", "any", "two", "one", "three", "using",
    "between", "various", "types", "detail", "briefly", "calculate", "find", "determine",
    "prove", "derive", "show", "given", "question", "questions", "answer", "attempt",
    "solve", "all", "carry", "marks", "credit", "unit", "module",
})


def _tokenize(text: str) -> list[str]:
    return _TOKEN_RE.findall(text.lower())


def _content_tokens(text: str) -> list[str]:
    return [tok for tok in _tokenize(text) if tok not in _EXAM_STOPWORDS and len(tok) > 1]


def is_boilerplate_question(text: str) -> bool:
    """Return True if text is an exam instruction, cover snippet, or bare stem prompt."""
    clean = re.sub(r"\s+", " ", (text or "")).strip()
    if not clean:
        return True
    if _PURE_INSTRUCTION_Q_RE.search(clean) and len(clean) < 260:
        return True
    if _STEM_ONLY_HEADER_RE.match(clean):
        return True
    return False


@dataclass
class ExtractedQuestion:
    question_id: str
    paper_id: str
    course_id: str
    year: int | None
    session: str
    exam_type: str
    page_number: int
    label: str
    text: str
    marks: float | None
    unit_number: int | None = None
    unit_title: str | None = None
    topic: str | None = None
    topic_score: float = 0.0
    weightage_tier: str = "Standard"
    repeat_cluster_id: str | None = None
    repeat_count: int = 1
    repeat_years: list[int] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


_HAS_INLINE_MARKS_RE = re.compile(
    r"(?:\d{1,2}(?:\.\d+)?\s*(?:\(\s*CO\s*\d+[^)]*\)|Marks?)|\[\s*\d{1,2}(?:\.\d+)?\s*(?:Marks?|M)?\s*\])$",
    re.IGNORECASE,
)


def _strip_marks(text: str) -> tuple[str, float | None]:
    m = _MARKS_END_RE.search(text)
    if not m:
        return text.strip(), None
    raw_val = m.group(1) or m.group(2) or m.group(3) or m.group(4)
    marks = float(raw_val)
    if marks <= 0 or marks > 30:
        return text.strip(), None
    # Avoid stripping bare trailing years or standalone numbers unless preceded by punctuation or CO/Marks
    if m.group(4) is not None:
        prefix = text[: m.start()].rstrip()
        if not prefix or prefix[-1] not in "?.:)":
            return text.strip(), None
    cleaned = text[: m.start()].strip(" .:-")
    return cleaned, marks


def _clean_question_and_extract_marks(raw_joined: str) -> tuple[str, float | None]:
    """Strip page-footer noise & (CO...) tags while recovering embedded marks."""
    text = re.sub(r"\s*[-=]{2,}\s*Page\s*\d+(?:\s+of\s+\d+)?\s*[-=]{2,}\s*", " ", raw_joined, flags=re.IGNORECASE)
    text = re.sub(r"\s*(?:\bContd\b\.?|\bP\.?\s*T\.?\s*O\b\.?)\s*", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+\d{1,2}\s+\d{2,3}\s+[A-Z]\s*$", "", text)
    text = re.sub(r"(?<=[)\]])\s+[A-Z]\s*$", "", text)
    text = re.sub(r"\s+", " ", text).strip()

    cleaned, marks = _strip_marks(text)
    cleaned = _INLINE_CO_PAREN_RE.sub("", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" :-")
    if marks is None:
        cleaned2, marks2 = _strip_marks(cleaned)
        if marks2 is not None:
            cleaned, marks = cleaned2, marks2
    return cleaned, marks


def _preprocess_page_lines(page_text: str) -> list[str]:
    lines: list[str] = []
    for raw in page_text.splitlines():
        expanded = _INLINE_NEXT_SUB_RE.sub(r"\1\n\2 ", raw)
        for part in expanded.splitlines():
            clean = part.strip()
            if clean:
                lines.append(clean)
    return lines


def split_questions(
    page_texts: list[str],
    paper_id: str,
    course_id: str,
    year: int | None,
    session: str,
    exam_type: str,
) -> list[ExtractedQuestion]:
    """Split OCR page texts into numbered questions and sub-questions with marks."""
    questions: list[ExtractedQuestion] = []
    current_q_num: str | None = None
    current_label = "Q1"
    current_lines: list[str] = []
    current_page = 1
    in_instructions = False
    saw_inst_bullet = False
    started_questions = False
    in_inline_list = False
    inline_list_num = 0

    def flush() -> None:
        nonlocal current_lines
        joined = re.sub(r"\s+", " ", " ".join(current_lines)).strip()
        current_lines = []
        if len(joined) < 16:
            return
        clean_text, marks = _clean_question_and_extract_marks(joined)
        if len(clean_text) < 12 or is_boilerplate_question(clean_text):
            return
        qid = hashlib.sha1(f"{paper_id}:{current_label}:{clean_text[:80]}".encode("utf-8")).hexdigest()[:12]
        questions.append(
            ExtractedQuestion(
                question_id=qid,
                paper_id=paper_id,
                course_id=course_id,
                year=year,
                session=session,
                exam_type=exam_type,
                page_number=current_page,
                label=current_label,
                text=clean_text,
                marks=marks,
            )
        )

    for page_idx, page_text in enumerate(page_texts, start=1):
        for line in _preprocess_page_lines(page_text):
            if _PAPER_RESET_RE.match(line):
                if started_questions:
                    flush()
                started_questions = False
                in_instructions = False
                saw_inst_bullet = False
                in_inline_list = False
                inline_list_num = 0
                current_q_num = None
                current_label = "Q1"
                current_lines = []
                continue

            if _BOILERPLATE_LINE_RE.match(line):
                continue

            if not started_questions and _INSTRUCTION_START_RE.search(line):
                in_instructions = True
                saw_inst_bullet = False
                current_lines = []
                continue

            if in_instructions:
                if (
                    re.match(r"^\(\d+\)\s*", line)
                    or _PURE_INSTRUCTION_Q_RE.search(line)
                    or _INSTRUCTION_CONT_RE.match(line)
                    or _PAPER_RESET_RE.match(line)
                ):
                    if re.match(r"^\(\d+\)\s*", line) or _PURE_INSTRUCTION_Q_RE.search(line):
                        saw_inst_bullet = True
                    continue
                m_start = _MAIN_Q_RE.match(line)
                if m_start:
                    start_num = int(m_start.group(2) or m_start.group(3))
                    start_rest = (m_start.group(4) or "").strip()
                    if start_num == 1 and not _PURE_INSTRUCTION_Q_RE.search(start_rest):
                        in_instructions = False
                    else:
                        continue
                elif (
                    _SUB_Q_RE.match(line)
                    or _HAS_INLINE_MARKS_RE.search(line)
                    or (
                        saw_inst_bullet
                        and len(line) >= 24
                        and not re.match(
                            r"^(?:Section|Part|Group|Time|Max|Course|Semester|"
                            r"First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|"
                            r"B\.?\s*E|M\.?\s*Tech|M\.?\s*B\.?\s*A|M\.?\s*C\.?\s*A|B\.?\s*C\.?\s*A|B\.?\s*B\.?\s*A)\b",
                            line,
                            re.IGNORECASE,
                        )
                    )
                ):
                    in_instructions = False
                    started_questions = True
                    current_q_num = "1"
                    current_label = "Q1"
                    current_page = page_idx
                else:
                    continue

            if re.fullmatch(r"OR", line, re.IGNORECASE):
                flush()
                in_inline_list = False
                inline_list_num = 0
                continue

            m_main = _MAIN_Q_RE.match(line)
            if m_main:
                is_explicit_q = bool(m_main.group(1))
                qnum_int = int(m_main.group(2) or m_main.group(3))
                rest = (m_main.group(4) or "").strip()
                if 1 <= qnum_int <= 20:
                    if started_questions and not is_explicit_q and current_q_num is not None:
                        cur_int = int(current_q_num)
                        last_line = current_lines[-1].rstrip() if current_lines else ""
                        last_ends_colon = last_line.endswith((":", ":-", ":—"))
                        prev_has_marks = bool(
                            last_line and (_MARKS_END_RE.search(last_line) or _INLINE_CO_PAREN_RE.search(last_line))
                        )
                        if last_ends_colon and qnum_int <= 5 and (qnum_int == 1 or qnum_int != cur_int + 1):
                            in_inline_list = True
                            inline_list_num = qnum_int
                            current_lines.append(line)
                            continue
                        if (
                            in_inline_list
                            and not _SUB_Q_RE.match(rest)
                            and not prev_has_marks
                            and (qnum_int == inline_list_num + 1 or qnum_int <= cur_int)
                        ):
                            inline_list_num = qnum_int
                            current_lines.append(line)
                            continue

                    in_inline_list = False
                    inline_list_num = 0
                    if not started_questions:
                        # Discard cover metadata lines collected prior to Q1
                        current_lines = []
                        started_questions = True
                    else:
                        flush()
                    qnum = str(qnum_int)
                    current_q_num = qnum
                    current_page = page_idx

                    m_sub_inline = _SUB_Q_RE.match(rest) if rest else None
                    if m_sub_inline:
                        sub = m_sub_inline.group(1) or m_sub_inline.group(2) or m_sub_inline.group(3)
                        current_label = f"Q{qnum}({sub.lower()})"
                        sub_rest = (m_sub_inline.group(4) or "").strip()
                        if sub_rest:
                            current_lines = [sub_rest]
                    else:
                        current_label = f"Q{qnum}"
                        if rest:
                            current_lines = [rest]
                    continue

            m_sub = _SUB_Q_RE.match(line)
            if m_sub and current_q_num is not None:
                flush()
                in_inline_list = False
                inline_list_num = 0
                sub = m_sub.group(1) or m_sub.group(2) or m_sub.group(3)
                current_label = f"Q{current_q_num}({sub.lower()})"
                current_page = page_idx
                sub_rest = (m_sub.group(4) or "").strip()
                if sub_rest:
                    current_lines = [sub_rest]
                continue

            if not started_questions and _PURE_INSTRUCTION_Q_RE.search(line):
                continue

            if not current_lines and current_q_num is None:
                current_page = page_idx
            current_lines.append(line)

    flush()
    return questions


class TextSimilarityBackend:
    """Computes L2-normalized embeddings via SentenceTransformer or fast TF-IDF fallback."""

    def __init__(self, model_name: str = "BAAI/bge-small-en-v1.5") -> None:
        self.model_name = model_name
        self._st_model = None
        self._tried_st = False

    def _get_st_model(self):
        if not self._tried_st:
            self._tried_st = True
            try:
                from sentence_transformers import SentenceTransformer  # type: ignore

                self._st_model = SentenceTransformer(self.model_name)
            except Exception:
                self._st_model = None
        return self._st_model

    def encode_pair_space(self, texts_a: list[str], texts_b: list[str]) -> tuple[np.ndarray, np.ndarray]:
        """Encode two text lists into the exact same L2-normalized vector space."""
        model = self._get_st_model()
        if model is not None:
            emb_a = (
                np.asarray(model.encode(texts_a, normalize_embeddings=True, show_progress_bar=False), dtype=np.float32)
                if texts_a
                else np.zeros((0, 0), dtype=np.float32)
            )
            if texts_b:
                emb_b = np.asarray(
                    model.encode(texts_b, normalize_embeddings=True, show_progress_bar=False),
                    dtype=np.float32,
                )
            else:
                dim = emb_a.shape[1] if emb_a.ndim == 2 else 0
                emb_b = np.zeros((0, dim), dtype=np.float32)
            return emb_a, emb_b

        # Pure-NumPy TF-IDF + char 3-gram fallback (fast, zero heavy dependencies)
        combined = texts_a + texts_b
        vocab: dict[str, int] = {}
        doc_tokens: list[list[str]] = []
        for doc in combined:
            words = _tokenize(doc)
            grams = [doc.lower()[i : i + 3] for i in range(max(0, len(doc) - 2)) if doc[i : i + 3].strip()]
            toks = words + grams
            doc_tokens.append(toks)
            for tok in set(toks):
                if tok not in vocab:
                    vocab[tok] = len(vocab)

        if not vocab:
            return np.zeros((len(texts_a), 1), dtype=np.float32), np.zeros((len(texts_b), 1), dtype=np.float32)

        n_docs = len(combined)
        df = np.zeros(len(vocab), dtype=np.float32)
        mat = np.zeros((n_docs, len(vocab)), dtype=np.float32)
        for row_idx, toks in enumerate(doc_tokens):
            seen_row: set[int] = set()
            for tok in toks:
                col = vocab[tok]
                mat[row_idx, col] += 1.0
                if col not in seen_row:
                    df[col] += 1.0
                    seen_row.add(col)

        idf = np.log((1.0 + n_docs) / (1.0 + df)) + 1.0
        mat *= idf
        norms = np.linalg.norm(mat, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        mat /= norms
        return mat[: len(texts_a)], mat[len(texts_a) :]


def map_questions_to_syllabus(
    questions: list[ExtractedQuestion],
    syllabus: ParsedSyllabus | None,
    backend: TextSimilarityBackend,
) -> np.ndarray | None:
    """Assign syllabus unit_number, unit_title, topic, and topic_score in-place; return question embeddings."""
    if not questions or syllabus is None or not syllabus.units:
        return None

    topic_records: list[tuple[int, str, str, str]] = []
    for unit in syllabus.units:
        candidates = unit.topics if unit.topics else [unit.title]
        for topic in candidates:
            rich_text = f"Unit {unit.unit_number} {unit.title}: {topic}"
            topic_records.append((unit.unit_number, unit.title, topic, rich_text))

    if not topic_records:
        return None

    q_texts = [q.text for q in questions]
    t_texts = [rec[3] for rec in topic_records]

    q_emb, t_emb = backend.encode_pair_space(q_texts, t_texts)
    sim_matrix = q_emb @ t_emb.T

    bm25_corpus = [_content_tokens(t) or _tokenize(t) for t in t_texts]
    topic_content_sets = [set(_content_tokens(t)) for t in t_texts]
    bm25 = BM25Okapi(bm25_corpus)

    for idx, question in enumerate(questions):
        if is_boilerplate_question(question.text):
            continue
        q_ctoks = _content_tokens(question.text)
        if not q_ctoks:
            continue
        q_cset = set(q_ctoks)
        bm_scores = np.asarray(bm25.get_scores(q_ctoks), dtype=np.float32)
        max_bm = float(np.max(bm_scores)) if bm_scores.size else 0.0
        if max_bm > 0:
            denom = max(max_bm, 4.0)
            bm_scores = np.clip(bm_scores / denom, 0.0, 1.0)

        combined = 0.65 * sim_matrix[idx] + 0.35 * bm_scores
        best_idx = int(np.argmax(combined))
        best_score = float(combined[best_idx])
        has_overlap = bool(q_cset & topic_content_sets[best_idx])

        if best_score >= 0.20 and (has_overlap or float(sim_matrix[idx, best_idx]) >= 0.32):
            unit_num, unit_title, topic_name, _ = topic_records[best_idx]
            question.unit_number = unit_num
            question.unit_title = unit_title
            question.topic = topic_name
            question.topic_score = round(best_score, 3)

    return q_emb


_CLASS_LETTER_RE = re.compile(r"\bclass\s*[-]?\s*(ab|[a-d])\b", re.IGNORECASE)
_IC_MODEL_RE = re.compile(r"\b(?:ic\s*)?(555|741|8085|8086|8051|8255|8259)\b", re.IGNORECASE)
_PART_TAG_RE = re.compile(r"\bpart\s*[-]?\s*(i{1,3}|iv|[1-4])\b", re.IGNORECASE)
_EXCLUSIVE_CONCEPT_GROUPS: tuple[tuple[str, ...], ...] = (
    ("voltage", "current"),
    ("step up", "step down"),
    ("half wave", "full wave"),
    ("open loop", "closed loop"),
    ("inverting", "non inverting"),
    ("forward", "reverse"),
    ("synchronous", "asynchronous"),
    ("simplex", "duplex"),
    ("half duplex", "full duplex"),
    ("tcp", "udp"),
    ("fifo", "lru"),
    ("bfs", "dfs"),
    ("prim", "kruskal"),
    ("mealy", "moore"),
    ("sram", "dram"),
    ("risc", "cisc"),
    ("npn", "pnp"),
    ("n type", "p type"),
    ("encoder", "decoder"),
    ("multiplexer", "demultiplexer"),
    ("modulator", "demodulator"),
    ("differentiator", "integrator"),
    ("encryption", "decryption"),
    ("binomial", "poisson", "normal"),
    ("call by value", "call by reference"),
    ("ipv4", "ipv6"),
    ("superplasticizers", "construction chemicals"),
)


def _has_domain_conflict(text_a: str, text_b: str) -> bool:
    """Reject near-duplicate repeat merges when domain-critical variant tokens conflict."""
    cls_a = {m.lower() for m in _CLASS_LETTER_RE.findall(text_a)}
    cls_b = {m.lower() for m in _CLASS_LETTER_RE.findall(text_b)}
    if cls_a and cls_b and cls_a != cls_b:
        return True

    ic_a = set(_IC_MODEL_RE.findall(text_a))
    ic_b = set(_IC_MODEL_RE.findall(text_b))
    if ic_a and ic_b and ic_a != ic_b:
        return True

    part_a = {m.lower() for m in _PART_TAG_RE.findall(text_a)}
    part_b = {m.lower() for m in _PART_TAG_RE.findall(text_b)}
    if part_a and part_b and part_a != part_b:
        return True

    norm_a = " " + re.sub(r"[^a-z0-9]+", " ", text_a.lower()).strip() + " "
    norm_b = " " + re.sub(r"[^a-z0-9]+", " ", text_b.lower()).strip() + " "
    for group in _EXCLUSIVE_CONCEPT_GROUPS:
        in_a = {term for term in group if f" {term} " in norm_a}
        in_b = {term for term in group if f" {term} " in norm_b}
        if len(in_a) == 1 and len(in_b) == 1 and in_a != in_b:
            return True
    return False


def analyze_course_questions(
    questions: list[ExtractedQuestion],
    syllabus: ParsedSyllabus | None,
    backend: TextSimilarityBackend,
    repeat_threshold: float = 0.80,
    high_weightage_share: float = 0.22,
    medium_weightage_share: float = 0.14,
) -> dict:
    """Compute syllabus unit weightage shares and repeated-question clusters for one course."""
    q_emb = map_questions_to_syllabus(questions, syllabus, backend)

    unit_marks: dict[int, float] = defaultdict(float)
    unit_q_count: dict[int, int] = defaultdict(int)
    unit_papers: dict[int, set[str]] = defaultdict(set)
    unit_titles: dict[int, str] = {}

    if syllabus:
        for unit in syllabus.units:
            unit_titles[unit.unit_number] = unit.title

    all_papers = {q.paper_id for q in questions}
    total_marks = 0.0
    for q in questions:
        if is_boilerplate_question(q.text):
            continue
        pts = q.marks if q.marks is not None else 5.0
        total_marks += pts
        if q.unit_number is not None:
            unit_marks[q.unit_number] += pts
            unit_q_count[q.unit_number] += 1
            unit_papers[q.unit_number].add(q.paper_id)
            if q.unit_title:
                unit_titles.setdefault(q.unit_number, q.unit_title)

    unit_stats: list[dict] = []
    tier_by_unit: dict[int, str] = {}
    unit_nums = sorted(set(unit_titles.keys()) | set(unit_marks.keys()))
    for u_num in unit_nums:
        marks_sum = unit_marks.get(u_num, 0.0)
        share = (marks_sum / total_marks) if total_marks > 0 else 0.0
        if share >= high_weightage_share:
            tier = "High"
        elif share >= medium_weightage_share:
            tier = "Medium"
        else:
            tier = "Standard"
        tier_by_unit[u_num] = tier
        p_count = len(unit_papers.get(u_num, set()))
        unit_stats.append(
            {
                "unit_number": u_num,
                "unit_title": unit_titles.get(u_num, f"Unit {u_num}"),
                "total_marks": round(marks_sum, 1),
                "marks_share_pct": round(share * 100, 1),
                "question_count": unit_q_count.get(u_num, 0),
                "papers_appeared": p_count,
                "papers_appeared_pct": round((p_count / len(all_papers)) * 100, 1) if all_papers else 0.0,
                "weightage_tier": tier,
            }
        )

    for q in questions:
        if q.unit_number is not None:
            q.weightage_tier = tier_by_unit.get(q.unit_number, "Standard")

    repeated_clusters: list[dict] = []
    if len(questions) >= 2:
        if q_emb is not None and len(q_emb) == len(questions):
            emb = q_emb
        else:
            q_texts = [q.text for q in questions]
            emb, _ = backend.encode_pair_space(q_texts, [])
        sim = emb @ emb.T

        visited: set[int] = set()
        cluster_idx = 0
        for i in range(len(questions)):
            if i in visited:
                continue
            qi = questions[i]
            if len(qi.text.strip()) < 25 or is_boilerplate_question(qi.text):
                visited.add(i)
                continue
            members = [i]
            visited.add(i)
            for j in range(i + 1, len(questions)):
                if j in visited:
                    continue
                qj = questions[j]
                if qi.paper_id == qj.paper_id:
                    continue
                if len(qj.text.strip()) < 25 or is_boilerplate_question(qj.text):
                    visited.add(j)
                    continue
                if float(sim[i, j]) >= repeat_threshold and not _has_domain_conflict(qi.text, qj.text):
                    members.append(j)
                    visited.add(j)

            distinct_papers = {questions[m].paper_id for m in members}
            if len(distinct_papers) >= 2:
                cluster_idx += 1
                cid = f"rep-{cluster_idx:03d}"
                years = sorted({questions[m].year for m in members if questions[m].year is not None})
                for m in members:
                    questions[m].repeat_cluster_id = cid
                    questions[m].repeat_count = len(distinct_papers)
                    questions[m].repeat_years = years
                repeated_clusters.append(
                    {
                        "cluster_id": cid,
                        "representative_text": questions[members[0]].text,
                        "repeat_count": len(distinct_papers),
                        "years": years,
                        "unit_number": questions[members[0]].unit_number,
                        "topic": questions[members[0]].topic,
                        "question_ids": [questions[m].question_id for m in members],
                    }
                )

    repeated_clusters.sort(key=lambda item: (-item["repeat_count"], item["representative_text"]))
    return {
        "unit_stats": unit_stats,
        "repeated_clusters": repeated_clusters,
    }
