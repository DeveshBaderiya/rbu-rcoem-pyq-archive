import type { PagefindHit } from "./pagefind";
import type {
  CatalogCourseSummary,
  CourseDetail,
  ExtractedQuestion,
  PaperRecord,
} from "./types";
import type { SortMode } from "./urlState";

export function rehydrateCourseDetail(course: CourseDetail): CourseDetail {
  const questions: ExtractedQuestion[] = course.questions.map((q) =>
    q.course_id ? q : { ...q, course_id: course.course_id }
  );
  return { ...course, questions };
}

export function tokenizeSearchQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

export function matchesAllTokens(haystack: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.every((tok) => lower.includes(tok));
}

export function isCourseIdentifierQuery(
  query: string,
  course: Pick<CatalogCourseSummary, "course_name" | "course_codes" | "branches">
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length < 2) return false;
  const compact = trimmed.replace(/[\s-]+/g, "");

  for (const code of course.course_codes) {
    const codeNorm = code.trim().toLowerCase().replace(/[\s-]+/g, "");
    if (!codeNorm) continue;
    if (codeNorm === compact || codeNorm.includes(compact) || compact.includes(codeNorm)) {
      return true;
    }
  }

  const nameLower = course.course_name.toLowerCase();
  if (nameLower === trimmed || (trimmed.length >= 4 && nameLower.includes(trimmed))) {
    return true;
  }

  return course.branches.some((b) => b.toLowerCase() === trimmed);
}

export interface ExcerptSegment {
  text: string;
  mark: boolean;
}

const ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " ",
};

