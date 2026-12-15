from pyq_pipeline.question_ai import (
    TextSimilarityBackend,
    analyze_course_questions,
    split_questions,
)
from pyq_pipeline.syllabus_parser import ParsedSyllabus, SyllabusUnit


def test_split_questions_and_analyze_weightage_and_repeats():
    syllabus = ParsedSyllabus(
        course_slug="data-structures",
        course_code="CST201",
        course_name="Data Structures",
        source_file="cst201.txt",
        units=[
            SyllabusUnit(1, "Linear Structures", 8, ["Linked list operations", "Stack infix to postfix conversion"]),
            SyllabusUnit(2, "Trees and Graphs", 10, ["AVL tree rotations", "Dijkstra shortest path algorithm"]),
            SyllabusUnit(3, "Hashing", 6, ["Hash collision resolution chaining linear probing"]),
        ],
    )

    paper_2022 = [
        """
        P.T.O.
        Q.1 (a) Explain AVL tree rotations with an example insertion sequence. [8 Marks]
        (b) Apply Dijkstra shortest path algorithm on a weighted graph. (7 Marks)
        OR
        Q.2 (a) Convert an infix expression to postfix using a stack. [5 Marks]
        (b) Explain linear probing and chaining in hash tables. [5 Marks]
        """
    ]
    paper_2024 = [
        """
        Q.1 (a) Explain AVL tree rotations with an example insertion sequence. [8 Marks]
        (b) Write an algorithm for Dijkstra shortest path in a directed graph. [7 Marks]
        Q.2 (a) Compare singly and doubly linked list operations. [5 Marks]
        """
    ]

    qs_2022 = split_questions(paper_2022, "p2022", "be__ds", 2022, "Summer", "Regular")
    qs_2024 = split_questions(paper_2024, "p2024", "be__ds", 2024, "Summer", "Regular")
    assert len(qs_2022) == 4
    assert qs_2022[0].label == "Q1(a)"
    assert qs_2022[0].marks == 8.0
    assert qs_2022[1].marks == 7.0

    all_qs = qs_2022 + qs_2024
    backend = TextSimilarityBackend()
    analytics = analyze_course_questions(all_qs, syllabus, backend)

    unit2_stat = next(u for u in analytics["unit_stats"] if u["unit_number"] == 2)
    assert unit2_stat["weightage_tier"] == "High"
    assert unit2_stat["marks_share_pct"] >= 50.0
    assert len(analytics["repeated_clusters"]) >= 1
    assert any(c["repeat_count"] == 2 and 2022 in c["years"] and 2024 in c["years"] for c in analytics["repeated_clusters"])


def test_split_questions_real_rbu_format_multiline_and_co_marks():
    real_rbu_page = """
    KVLU/MW - 25 / 5614
    RAMDEOBABA UNIVERSITY, NAGPUR
    Course Code : 24EE07HT0301
    Time : 3 Hours ] [ Max. Marks : 50
    Instructions to Candidates :-
    (1) Due credit will be given to neatness.
    (2) Use of non-programmable calculator is permitted.
    1.
    (a)
    Compare Electric Vehicle with Conventional Vehicle.
    5(CO1/L2)
    (b) Explain the current Electric Vehicle policies and emissions. 5(CO1/L2)
    OR
    2.
    (a) Find the tractive efforts for the following vehicles at velocity V1.
    10(CO2/L3)
    """
    qs = split_questions([real_rbu_page], "rbu1", "be__ev", 2025, "Winter", "Make-Up")
    assert len(qs) == 3
    assert qs[0].label == "Q1(a)"
    assert qs[0].marks == 5.0
    assert "Compare Electric Vehicle" in qs[0].text
    assert qs[1].label == "Q1(b)"
    assert qs[1].marks == 5.0
    assert qs[2].label == "Q2(a)"
    assert qs[2].marks == 10.0


