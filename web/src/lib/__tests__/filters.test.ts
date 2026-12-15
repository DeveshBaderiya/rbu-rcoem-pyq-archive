import { describe, expect, it } from "vitest";
import {
  computeUnitWeightageForCourse,
  filterAndSortCourses,
  filterCoursePapers,
  filterCourseQuestions,
  formatCourseBranchLabel,
  getCoursePaperFilterOptions,
  isBoilerplateQuestionText,
  isCourseIdentifierQuery,
  isOcrUnavailablePaper,
  parsePagefindExcerpt,
  rehydrateCourseDetail,
  tokenizeSearchQuery,
} from "../filters";
import type { CatalogCourseSummary, CourseDetail, ExtractedQuestion, PaperRecord } from "../types";

function makeCourse(overrides: Partial<CatalogCourseSummary>): CatalogCourseSummary {
  return {
    course_id: "be__sample",
    subject_slug: "sample",
    course_name: "Sample Course",
    program: "B. E",
    branches: ["CSE"],
    semesters: [4],
    course_codes: ["CST201"],
    years: [2024, 2023],
    paper_count: 10,
    question_count: 100,
    has_syllabus: true,
    high_weightage_units: [1],
    repeated_cluster_count: 5,
    topics: ["graph", "tree"],
    ...overrides,
  };
}

function makePaper(overrides: Partial<PaperRecord>): PaperRecord {
  return {
    paper_id: "p1",
    ftp_path: "/a.pdf",
    course_code: "CST305",
    course_name: "Computer Networks",
    program: "B. E",
    branch: "CSE",
    semester: 5,
    exam_type: "Regular",
    session: "Winter",
    year: 2024,
    max_marks: 60,
    duration: "3 Hrs",
    pdf_url: "https://github.com/example/a.pdf",
    pages: 2,
    chars_per_page: 500,
    low_confidence: false,
    full_text_excerpt: "",
    question_count: 10,
    ...overrides,
  };
}

function makeQuestion(overrides: Partial<ExtractedQuestion>): ExtractedQuestion {
  return {
    question_id: "q1",
    paper_id: "p1",
    year: 2024,
    session: "Winter",
    exam_type: "Regular",
    page_number: 2,
    label: "Q1(a)",
    text: "Explain rotations in AVL trees with an example.",
    marks: 5,
    unit_number: 2,
    unit_title: "Trees",
    topic: "AVL Trees",
    topic_score: 0.9,
    weightage_tier: "High",
    repeat_cluster_id: null,
    repeat_count: 1,
    repeat_years: [2024],
    ...overrides,
  };
}

