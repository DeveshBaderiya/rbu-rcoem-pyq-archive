// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { CourseDetailView } from "../CourseDetailView";
import { PdfViewerDialog } from "../PdfViewerDialog";
import { SearchTipPopup } from "../SearchTipPopup";
import type {
  CatalogCourseSummary,
  CatalogIndex,
  CourseDetail,
  PaperRecord,
} from "../../lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSamplePaper(overrides: Partial<PaperRecord> = {}): PaperRecord {
  return {
    paper_id: "paper-2024",
    ftp_path: "/be/cse/os-2024.pdf",
    course_code: "CST204",
    course_name: "Operating Systems",
    program: "B. E",
    branch: "CSE",
    semester: 4,
    exam_type: "Regular",
    session: "Winter",
    year: 2024,
    max_marks: 60,
    duration: "3 Hrs",
    pdf_url: "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/v1/os.pdf",
    pages: 3,
    chars_per_page: 450,
    low_confidence: false,
    ocr_engine: "existing-text",
    full_text_excerpt: "Q1. Explain deadlock prevention.",
    question_count: 5,
    ...overrides,
  };
}

function makeSampleDetail(overrides: Partial<CourseDetail> = {}): CourseDetail {
  return {
    course_id: "be__legacy-it__compiler-design",
    subject_slug: "compiler-design",
    course_name: "Compiler Design",
    program: "B. E",
    branches: ["Legacy"],
    is_legacy: true,
    origin_branches: ["IT"],
    semesters: [5],
    course_codes: ["ITT5001"],
    years: [2024, 2023],
    paper_count: 2,
    question_count: 3,
    has_syllabus: true,
    syllabus_is_latest: false,
    high_weightage_units: [1],
    repeated_cluster_count: 0,
    topics: ["Lexical Analysis", "Parsing"],
    marks_coverage_pct: 80,
    syllabus: {
      course_slug: "compiler-design",
      course_code: "ITT5001",
      course_name: "Compiler Design",
      source_file: "be/legacy-it/syllabus.pdf",
      units: [
        { unit_number: 1, title: "Lexical Analysis", hours: 8, topics: ["DFA"], raw_text: "" },
        { unit_number: 2, title: "Syntax Analysis", hours: 8, topics: ["LR Parser"], raw_text: "" },
      ],
    },
    unit_stats: [
      {
        unit_number: 1,
        unit_title: "Lexical Analysis",
        total_marks: 20,
        marks_share_pct: 60,
        question_count: 2,
        papers_appeared: 2,
        papers_appeared_pct: 100,
        weightage_tier: "High",
        marks_coverage_pct: 100,
      },
      {
        unit_number: 2,
        unit_title: "Syntax Analysis",
        total_marks: 15,
        marks_share_pct: 40,
        question_count: 1,
        papers_appeared: 1,
        papers_appeared_pct: 50,
        weightage_tier: "Standard",
        marks_coverage_pct: 50,
      },
    ],
    repeated_clusters: [],
    papers: [
      makeSamplePaper({
        paper_id: "p24",
        year: 2024,
        course_code: "ITT5001",
        course_name: "Compiler Design",
        branch: "Legacy",
        low_confidence: true,
        ocr_engine: "encrypted-locked",
      }),
      makeSamplePaper({
        paper_id: "p23",
        year: 2023,
        course_code: "ITT5001",
        course_name: "Compiler Design",
        branch: "Legacy",
      }),
    ],
    questions: [
      {
        question_id: "q24-1",
        paper_id: "p24",
        year: 2024,
        session: "Winter",
        exam_type: "Regular",
        page_number: 1,
        label: "Q1(a)",
        text: "Construct SLR parsing table for grammar.",
        marks: null,
        unit_number: 2,
        unit_title: "Syntax Analysis",
        topic: "LR Parser",
        topic_score: 0.9,
        weightage_tier: "High",
        repeat_cluster_id: null,
        repeat_count: 1,
        repeat_years: [2024],
      },
      {
        question_id: "q24-2",
        paper_id: "p24",
        year: 2024,
        session: "Winter",
        exam_type: "Regular",
        page_number: 1,
        label: "Q1(b)",
        text: "Explain shift-reduce parsing conflicts.",
        marks: null,
        unit_number: 2,
        unit_title: "Syntax Analysis",
        topic: "LR Parser",
        topic_score: 0.85,
        weightage_tier: "High",
        repeat_cluster_id: null,
        repeat_count: 1,
        repeat_years: [2024],
      },
      {
        question_id: "q23-1",
        paper_id: "p23",
        year: 2023,
        session: "Winter",
        exam_type: "Regular",
        page_number: 1,
        label: "Q2",
        text: "Minimize DFA for regular expression.",
        marks: 10,
        unit_number: 1,
        unit_title: "Lexical Analysis",
        topic: "DFA",
        topic_score: 0.92,
        weightage_tier: "High",
        repeat_cluster_id: null,
        repeat_count: 1,
        repeat_years: [2023],
      },
    ],
    ...overrides,
  };
}