def test_analyze_course_questions_encodes_once_with_syllabus():
    from pyq_pipeline.syllabus_parser import ParsedSyllabus, SyllabusUnit

    syllabus = ParsedSyllabus(
        course_slug="signals",
        course_code="CST301",
        course_name="Signals",
        source_file="signals.pdf",
        units=[SyllabusUnit(1, "Fourier Transform", 8, ["fourier transform", "spectral analysis"])],
        program="B. E",
        program_slug="be",
        department="CSE",
        dept_slug="cse",
    )
    backend = TextSimilarityBackend()
    calls: list[tuple[int, int]] = []
    # Mock encode_pair_space to verify analyze_course_questions encodes only once without downloading weights
    import numpy as np

    def fake_encode(texts_a, texts_b):
        calls.append((len(texts_a), len(texts_b)))
        emb_a = np.tile(np.array([[1.0, 0.0]], dtype=np.float32), (len(texts_a), 1))
        emb_b = np.tile(np.array([[1.0, 0.0]], dtype=np.float32), (len(texts_b), 1)) if texts_b else np.zeros((0, 2), dtype=np.float32)
        return emb_a, emb_b

    backend.encode_pair_space = fake_encode  # type: ignore[method-assign]

    q1 = split_questions(["1. (a) Derive Fourier Transform properties and prove linearity. 6"], "p1", "c1", 2023, "Summer", "ESE")[0]
    q2 = split_questions(["1. (a) Derive Fourier Transform properties and show linearity. 6"], "p2", "c1", 2024, "Summer", "ESE")[0]
    analytics = analyze_course_questions([q1, q2], syllabus, backend)
    assert len(calls) == 1
    assert calls[0][0] == 2
    assert len(analytics["repeated_clusters"]) == 1


def test_marks_recovery_co_strip_inline_lists_and_paper_reset():
    page1 = """
    RAMDEOBABA UNIVERSITY, NAGPUR
    Course Code : 24CS01
    Instructions to Candidates :-
    1. All questions carry equal marks unless specified.
    2. Assume suitable data wherever necessary.
    Attempt any Two :
    1. (a) Compare OSI layers:
    1. Physical layer responsibilities
    2. Data link layer framing
    4(CO3/L1) Contd.
    (b) Explain TCP congestion control in detail. 3(CO4/L2) 2 55 D
    --- Page 2 ---
    Course Code : 24CS01
    SECOND PAPER EXAMINATION
    Instructions to Candidates :-
    1. Attempt any Five questions.
    1. (a) Explain deadlock prevention strategies with examples. P.T.O. 5(CO2,3)
    """
    qs = split_questions([page1], "p_reset", "be__cn", 2025, "Summer", "ESE")
    texts = [q.text for q in qs]
    assert not any("All questions carry" in t for t in texts)
    assert not any("Attempt any Two" in t for t in texts)
    assert not any("Attempt any Five" in t for t in texts)
    assert len(qs) == 3
    assert qs[0].marks == 4.0
    assert "Physical layer responsibilities" in qs[0].text
    assert "CO3" not in qs[0].text and "Contd." not in qs[0].text
    assert qs[1].marks == 3.0
    assert "CO4" not in qs[1].text
    assert qs[2].marks == 5.0
    assert "deadlock prevention" in qs[2].text.lower()
    assert "P.T.O." not in qs[2].text


def test_bm25_threshold_and_domain_conflict_guards():
    from pyq_pipeline.question_ai import (
        ExtractedQuestion,
        _has_domain_conflict,
        map_questions_to_syllabus,
    )
    from pyq_pipeline.syllabus_parser import ParsedSyllabus, SyllabusUnit

    syllabus = ParsedSyllabus(
        course_slug="analog-circuits",
        course_code="ECT201",
        course_name="Analog Circuits",
        source_file="analog.pdf",
        units=[SyllabusUnit(1, "Amplifiers", 8, ["class a power amplifier", "voltage series feedback", "ic 555 timer"])],
        program="B. E",
        program_slug="be",
        department="ECE",
        dept_slug="ece",
    )

    class ZeroSemanticBackend(TextSimilarityBackend):
        def encode_pair_space(self, texts_a, texts_b):
            import numpy as np
            return np.zeros((len(texts_a), 4), dtype=np.float32), np.zeros((len(texts_b), 4), dtype=np.float32)

    generic_q = ExtractedQuestion(
        question_id="qgen1",
        paper_id="px",
        course_id="be__analog",
        year=2024,
        session="Summer",
        exam_type="ESE",
        page_number=1,
        label="Q1",
        text="Explain the define what and write notes on general method.",
        marks=5.0,
    )
    map_questions_to_syllabus([generic_q], syllabus, ZeroSemanticBackend())
    assert generic_q.unit_number is None

    assert _has_domain_conflict("Explain Class A power amplifier efficiency.", "Explain Class B power amplifier efficiency.") is True
    assert _has_domain_conflict("Derive voltage series feedback gain.", "Derive current series feedback gain.") is True
    assert _has_domain_conflict("Design astable multivibrator using IC 555.", "Design inverting amplifier using IC 741.") is True
    assert _has_domain_conflict("Explain step up chopper circuit.", "Explain step down chopper circuit.") is True
    assert _has_domain_conflict("Explain Karnaugh map minimization Method.", "Explain Karnaugh map simplification Method.") is False