describe("filters", () => {
  it("rehydrates missing question.course_id from parent CourseDetail", () => {
    const rawDetail: CourseDetail = {
      ...makeCourse({ course_id: "be__fy__engineering-physics" }),
      syllabus: null,
      unit_stats: [],
      repeated_clusters: [],
      papers: [],
      questions: [
        makeQuestion({ question_id: "q1", course_id: undefined }),
        makeQuestion({ question_id: "q2", course_id: "be__fy__engineering-physics" }),
      ],
    };
    const hydrated = rehydrateCourseDetail(rawDetail);
    expect(hydrated.questions[0].course_id).toBe("be__fy__engineering-physics");
    expect(hydrated.questions[1].course_id).toBe("be__fy__engineering-physics");
  });

  it("ranks courses by search relevance ahead of raw paper_count", () => {
    const cn = makeCourse({
      course_id: "be__computer-networks",
      course_name: "Computer Networks",
      paper_count: 124,
      topics: ["routing algorithm"],
    });
    const daa = makeCourse({
      course_id: "be__design-and-analysis-of-algorithms",
      course_name: "Design and Analysis of Algorithms",
      paper_count: 111,
      topics: ["dynamic programming"],
    });
    const sorted = filterAndSortCourses({
      courses: [cn, daa],
      query: "algorithm",
      program: "all",
      branch: "all",
      semester: "all",
      year: "all",
      onlyWithSyllabus: false,
      onlyHighWeightage: false,
      onlyRepeated: false,
      onlyPinned: false,
      pinnedIds: new Set(),
      pagefindHits: [
        { courseId: cn.course_id, excerpt: "", title: cn.course_name, rank: 0 },
        { courseId: daa.course_id, excerpt: "", title: daa.course_name, rank: 1 },
      ],
      sortMode: "relevance",
    });

    expect(sorted.map((c) => c.course_id)).toEqual([
      "be__design-and-analysis-of-algorithms",
      "be__computer-networks",
    ]);
  });

  it("supports pinned course filtering and word-tokenized Question Bank search", () => {
    const courses = [
      makeCourse({ course_id: "c1", course_name: "Operating Systems" }),
      makeCourse({ course_id: "c2", course_name: "Compiler Design" }),
    ];
    const pinnedOnly = filterAndSortCourses({
      courses,
      query: "",
      program: "all",
      branch: "all",
      semester: "all",
      year: "all",
      onlyWithSyllabus: false,
      onlyHighWeightage: false,
      onlyRepeated: false,
      onlyPinned: true,
      pinnedIds: new Set(["c2"]),
      pagefindHits: null,
      sortMode: "papers",
    });
    expect(pinnedOnly.map((c) => c.course_id)).toEqual(["c2"]);

    expect(tokenizeSearchQuery("  AVL   rotation ")).toEqual(["avl", "rotation"]);
    const qs = [
      makeQuestion({ question_id: "q1", text: "Explain rotations in AVL trees." }),
      makeQuestion({ question_id: "q2", text: "Define B-Tree order." }),
    ];
    const matched = filterCourseQuestions({
      questions: qs,
      unit: "all",
      topic: "all",
      year: "all",
      examType: "all",
      session: "all",
      highOnly: false,
      repeatedOnly: false,
      query: "avl rotation",
    });
    expect(matched.map((q) => q.question_id)).toEqual(["q1"]);
  });

  it("detects course identifier queries so Question Bank is not emptied by course codes/titles", () => {
    const cn = makeCourse({
      course_name: "Computer Networks",
      course_codes: ["CST305", "24CS01TH0304"],
      branches: ["CSE"],
    });
    expect(isCourseIdentifierQuery("CST305", cn)).toBe(true);
    expect(isCourseIdentifierQuery("CST 305", cn)).toBe(true);
    expect(isCourseIdentifierQuery("Computer Networks", cn)).toBe(true);
    expect(isCourseIdentifierQuery("sliding window", cn)).toBe(false);
  });

  it("derives dynamic exam_type and session options without dead Mid-Sem option", () => {
    const papers = [
      makePaper({ paper_id: "p1", exam_type: "Regular", session: "Winter" }),
      makePaper({ paper_id: "p2", exam_type: "Make-Up", session: "Summer" }),
      makePaper({ paper_id: "p3", exam_type: "Unknown", session: "Unknown" }),
    ];
    const options = getCoursePaperFilterOptions(papers);
    expect(options.examTypes).toEqual(["Make-Up", "Regular", "Unknown"]);
    expect(options.examTypes).not.toContain("Mid-Sem");
    expect(options.sessions).toEqual(["Summer", "Winter", "Unknown"]);

    const winterRegular = filterCoursePapers(papers, "2024", "Regular", "Winter");
    expect(winterRegular.map((p) => p.paper_id)).toEqual(["p1"]);
  });

  it("parses Pagefind excerpts safely without unsafe HTML tags", () => {
    const segs = parsePagefindExcerpt(
      "Explain <mark>Dijkstra</mark> &amp; <script>alert(1)</script>shortest <mark>path</mark>."
    );
    expect(segs).toEqual([
      { text: "Explain ", mark: false },
      { text: "Dijkstra", mark: true },
      { text: " & alert(1)shortest ", mark: false },
      { text: "path", mark: true },
      { text: ".", mark: false },
    ]);
  });

  it("formats Legacy · origin_branches labels, filters by Legacy, and matches origin_branches in metadata search", () => {
    const legacyIt = makeCourse({
      course_id: "be__legacy-it__compiler-design",
      course_name: "Compiler Design",
      branches: ["Legacy"],
      is_legacy: true,
      origin_branches: ["IT"],
    });
    const activeCse = makeCourse({
      course_id: "be__cse__compiler-design",
      course_name: "Compiler Design",
      branches: ["CSE"],
      is_legacy: false,
      origin_branches: ["CSE"],
    });

    expect(formatCourseBranchLabel(legacyIt)).toBe("Legacy · IT");
    expect(formatCourseBranchLabel(activeCse)).toBe("CSE");
    expect(isCourseIdentifierQuery("IT", legacyIt)).toBe(true);

    const activeEcsOlderScheme = makeCourse({
      course_id: "be__ecs__computer-networks",
      course_name: "Computer Networks",
      branches: ["ECS"],
      is_legacy: false,
      origin_branches: ["ECS"],
      has_syllabus: true,
      syllabus_is_latest: false,
    });

    const ecsFiltered = filterAndSortCourses({
      courses: [legacyIt, activeCse, activeEcsOlderScheme],
      query: "",
      program: "all",
      branch: "ECS",
      semester: "all",
      year: "all",
      onlyWithSyllabus: false,
      onlyHighWeightage: false,
      onlyRepeated: false,
      onlyPinned: false,
      pinnedIds: new Set(),
      pagefindHits: null,
      sortMode: "papers",
    });
    expect(ecsFiltered.map((c) => c.course_id)).toEqual(["be__ecs__computer-networks"]);

    const legacyFiltered = filterAndSortCourses({
      courses: [legacyIt, activeCse],
      query: "",
      program: "all",
      branch: "Legacy",
      semester: "all",
      year: "all",
      onlyWithSyllabus: false,
      onlyHighWeightage: false,
      onlyRepeated: false,
      onlyPinned: false,
      pinnedIds: new Set(),
      pagefindHits: null,
      sortMode: "papers",
    });
    expect(legacyFiltered.map((c) => c.course_id)).toEqual(["be__legacy-it__compiler-design"]);

    const itQueryMatches = filterAndSortCourses({
      courses: [legacyIt, activeCse],
      query: "IT",
      program: "all",
      branch: "all",
      semester: "all",
      year: "all",
      onlyWithSyllabus: false,
      onlyHighWeightage: false,
      onlyRepeated: false,
      onlyPinned: false,
      pinnedIds: new Set(),
      pagefindHits: null,
      sortMode: "papers",
    });
    expect(itQueryMatches.map((c) => c.course_id)).toEqual(["be__legacy-it__compiler-design"]);
  });

  it("flags OCR unavailable papers when low_confidence is true or ocr_engine is non-searchable", () => {
    expect(isOcrUnavailablePaper({ low_confidence: true, ocr_engine: "existing-text" })).toBe(true);
    expect(isOcrUnavailablePaper({ low_confidence: false, ocr_engine: "encrypted-locked" })).toBe(
      true
    );
    expect(
      isOcrUnavailablePaper({ low_confidence: false, ocr_engine: "ocrmypdf-fallback-error" })
    ).toBe(true);
    expect(isOcrUnavailablePaper({ low_confidence: false, ocr_engine: "existing-text" })).toBe(
      false
    );
    expect(isOcrUnavailablePaper({ low_confidence: false, ocr_engine: "ocrmypdf" })).toBe(false);
    expect(isOcrUnavailablePaper({ low_confidence: false, ocr_engine: "" })).toBe(false);
  });

  it("filters boilerplate question stems with unicode dashes and OCR typos", () => {
    expect(isBoilerplateQuestionText("Use of non–programmable calculator is permitted.")).toBe(
      true
    );
    expect(isBoilerplateQuestionText("(3) Draw neat sketches wherever necgasary.")).toBe(true);
    expect(isBoilerplateQuestionText("Solve any two :— 10")).toBe(true);
    expect(isBoilerplateQuestionText("All of the above")).toBe(true);
    expect(isBoilerplateQuestionText("Explain TCP congestion control in detail.")).toBe(false);
  });

  it("dynamically recomputes unit weightage, even-share lift tiers, and marks coverage for a selected year", () => {
    const course: CourseDetail = {
      ...makeCourse({
        course_id: "be__cse__networks",
        marks_coverage_pct: 66.7,
      }),
      syllabus: {
        course_slug: "networks",
        course_code: "CST305",
        course_name: "Computer Networks",
        source_file: "be/cse/syllabus.pdf",
        units: [
          { unit_number: 1, title: "Physical Layer", hours: 8, topics: [], raw_text: "" },
          { unit_number: 2, title: "Data Link Layer", hours: 8, topics: [], raw_text: "" },
          { unit_number: 3, title: "Network Layer", hours: 8, topics: [], raw_text: "" },
          { unit_number: 4, title: "Transport Layer", hours: 8, topics: [], raw_text: "" },
        ],
      },
      unit_stats: [
        {
          unit_number: 1,
          unit_title: "Physical Layer",
          total_marks: 20,
          marks_share_pct: 40,
          question_count: 4,
          papers_appeared: 2,
          papers_appeared_pct: 100,
          weightage_tier: "High",
          marks_coverage_pct: 100,
        },
      ],
      repeated_clusters: [],
      papers: [
        makePaper({ paper_id: "p24a", year: 2024 }),
        makePaper({ paper_id: "p24b", year: 2024 }),
        makePaper({ paper_id: "p23a", year: 2023 }),
      ],
      questions: [
        // 2024 Unit 3: 2 Qs, 20 marks (50% share, lift = 0.5*4 = 2.0 >= 1.25 and >=2 Qs => High)
        makeQuestion({
          question_id: "q1",
          paper_id: "p24a",
          year: 2024,
          unit_number: 3,
          unit_title: "Network Layer",
          marks: 10,
        }),
        makeQuestion({
          question_id: "q2",
          paper_id: "p24b",
          year: 2024,
          unit_number: 3,
          unit_title: "Network Layer",
          marks: 10,
        }),
        // 2024 Unit 2: 1 Q, 15 marks (37.5% share, lift = 1.5 >= 1.25 but only 1 Q in multi-unit => Medium)
        makeQuestion({
          question_id: "q3",
          paper_id: "p24a",
          year: 2024,
          unit_number: 2,
          unit_title: "Data Link Layer",
          marks: 15,
        }),
        // 2024 Unit 1: 1 Q, null marks (defaults to 5 => 12.5% share, lift = 0.5 < 0.90 => Standard)
        makeQuestion({
          question_id: "q4",
          paper_id: "p24a",
          year: 2024,
          unit_number: 1,
          unit_title: "Physical Layer",
          marks: null,
        }),
        // Unmapped question in 2024 should NOT dilute mapped marks denominator
        makeQuestion({
          question_id: "q5",
          paper_id: "p24b",
          year: 2024,
          unit_number: null,
          unit_title: null,
          marks: 20,
        }),
        // Boilerplate question in 2024 should be ignored completely
        makeQuestion({
          question_id: "q_bp",
          paper_id: "p24b",
          year: 2024,
          unit_number: 4,
          unit_title: "Transport Layer",
          marks: 10,
          text: "Solve any two :— 10",
        }),
        // 2023 question excluded when filtering to 2024
        makeQuestion({
          question_id: "q23",
          paper_id: "p23a",
          year: 2023,
          unit_number: 4,
          unit_title: "Transport Layer",
          marks: 10,
        }),
      ],
    };

    const allRes = computeUnitWeightageForCourse(course, "all");
    expect(allRes.isFiltered).toBe(false);
    expect(allRes.units).toBe(course.unit_stats);
    expect(allRes.marksCoveragePct).toBe(66.7);

    const res2024 = computeUnitWeightageForCourse(course, "2024");
    expect(res2024.isFiltered).toBe(true);
    expect(res2024.paperCount).toBe(2);
    expect(res2024.questionCount).toBe(5);
    // 3 of 4 mapped 2024 questions have explicit marks => 75.0%
    expect(res2024.marksCoveragePct).toBe(75);

    const u1 = res2024.units.find((u) => u.unit_number === 1)!;
    const u2 = res2024.units.find((u) => u.unit_number === 2)!;
    const u3 = res2024.units.find((u) => u.unit_number === 3)!;
    const u4 = res2024.units.find((u) => u.unit_number === 4)!;

    expect(u3.marks_share_pct).toBe(50);
    expect(u3.weightage_tier).toBe("High");
    expect(u3.papers_appeared_pct).toBe(100);
    expect(u3.marks_coverage_pct).toBe(100);

    expect(u2.marks_share_pct).toBe(37.5);
    expect(u2.weightage_tier).toBe("Medium");
    expect(u2.papers_appeared_pct).toBe(50);

    expect(u1.marks_share_pct).toBe(12.5);
    expect(u1.weightage_tier).toBe("Standard");
    expect(u1.marks_coverage_pct).toBe(0);

    expect(u4.question_count).toBe(0);
    expect(u4.marks_share_pct).toBe(0);
  });

  it("filters residual OCR boilerplate instructions and bare stems", () => {
    expect(isBoilerplateQuestionText("Write a short note on (any two) :—")).toBe(true);
    expect(isBoilerplateQuestionText("Answer the following questions in short :––")).toBe(true);
    expect(isBoilerplateQuestionText("Due credits shall be given to neatness and labeling.")).toBe(
      true
    );
    expect(
      isBoilerplateQuestionText("Give suitable illustrations and examples wherever necessary.")
    ).toBe(true);
    expect(isBoilerplateQuestionText("Use of design data book / booklet is permitted.")).toBe(true);
    expect(isBoilerplateQuestionText("Solve any two : -z -z")).toBe(true);
    expect(isBoilerplateQuestionText("Explain with a diagram if required.")).toBe(true);
    expect(isBoilerplateQuestionText("Use of programmable calculator is not permitted.")).toBe(
      true
    );
    expect(isBoilerplateQuestionText("All question compulsory")).toBe(true);
    expect(isBoilerplateQuestionText("All of the mentioned")).toBe(true);
    expect(isBoilerplateQuestionText("Explain virtual memory paging and TLB lookups.")).toBe(false);
  });
});
