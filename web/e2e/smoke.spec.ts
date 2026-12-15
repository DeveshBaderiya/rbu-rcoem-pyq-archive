import { expect, test } from "@playwright/test";

const SAMPLE_COURSES = [
  {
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
    paper_count: 15,
    question_count: 12,
    has_syllabus: true,
    syllabus_is_latest: false,
    high_weightage_units: [2],
    repeated_cluster_count: 1,
    topics: ["Lexical Analysis", "LR Parsing"],
    marks_coverage_pct: 75,
  },
  ...Array.from({ length: 89 }, (_, i) => ({
    course_id: `be__cse__subject-${i + 1}`,
    subject_slug: `subject-${i + 1}`,
    course_name: `CSE Subject ${i + 1}`,
    program: "B. E",
    branches: ["CSE"],
    is_legacy: false,
    origin_branches: ["CSE"],
    semesters: [4],
    course_codes: [`CST${200 + i}`],
    years: [2024],
    paper_count: 10,
    question_count: 5,
    has_syllabus: true,
    syllabus_is_latest: true,
    high_weightage_units: [1],
    repeated_cluster_count: 0,
    topics: ["Topic A"],
    marks_coverage_pct: 100,
  })),
];

const SAMPLE_CATALOG = {
  generated_at: "2026-01-01T00:00:00Z",
  total_papers: 905,
  total_courses: SAMPLE_COURSES.length,
  total_questions: 457,
  facets: {
    programs: ["B. E"],
    branches: ["CSE", "Legacy"],
    semesters: [4, 5],
    years: [2024, 2023],
    sessions: ["Winter"],
    exam_types: ["Regular"],
  },
  courses: SAMPLE_COURSES,
};

const COMPILER_DETAIL = {
  ...SAMPLE_COURSES[0],
  syllabus: {
    course_slug: "compiler-design",
    course_code: "ITT5001",
    course_name: "Compiler Design",
    source_file: "be/legacy-it/syllabus.pdf",
    units: [
      { unit_number: 1, title: "Lexical Analysis", hours: 8, topics: ["DFA"], raw_text: "" },
      { unit_number: 2, title: "Syntax Analysis", hours: 8, topics: ["LR Parsing"], raw_text: "" },
    ],
  },
  unit_stats: [
    {
      unit_number: 1,
      unit_title: "Lexical Analysis",
      total_marks: 20,
      marks_share_pct: 66.7,
      question_count: 2,
      papers_appeared: 2,
      papers_appeared_pct: 100,
      weightage_tier: "High",
      marks_coverage_pct: 100,
    },
    {
      unit_number: 2,
      unit_title: "Syntax Analysis",
      total_marks: 10,
      marks_share_pct: 33.3,
      question_count: 1,
      papers_appeared: 1,
      papers_appeared_pct: 50,
      weightage_tier: "Standard",
      marks_coverage_pct: 100,
    },
  ],
  repeated_clusters: [],
  papers: [
    {
      paper_id: "p24",
      ftp_path: "/be/legacy-it/compiler-2024.pdf",
      course_code: "ITT5001",
      course_name: "Compiler Design",
      program: "B. E",
      branch: "Legacy",
      semester: 5,
      exam_type: "Regular",
      session: "Winter",
      year: 2024,
      max_marks: 60,
      duration: "3 Hrs",
      pdf_url:
        "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/v1/p24.pdf",
      pages: 3,
      chars_per_page: 25,
      low_confidence: true,
      ocr_engine: "encrypted-locked",
      full_text_excerpt: "",
      question_count: 2,
    },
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
      text: "Construct SLR parsing table for expression grammar.",
      marks: 10,
      unit_number: 2,
      unit_title: "Syntax Analysis",
      topic: "LR Parsing",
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
      text: "Compare LL(1) and LALR(1) parsers.",
      marks: 10,
      unit_number: 2,
      unit_title: "Syntax Analysis",
      topic: "LR Parsing",
      topic_score: 0.88,
      weightage_tier: "High",
      repeat_cluster_id: null,
      repeat_count: 1,
      repeat_years: [2024],
    },
  ],
};

test("smoke: sidebar windowing, Legacy origin branch display, live year weightage, Ask AI, and OCR warning", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));

  await page.route("**/data/catalog.json", async (route) => {
    await route.fulfill({ json: SAMPLE_CATALOG });
  });
  await page.route("**/data/courses/*.json", async (route) => {
    await route.fulfill({ json: COMPILER_DETAIL });
  });
  await page.route("https://github.com/**/*.pdf*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/pdf",
      body: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
  });

  await page.goto("./");

  const searchTip = page.getByRole("region", { name: /Tip: Search by course name/i });
  await expect(searchTip).toBeVisible();
  await expect(searchTip.getByRole("link", { name: /Known issues/i })).toHaveAttribute(
    "href",
    "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/issues/10"
  );
  await searchTip.getByRole("button", { name: /Got it/i }).click();
  await expect(searchTip).toBeHidden();

  await expect(page.getByRole("heading", { name: "Compiler Design" })).toBeVisible();
  await expect(page.locator(".course-list")).toContainText("Legacy · IT");
  await expect(page.locator('button[role="option"]')).toHaveCount(80);
  await expect(page.locator(".course-more-btn")).toContainText("Show 10 more (10 remaining)");

  await page.getByRole("button", { name: /Ask AI/i }).click();
  await expect(page.getByRole("button", { name: /Prompt Copied!/i })).toBeVisible();

  await page.locator('.spark-col[title^="2024:"]').click();
  await expect(page.getByRole("heading", { name: /2024 Weightage Blueprint/i })).toBeVisible();

  await page.getByRole("tab", { name: /Question Papers/i }).click();
  await expect(page.getByText("OCR unavailable / non-searchable scan").first()).toBeVisible();

  await page.getByRole("button", { name: /View PDF in Browser/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Download/i })).toHaveAttribute(
    "href",
    "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/v1/p24.pdf"
  );
  await dialog.getByRole("button", { name: /Close/i }).click();
  await expect(dialog).toBeHidden();

  expect(pageErrors).toEqual([]);
});