describe("UI features", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("renders Legacy · IT, Legacy Syllabus, live year-bar weightage, Ask AI feedback, and OCR unavailable badge", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const course = makeSampleDetail();
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <CourseDetailView
          course={course}
          activeTab="prep"
          onTabChange={vi.fn()}
          selectedUnit="all"
          onUnitChange={vi.fn()}
          globalQuery=""
          globalYear="all"
          onlyHighWeightage={false}
          onlyRepeated={false}
          isPinned={false}
          onTogglePin={vi.fn()}
          revisedQuestionIds={new Set()}
          onToggleRevised={vi.fn()}
          onShareLink={() => true}
          onOpenPdf={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain("Legacy · IT");
    expect(container.textContent).toContain("Legacy Syllabus");

    // Active branch (ECS) with earlier-scheme syllabus must never be badged "Legacy Syllabus"
    const activeEcsCourse = makeSampleDetail({
      course_id: "be__ecs__computer-networks",
      course_name: "Computer Networks",
      branches: ["ECS"],
      is_legacy: false,
      origin_branches: ["ECS"],
      has_syllabus: true,
      syllabus_is_latest: false,
      syllabus: {
        course_slug: "computer-networks",
        course_code: "ECST307",
        course_name: "Computer Networks",
        source_file: "be/ecs/ECS_2022_23.pdf",
        units: [{ unit_number: 1, title: "Intro", hours: 6, topics: ["OSI"], raw_text: "" }],
      },
    });
    await act(async () => {
      root!.render(
        <CourseDetailView
          course={activeEcsCourse}
          activeTab="prep"
          onTabChange={vi.fn()}
          selectedUnit="all"
          onUnitChange={vi.fn()}
          globalQuery=""
          globalYear="all"
          onlyHighWeightage={false}
          onlyRepeated={false}
          isPinned={false}
          onTogglePin={vi.fn()}
          revisedQuestionIds={new Set()}
          onToggleRevised={vi.fn()}
          onShareLink={() => true}
          onOpenPdf={vi.fn()}
        />
      );
    });
    expect(container.textContent).toContain("✓ ECST307 Mapped");
    expect(container.textContent).not.toContain("Legacy Syllabus");

    await act(async () => {
      root!.render(
        <CourseDetailView
          course={course}
          activeTab="prep"
          onTabChange={vi.fn()}
          selectedUnit="all"
          onUnitChange={vi.fn()}
          globalQuery=""
          globalYear="all"
          onlyHighWeightage={false}
          onlyRepeated={false}
          isPinned={false}
          onTogglePin={vi.fn()}
          revisedQuestionIds={new Set()}
          onToggleRevised={vi.fn()}
          onShareLink={() => true}
          onOpenPdf={vi.fn()}
        />
      );
    });
    expect(container.textContent).toContain("Based on 80% extracted marks");
    expect(container.textContent).toContain("Unit 1 (60.0% of marks)");

    // Click Ask AI button next to Pin
    const askAiBtn = container.querySelector(".ai-prompt-btn") as HTMLButtonElement | null;
    expect(askAiBtn).not.toBeNull();
    await act(async () => {
      askAiBtn!.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain("Compiler Design");
    expect(askAiBtn!.textContent).toContain("Prompt Copied!");

    // Click 2024 year bar in .spark-bars
    const bar2024 = Array.from(container.querySelectorAll(".spark-col")).find((el) =>
      el.getAttribute("title")?.startsWith("2024:")
    ) as HTMLButtonElement | undefined;
    expect(bar2024).toBeDefined();
    await act(async () => {
      bar2024!.click();
    });

    expect(container.textContent).toContain("2024 Weightage Blueprint (1 paper)");
    expect(container.textContent).toContain("Question-count proxy");
    expect(container.textContent).toContain("Unit 2 (100.0% of marks)");

    // Render papers tab to check OCR unavailable pill
    await act(async () => {
      root!.render(
        <CourseDetailView
          course={course}
          activeTab="papers"
          onTabChange={vi.fn()}
          selectedUnit="all"
          onUnitChange={vi.fn()}
          globalQuery=""
          globalYear="all"
          onlyHighWeightage={false}
          onlyRepeated={false}
          isPinned={false}
          onTogglePin={vi.fn()}
          revisedQuestionIds={new Set()}
          onToggleRevised={vi.fn()}
          onShareLink={() => true}
          onOpenPdf={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain("OCR unavailable / non-searchable scan");
  });

  it("renders OCR unavailable warning pill inside PdfViewerDialog", async () => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();

    const paper = makeSamplePaper({ low_confidence: false, ocr_engine: "unreadable-pdf" });
    root = createRoot(container);

    await act(async () => {
      root!.render(<PdfViewerDialog paper={paper} papers={[paper]} onClose={vi.fn()} />);
    });

    expect(container.textContent).toContain("OCR unavailable / non-searchable scan");
  });

  it("windows >80 courses in App sidebar, expands on button click, and auto-expands for deep-linked selection", async () => {
    const courses: CatalogCourseSummary[] = Array.from({ length: 170 }, (_, idx) => ({
      course_id: `be__cse__course-${idx + 1}`,
      subject_slug: `course-${idx + 1}`,
      course_name: `Course ${idx + 1}`,
      program: "B. E",
      branches: idx === 0 ? ["Legacy"] : ["CSE"],
      is_legacy: idx === 0,
      origin_branches: idx === 0 ? ["EN"] : ["CSE"],
      semesters: [4],
      course_codes: [`CS${100 + idx}`],
      years: [2024],
      paper_count: 200 - idx,
      question_count: 10,
      has_syllabus: true,
      syllabus_is_latest: true,
      high_weightage_units: [1],
      repeated_cluster_count: 1,
      topics: ["Algorithms"],
    }));

    const catalog: CatalogIndex = {
      generated_at: "2026-01-01T00:00:00Z",
      total_papers: 500,
      total_courses: courses.length,
      total_questions: 1700,
      facets: {
        programs: ["B. E"],
        branches: ["CSE", "Legacy"],
        semesters: [4],
        years: [2024],
        sessions: ["Winter"],
        exam_types: ["Regular"],
      },
      courses,
    };

    const detail = makeSampleDetail({
      course_id: courses[0].course_id,
      course_name: courses[0].course_name,
      branches: ["Legacy"],
      is_legacy: true,
      origin_branches: ["EN"],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("data/catalog.json")) {
        return new Response(JSON.stringify(catalog), { status: 200 });
      }
      if (url.includes("data/courses/")) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    root = createRoot(container);
    await act(async () => {
      root!.render(<App />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const initialOptions = container.querySelectorAll('button[role="option"]');
    expect(initialOptions).toHaveLength(80);
    expect(initialOptions[0].textContent).toContain("Legacy · EN");

    const showMoreBtn = container.querySelector(".course-more-btn") as HTMLButtonElement | null;
    expect(showMoreBtn).not.toBeNull();
    expect(showMoreBtn!.textContent).toContain("Show 80 more (90 remaining)");

    await act(async () => {
      showMoreBtn!.click();
    });

    expect(container.querySelectorAll('button[role="option"]')).toHaveLength(160);
    expect(container.querySelector(".course-more-btn")!.textContent).toContain(
      "Show 10 more (10 remaining)"
    );

    // Selecting a filter (e.g. searching) resets window back to 80
    const searchInput = container.querySelector("#global-search") as HTMLInputElement;
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set;
      nativeSetter?.call(searchInput, "Course");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelectorAll('button[role="option"]')).toHaveLength(80);
  });

  it("auto-expands the windowed sidebar list when deep-linked course index exceeds 80", async () => {
    const courses: CatalogCourseSummary[] = Array.from({ length: 130 }, (_, idx) => ({
      course_id: `be__cse__course-${idx + 1}`,
      subject_slug: `course-${idx + 1}`,
      course_name: `Course ${idx + 1}`,
      program: "B. E",
      branches: ["CSE"],
      is_legacy: false,
      origin_branches: ["CSE"],
      semesters: [4],
      course_codes: [`CS${100 + idx}`],
      years: [2024],
      paper_count: 200 - idx,
      question_count: 10,
      has_syllabus: true,
      syllabus_is_latest: true,
      high_weightage_units: [1],
      repeated_cluster_count: 1,
      topics: ["Algorithms"],
    }));

    const catalog: CatalogIndex = {
      generated_at: "2026-01-01T00:00:00Z",
      total_papers: 300,
      total_courses: courses.length,
      total_questions: 1300,
      facets: {
        programs: ["B. E"],
        branches: ["CSE"],
        semesters: [4],
        years: [2024],
        sessions: ["Winter"],
        exam_types: ["Regular"],
      },
      courses,
    };

    const deepCourse = courses[105];
    const detail = makeSampleDetail({
      course_id: deepCourse.course_id,
      course_name: deepCourse.course_name,
      branches: ["CSE"],
      is_legacy: false,
      origin_branches: ["CSE"],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("data/catalog.json")) {
        return new Response(JSON.stringify(catalog), { status: 200 });
      }
      if (url.includes("data/courses/")) {
        return new Response(JSON.stringify(detail), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    window.history.replaceState(null, "", `?c=${deepCourse.course_id}`);

    root = createRoot(container);
    await act(async () => {
      root!.render(<App />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Index 105 -> window auto-expands to 160 -> all 130 courses visible
    expect(container.querySelectorAll('button[role="option"]')).toHaveLength(130);
    expect(
      container.querySelector(`#course-opt-${deepCourse.course_id}`)?.getAttribute("aria-selected")
    ).toBe("true");
  });

  it("shows SearchTipPopup preferring course name search, invokes focus callback, and persists dismissal", async () => {
    const onFocusSearch = vi.fn();
    root = createRoot(container);
    await act(async () => {
      root!.render(<SearchTipPopup onFocusSearch={onFocusSearch} />);
    });

    const popup = container.querySelector('[aria-labelledby="search-tip-title"]');
    expect(popup).not.toBeNull();
    expect(popup?.textContent).toContain("course name");
    const issueLink = popup?.querySelector("a.search-tip-link") as HTMLAnchorElement | null;
    expect(issueLink?.href).toContain("/issues/10");

    const focusBtn = Array.from(popup?.querySelectorAll("button") ?? []).find((btn) =>
      btn.textContent?.includes("Search course name")
    );
    expect(focusBtn).toBeDefined();

    await act(async () => {
      focusBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onFocusSearch).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-labelledby="search-tip-title"]')).toBeNull();

    // Remounting while snoozed keeps popup hidden
    await act(async () => {
      root!.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root!.render(<SearchTipPopup onFocusSearch={onFocusSearch} />);
    });
    expect(container.querySelector('[aria-labelledby="search-tip-title"]')).toBeNull();
  });
});
