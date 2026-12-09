import { describe, expect, it } from "vitest";
import {
  filterAndSortCourses,
  filterCoursePapers,
  filterCourseQuestions,
  getCoursePaperFilterOptions,
  isCourseIdentifierQuery,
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
      'Explain <mark>Dijkstra</mark> &amp; <script>alert(1)</script>shortest <mark>path</mark>.'
    );
    expect(segs).toEqual([
      { text: "Explain ", mark: false },
      { text: "Dijkstra", mark: true },
      { text: " & alert(1)shortest ", mark: false },
      { text: "path", mark: true },
      { text: ".", mark: false },
    ]);
  });
});