function decodeBasicEntities(input: string): string {
  return input.replace(
    /&(?:amp|lt|gt|quot|#39|#x27|nbsp);/g,
    (m) => ENTITY_MAP[m] ?? m
  );
}

export function parsePagefindExcerpt(excerpt: string): ExcerptSegment[] {
  if (!excerpt) return [];
  const cleaned = excerpt.replace(/<(?!\/?mark\b)[^>]+>/gi, "");
  const parts = cleaned.split(/(<\/?mark\b[^>]*>)/gi);
  const segments: ExcerptSegment[] = [];
  let insideMark = false;

  for (const part of parts) {
    if (!part) continue;
    if (/^<mark\b/i.test(part)) {
      insideMark = true;
      continue;
    }
    if (/^<\/mark>/i.test(part)) {
      insideMark = false;
      continue;
    }
    const text = decodeBasicEntities(part);
    if (text) {
      segments.push({ text, mark: insideMark });
    }
  }
  return segments;
}

export interface CourseFilterInput {
  courses: CatalogCourseSummary[];
  query: string;
  program: string;
  branch: string;
  semester: string;
  year: string;
  onlyWithSyllabus: boolean;
  onlyHighWeightage: boolean;
  onlyRepeated: boolean;
  onlyPinned: boolean;
  pinnedIds: ReadonlySet<string>;
  pagefindHits: PagefindHit[] | null;
  sortMode: SortMode;
}

function getCourseRelevanceTier(
  course: CatalogCourseSummary,
  qLower: string,
  tokens: string[],
  rankMap: Map<string, number>
): number {
  const nameLower = course.course_name.toLowerCase();
  const codesLower = course.course_codes.map((c) => c.toLowerCase());
  const compactQ = qLower.replace(/[\s-]+/g, "");

  if (
    codesLower.some((code) => code === qLower || code.replace(/[\s-]+/g, "") === compactQ) ||
    nameLower === qLower
  ) {
    return 0;
  }
  if (
    nameLower.startsWith(qLower) ||
    codesLower.some((code) => code.includes(qLower))
  ) {
    return 1;
  }
  if (matchesAllTokens(nameLower, tokens)) {
    return 2;
  }
  if (rankMap.has(course.course_id)) {
    return 3;
  }
  return 4;
}

export function filterAndSortCourses(input: CourseFilterInput): CatalogCourseSummary[] {
  const {
    courses,
    query,
    program,
    branch,
    semester,
    year,
    onlyWithSyllabus,
    onlyHighWeightage,
    onlyRepeated,
    onlyPinned,
    pinnedIds,
    pagefindHits,
    sortMode,
  } = input;

  const qLower = query.trim().toLowerCase();
  const tokens = tokenizeSearchQuery(query);
  const rankMap = new Map<string, number>();
  if (pagefindHits) {
    pagefindHits.forEach((hit, idx) => {
      if (!rankMap.has(hit.courseId)) rankMap.set(hit.courseId, idx);
    });
  }

  const list = courses.filter((c) => {
    if (program !== "all" && c.program !== program) return false;
    if (branch !== "all" && !c.branches.includes(branch)) return false;
    if (semester !== "all" && !c.semesters.includes(Number(semester))) return false;
    if (year !== "all" && !c.years.includes(Number(year))) return false;
    if (onlyWithSyllabus && !c.has_syllabus) return false;
    if (onlyHighWeightage && c.high_weightage_units.length === 0) return false;
    if (onlyRepeated && c.repeated_cluster_count === 0) return false;
    if (onlyPinned && !pinnedIds.has(c.course_id)) return false;

    if (qLower.length >= 2) {
      if (rankMap.has(c.course_id)) return true;
      const metaHay = `${c.course_name} ${c.course_codes.join(" ")} ${c.topics.join(" ")} ${c.branches.join(" ")}`;
      return matchesAllTokens(metaHay, tokens);
    }
    return true;
  });

  list.sort((a, b) => {
    if (sortMode === "relevance" && qLower.length >= 2) {
      const tierA = getCourseRelevanceTier(a, qLower, tokens, rankMap);
      const tierB = getCourseRelevanceTier(b, qLower, tokens, rankMap);
      if (tierA !== tierB) return tierA - tierB;
      const rA = rankMap.get(a.course_id);
      const rB = rankMap.get(b.course_id);
      if (rA !== undefined && rB !== undefined && rA !== rB) return rA - rB;
      if (rA !== undefined && rB === undefined) return -1;
      if (rB !== undefined && rA === undefined) return 1;
      return b.paper_count - a.paper_count || a.course_name.localeCompare(b.course_name);
    }
    if (sortMode === "az") return a.course_name.localeCompare(b.course_name);
    if (sortMode === "repeats") {
      return b.repeated_cluster_count - a.repeated_cluster_count || b.paper_count - a.paper_count;
    }
    if (sortMode === "recent") {
      const maxA = a.years.length ? Math.max(...a.years) : 0;
      const maxB = b.years.length ? Math.max(...b.years) : 0;
      return maxB - maxA || b.paper_count - a.paper_count;
    }
    return b.paper_count - a.paper_count || a.course_name.localeCompare(b.course_name);
  });

  return list;
}

export function getCoursePaperFilterOptions(papers: PaperRecord[]): {
  examTypes: string[];
  sessions: string[];
} {
  const examSet = new Set<string>();
  const sessionSet = new Set<string>();
  for (const p of papers) {
    if (p.exam_type) examSet.add(p.exam_type);
    if (p.session) sessionSet.add(p.session);
  }
  const rankUnknownLast = (a: string, b: string) => {
    if (a === "Unknown" && b !== "Unknown") return 1;
    if (b === "Unknown" && a !== "Unknown") return -1;
    return a.localeCompare(b);
  };
  return {
    examTypes: Array.from(examSet).sort(rankUnknownLast),
    sessions: Array.from(sessionSet).sort(rankUnknownLast),
  };
}

export function filterCoursePapers(
  papers: PaperRecord[],
  year: string,
  examType: string,
  session: string
): PaperRecord[] {
  return papers.filter((p) => {
    if (year !== "all" && String(p.year) !== year) return false;
    if (examType !== "all" && p.exam_type !== examType) return false;
    if (session !== "all" && p.session !== session) return false;
    return true;
  });
}

export interface QuestionFilterInput {
  questions: ExtractedQuestion[];
  unit: string;
  topic: string;
  year: string;
  examType: string;
  session: string;
  highOnly: boolean;
  repeatedOnly: boolean;
  revisedOnly?: boolean;
  revisedIds?: ReadonlySet<string>;
  query: string;
}

export function filterCourseQuestions(input: QuestionFilterInput): ExtractedQuestion[] {
  const tokens = tokenizeSearchQuery(input.query);
  return input.questions.filter((q) => {
    if (input.unit !== "all" && String(q.unit_number) !== input.unit) return false;
    if (input.topic !== "all" && q.topic !== input.topic) return false;
    if (input.year !== "all" && String(q.year) !== input.year) return false;
    if (input.examType !== "all" && q.exam_type !== input.examType) return false;
    if (input.session !== "all" && q.session !== input.session) return false;
    if (input.highOnly && q.weightage_tier !== "High") return false;
    if (input.repeatedOnly && q.repeat_count < 2) return false;
    if (input.revisedOnly && input.revisedIds && !input.revisedIds.has(q.question_id)) return false;
    if (tokens.length > 0) {
      const hay = `${q.label} ${q.text} ${q.topic || ""} ${q.unit_title || ""}`;
      if (!matchesAllTokens(hay, tokens)) return false;
    }
    return true;
  });
}
