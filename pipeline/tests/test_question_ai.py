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
    from pyq_pipeline.question_ai import ExtractedQuestion, _has_domain_conflict, map_questions_to_syllabus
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