def test_gold_benchmark_boilerplate_lift_conflicts_and_short_clusters():
    import json
    from pathlib import Path

    import pytest
    from pyq_pipeline.question_ai import (
        ExtractedQuestion,
        _has_domain_conflict,
        is_boilerplate_question,
    )
    from pyq_pipeline.syllabus_parser import ParsedSyllabus, SyllabusUnit

    fixture_path = Path(__file__).resolve().parent / "fixtures" / "gold_questions.json"
    gold = json.loads(fixture_path.read_text(encoding="utf-8"))

    # 1. Zero boilerplate leakage across 45 realistic traps & genuine sketch/Arduino questions
    for item in gold["boilerplate_traps"]:
        assert is_boilerplate_question(item["text"]) is item["is_boilerplate"], item
    stem_with_emdash_marks = split_questions(
        ["1. Solve any two :\u2014 10\n2. Explain CAP theorem in DBMS. 10"],
        "p_stem",
        "be__cse__dbms",
        2024,
        "Summer",
        "Regular",
    )
    assert len(stem_with_emdash_marks) == 1
    assert "CAP theorem" in stem_with_emdash_marks[0].text
    assert stem_with_emdash_marks[0].marks == 10.0

    # 2. Backend safety warning, active_backend, and default repeat_threshold calibration
    backend = TextSimilarityBackend()
    with pytest.warns(RuntimeWarning, match="falling back to TF-IDF"):
        active = backend.active_backend
    assert active == "tfidf"
    assert backend.is_st_active is False

    # 3. 6-unit lift, 17-topic vs 4-topic unit normalization, marks_coverage_pct, & precision/recall
    units = [SyllabusUnit(**u, raw_text="") for u in gold["syllabus"]["units"]]
    syllabus = ParsedSyllabus(
        course_slug=gold["syllabus"]["course_slug"],
        course_code=gold["syllabus"]["course_code"],
        course_name=gold["syllabus"]["course_name"],
        source_file=gold["syllabus"]["source_file"],
        units=units,
    )
    q_objs = [
        ExtractedQuestion(
            question_id=q["id"],
            paper_id=q["paper_id"],
            course_id="be__cse__benchmark",
            year=q["year"],
            session="Summer",
            exam_type="Regular",
            page_number=1,
            label="Q1",
            text=q["text"],
            marks=q["marks"],
        )
        for q in gold["questions"]
    ]
    # Add an unmapped question with 10 marks to prove marks_share_pct isn't diluted
    q_objs.append(
        ExtractedQuestion(
            question_id="q-unmapped",
            paper_id="p2025",
            course_id="be__cse__benchmark",
            year=2025,
            session="Summer",
            exam_type="Regular",
            page_number=1,
            label="Q9",
            text="Discuss general ethics in professional engineering workplace conduct.",
            marks=10.0,
        )
    )
    # Add same-paper near-duplicate of q-044 ("CAP theorem in DBMS.") to test member_papers guard
    q_objs.append(
        ExtractedQuestion(
            question_id="q-same-paper-dup",
            paper_id="p2022",
            course_id="be__cse__benchmark",
            year=2022,
            session="Summer",
            exam_type="Regular",
            page_number=2,
            label="Q9",
            text="CAP theorem in DBMS.",
            marks=None,
        )
    )

    analytics = analyze_course_questions(q_objs, syllabus, backend)
    gold_by_id = {q["id"]: q for q in gold["questions"]}
    correct = sum(
        1
        for q in q_objs
        if q.question_id in gold_by_id and q.unit_number == gold_by_id[q.question_id]["expected_unit"]
    )
    mapped = sum(1 for q in q_objs if q.question_id in gold_by_id and q.unit_number is not None)
    precision = correct / max(mapped, 1)
    recall = correct / len(gold["questions"])
    assert precision >= 0.90
    assert recall >= 0.90

    total_share = sum(u["marks_share_pct"] for u in analytics["unit_stats"])
    assert 99.5 <= total_share <= 100.5
    assert analytics["marks_coverage_pct"] >= 95.0
    for u in analytics["unit_stats"]:
        assert "marks_coverage_pct" in u
    u6 = next(u for u in analytics["unit_stats"] if u["unit_number"] == 6)
    assert u6["weightage_tier"] == "High"  # 6-unit lift >= 1.25 even with 4 topics vs 17-topic Unit 1

    # Short question "CAP theorem in DBMS." clustered across p2022 & p2023 without duplicate p2022 entry
    cap_cluster = next(
        (c for c in analytics["repeated_clusters"] if "CAP theorem in DBMS" in c["representative_text"]),
        None,
    )
    assert cap_cluster is not None
    assert cap_cluster["repeat_count"] == 2
    assert len(cap_cluster["question_ids"]) == cap_cluster["repeat_count"]

    # 4. Equation / numeric / domain conflicts must reject clustering
    for txt_a, txt_b in gold["conflict_pairs"]:
        assert _has_domain_conflict(txt_a, txt_b) is True

    # 5. Calibration check: ST backend uses 0.84 default when repeat_threshold is None
    import numpy as np

    class FakeStBackend(TextSimilarityBackend):
        @property
        def is_st_active(self) -> bool:
            return True

        @property
        def active_backend(self) -> str:
            return "bge:deadbeef"

        def encode_pair_space(self, texts_a, texts_b):
            v0 = np.array([1.0, 0.0], dtype=np.float32)
            v1 = np.array([0.82, float(np.sqrt(1.0 - 0.82**2))], dtype=np.float32)
            emb_a = np.vstack([v0, v1])[: len(texts_a)]
            emb_b = np.zeros((0, 2), dtype=np.float32) if not texts_b else np.tile(v0, (len(texts_b), 1))
            return emb_a, emb_b

    st_q1 = ExtractedQuestion("s1", "p1", "c", 2023, "Summer", "Regular", 1, "Q1", "Explain virtual memory paging.", 5.0)
    st_q2 = ExtractedQuestion("s2", "p2", "c", 2024, "Summer", "Regular", 1, "Q1", "Describe virtual memory paging.", 5.0)
    res_bge = analyze_course_questions([st_q1, st_q2], None, FakeStBackend())
    assert len(res_bge["repeated_clusters"]) == 0  # 0.82 < 0.84
    res_tfidf = analyze_course_questions([st_q1, st_q2], None, FakeStBackend(), repeat_threshold=0.80)
    assert len(res_tfidf["repeated_clusters"]) == 1  # explicit 0.80 merges 0.82

    # 6. Residual OCR instruction & bare-stem regressions stay filtered
    for noise in (
        "Ulustrate your answers with neat sketches wherever necessary.",
        "Mllustrate your answers with the help of neat sketches.",
        "Due credit will be awarded for neatness and adequate dimensions.",
        "Due credits shall be given to neatness and labeling.",
        "Weightage will be given to explanation with neat diagram, wherever necessary.",
        "Each question has the marks that are indicated against them.",
        "Use of heat transfer data book is permitted.",
        "Give suitable illustrations and examples wherever necessary.",
        "Support your answers with examples and cases.",
        "Write a short note on (any two) :—",
        "Answer the following questions in short :––",
        "Solve any two : -z -z",
        "Explain with a diagram if required.",
        "Use of programmable calculator is not permitted.",
        "All question compulsory",
        "All of the mentioned",
    ):
        assert is_boilerplate_question(noise) is True, noise

