// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCourseAiPrompt, copyTextToClipboard } from "../aiPrompt";
import type { CourseDetail } from "../types";

function makeCourseDetail(overrides: Partial<CourseDetail> = {}): CourseDetail {
  return {
    course_id: "be__cse__operating-systems",
    subject_slug: "operating-systems",
    course_name: "Operating Systems",
    program: "B. E",
    branches: ["CSE"],
    origin_branches: ["CSE"],
    is_legacy: false,
    semesters: [4],
    course_codes: ["CST204", "24CS01TH0401"],
    years: [2024, 2023, 2022],
    paper_count: 6,
    question_count: 42,
    has_syllabus: true,
    syllabus_is_latest: true,
    high_weightage_units: [2],
    repeated_cluster_count: 4,
    topics: ["Process Scheduling", "Deadlock"],
    marks_coverage_pct: 92.5,
    syllabus: {
      course_slug: "operating-systems",
      course_code: "CST204",
      course_name: "Operating Systems",
      source_file: "be/cse/syllabus-2024.pdf",
      units: [],
    },
    unit_stats: [],
    repeated_clusters: [],
    papers: [],
    questions: [],
    ...overrides,
  };
}

describe("aiPrompt", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds a structured prompt containing repo clone/star instructions, course details, data paths, and tasks", () => {
    const course = makeCourseDetail({
      course_id: "be__legacy-it__compiler-design",
      course_name: "Compiler Design",
      branches: ["Legacy"],
      origin_branches: ["IT"],
      is_legacy: true,
      course_codes: ["ITT5001"],
      semesters: [5, 6],
      years: [2023, 2021],
    });

    const prompt = buildCourseAiPrompt(course, "https://deveshbaderiya.github.io/projects/1249/");

    expect(prompt).toContain("https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive");
    expect(prompt).toContain("star, fork, and watch");
    expect(prompt).toContain(
      "git clone https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive.git"
    );
    expect(prompt).toContain("Compiler Design");
    expect(prompt).toContain("ITT5001");
    expect(prompt).toContain("B. E");
    expect(prompt).toContain("Legacy · IT");
    expect(prompt).toContain("Sem 5, Sem 6");
    expect(prompt).toContain("2021, 2023");
    expect(prompt).toContain("be__legacy-it__compiler-design");
    expect(prompt).toContain(
      "https://deveshbaderiya.github.io/projects/1249/?c=be__legacy-it__compiler-design"
    );
    expect(prompt).toContain("web/public/data/courses/be__legacy-it__compiler-design.json");
    expect(prompt).toContain("syllabi/parsed/");
    expect(prompt).toContain("state/texts/");
    expect(prompt).toContain("unit-by-unit");
    expect(prompt).toContain("repeated");
    expect(prompt).toContain("page numbers");
  });

  it("copies text via navigator.clipboard and falls back to textarea execCommand when clipboard rejects", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    expect(await copyTextToClipboard("hello prompt")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello prompt");

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    const execSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", {
      value: execSpy,
      configurable: true,
    });

    expect(await copyTextToClipboard("fallback prompt")).toBe(true);
    expect(execSpy).toHaveBeenCalledWith("copy");
  });
});
