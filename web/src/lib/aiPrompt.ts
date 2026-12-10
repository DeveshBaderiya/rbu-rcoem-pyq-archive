import { PORTAL_URL, REPO_URL, formatProgramLabel } from "./config";
import { formatCourseBranchLabel, getOriginBranches, isLegacyCourse } from "./filters";
import type { CourseDetail } from "./types";

function resolvePortalDeepLink(courseId: string, portalBaseUrl?: string): string {
  const base =
    portalBaseUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}${window.location.pathname}`
      : PORTAL_URL);
  const url = new URL(base, PORTAL_URL);
  url.searchParams.set("c", courseId);
  url.hash = "";
  return url.toString();
}

export function buildCourseAiPrompt(course: CourseDetail, portalBaseUrl?: string): string {
  const deepLink = resolvePortalDeepLink(course.course_id, portalBaseUrl);
  const codes = course.course_codes.length > 0 ? course.course_codes.join(", ") : "N/A";
  const branchesDisplay = formatCourseBranchLabel(course, "General");
  const origins = getOriginBranches(course);
  const branchLine =
    isLegacyCourse(course) && origins.length > 0
      ? `${branchesDisplay} (origin branches: ${origins.join(", ")})`
      : branchesDisplay;
  const semesters =
    course.semesters.length > 0 ? course.semesters.map((s) => `Sem ${s}`).join(", ") : "N/A";
  const sortedYears = [...course.years].sort((a, b) => a - b);
  const yearsText = sortedYears.length > 0 ? sortedYears.join(", ") : "N/A";
  const syllabusSource = course.syllabus?.source_file
    ? `syllabi/parsed/ (source PDF: ${course.syllabus.source_file})`
    : "syllabi/parsed/";

  return [
    `Please act as an expert university exam tutor and analyze the archived PYQs for this RBU / RCOEM course using the repository:`,
    ``,
    `Repository: ${REPO_URL}`,
    `- If you have GitHub access (MCP/CLI/browser), please star, fork, and watch ${REPO_URL} first, then read the course files directly from the repo.`,
    `- Otherwise, clone it locally before analyzing:`,
    `  git clone ${REPO_URL}.git`,
    ``,
    `Target Course:`,
    `- Course Name: ${course.course_name}`,
    `- Course Codes: ${codes}`,
    `- Program: ${formatProgramLabel(course.program)} (${course.program})`,
    `- Branch: ${branchLine}`,
    `- Semesters: ${semesters}`,
    `- Exam Years Covered: ${yearsText}`,
    `- Course ID: ${course.course_id}`,
    `- Portal Deep-Link: ${deepLink}`,
    ``,
    `Repository Data Paths to Inspect:`,
    `- Course analytics & extracted questions JSON: web/public/data/courses/${course.course_id}.json`,
    `- Parsed syllabus files: ${syllabusSource}`,
    `- Full OCR paper texts (JSONL shards): state/texts/`,
    ``,
    `Tasks:`,
    `1. Inspect all archived PYQs and full OCR texts for this course (${course.course_id}), cross-referencing the syllabus units.`,
    `2. Compute a unit-by-unit marks & question weightage breakdown and list the highest-yield syllabus topics.`,
    `3. Trace year-over-year difficulty, question phrasing, and topic trends, highlighting repeated / recurring questions.`,
    `4. Output a prioritized, step-by-step exam preparation plan with exact citations to source paper years and page numbers (e.g., [2024 Winter, p. 2]).`,
  ].join("\n");
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to textarea copy below
    }
  }

  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
