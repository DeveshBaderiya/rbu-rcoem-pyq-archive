import { formatProgramLabel } from "./config";
import type { PagefindHit } from "./pagefind";
import type {
  CatalogCourseSummary,
  CourseDetail,
  ExtractedQuestion,
  PaperRecord,
  UnitStat,
} from "./types";
import type { SortMode } from "./urlState";

const VALID_OCR_ENGINES = new Set(["existing-text", "ocrmypdf"]);

const PURE_INSTRUCTION_Q_RE = new RegExp(
  [
    "\\b(?:(?:all|each)\\s+(?:the\\s+)?)?questions?\\s+(?:(?:are\\s+)?compulsory|carry\\s+(?:equal\\s+)?marks|(?:has|have)\\s+(?:the\\s+)?marks)\\b",
    "\\b(?:(?:due\\s+)?credits?|(?:more\\s+)?weightage)\\s+(?:will|shall)\\s+be\\s+(?:given|awarded)\\s+(?:to|for)\\s+(?:neatness|necessary\\s+and\\s+adequate\\s+dimensions|explanation\\s+with\\s+neat\\s+diagram|the\\s+point\\s+correct\\s+answers|clear\\s+labeled\\s+diagrams)\\b",
    "\\bclear\\s+labeled\\s+diagrams\\s+will\\s+be\\s+given\\s+due\\s+credit\\b",
    "\\b(?:read\\s+all\\s+questions\\s+thoroughly|indicate\\s+assumed\\s+data\\s+properly)\\b",
    "\\b(?:assume|make)\\s+(?:suitable|appropriate)\\s+(?:[a-z]+\\s+){0,4}(?:data|assumptions)\\b",
    "\\b(?:give\\s+(?:suitable\\s+illustrations\\s+and\\s+)?examples|support\\s+your\\s+answers?\\s+with\\s+examples(?:\\s+and\\s+cases)?)\\b[^.\\n]{0,40}\\.?$",
    "\\bwrite\\s+answers?\\s+to\\s+the\\s+point\\b[^.\\n]{0,40}(?:diagrams|sketches|examples)\\b",
    "\\bfor\\s+programming\\s+questions?\\s+flowchart\\s+is\\s+mandatory\\b",
    "^explain\\s+(?:your\\s+answers?\\s+)?with\\s+(?:a\\s+)?diagrams?\\s+if\\s+required\\b",
    "\\bdraw\\s+neat\\s+(?:sketches|diagrams|figures|arduino\\s+sketches)\\b",
    "\\b(?:(?:i|ti|ml|ub|hl|fl|u|h|il)?l+ustrate)\\s+(?:your\\s+)?answers?\\b",
    "\\b(?:diagrams\\s+and\\s+chemical\\s+equations\\s+should\\s+be\\s+given|write\\s+chemical\\s+reactions?)\\b[^.\\n]{0,40}\\b(?:wherev?er|when(?:ev)?er)\\s+(?:necessary|necc?essary|required|applicable)\\b",
    "\\bfigures\\s+to\\s+the\\s+right\\s+indicate\\b",
    "\\bquestions?\\s+carry\\s+marks\\s+as\\s+indicated\\b",
    "\\b(?:use\\s+of\\s+)?(?:(?:non\\s*-?\\s*)?(?:programmable\\s+)?(?:electronic\\s+|scientific\\s+)?calculators?(?:\\s+and\\s+(?:statistical\\s+tables?|drawing\\s+instruments))?|(?:heat\\s+transfer\\s+|design\\s+|steel\\s+|machine\\s+design\\s+)?data\\s+books?(?:\\s*/\\s*booklets?)?|(?:steam|normal(?:\\s+distribution)?|area\\s+under\\s+normal\\s+curve|logarithmic|psychrometric|statistical|interest|present\\s+value\\s+and\\s+future\\s+value)[^.\\n]{0,45}\\s+(?:tables?|charts?)|is\\s+codes?)\\s+(?:is|are)(?:\\s+not)?\\s+(?:permitted|allowed|permissible)\\b",
    "\\bmobile\\s+phones?\\s+(?:is|are)\\s+(?:strictly\\s+)?prohibited\\b",
    "\\binstructions\\s+to\\s+candidates\\b",
    "\\bgive\\s+proper\\s+justification\\s+citing\\s+examples\\b",
    "\\b(?:attempt|answer|solve)\\s+(?:any\\s+)?(?:one|two|three|four|five|six|seven|eight|\\d+)\\s+(?:questions?|of\\s+the\\s+following)\\b(?:\\s*[:.\\-]*\\s*\\d*\\s*)?$",
    "^(?:[a-d]\\s*[.)]\\s*)?(?:all|none)\\s+of\\s+the\\s+(?:above|mentioned)\\.?$",
  ].join("|"),
  "i"
);

const STEM_ONLY_HEADER_RE =
  /^(?:\(?\d{1,2}[.)]?\)?\s*)?(?:(?:[a-h]\s*\)|\([a-h]\))\s*)?(?:(?:attempt|answer|solve|explain|define)\s+(?:any\s+)?(?:one|two|three|four|five|six|seven|eight|\d+)?\s*(?:(?:of\s+)?the\s+following\s+)?(?:questions?(?:\s+in\s+short)?|terms?|(?:of\s+)?the\s+following|in\s+short)?|(?:solve\s+)?\(\s*[a-h]\s*\)\s+or\s+\(\s*[a-h]\s*\)|do\s+as\s+directed|write\s+(?:(?:a\s+)?short\s+)?notes?\s+on(?:\s+(?:any\s+)?(?:one|two|three|\d+|the\s+following))?)\s*(?:\(\s*any\s+(?:one|two|three|four|\d+)\s*\))?(?:\s*[.:;\-\s]*(?:-z|\d{1,2}))*\s*[.:;\-\s]*$/i;

export function isBoilerplateQuestionText(text: string): boolean {
  const clean = (text || "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return true;
  if (PURE_INSTRUCTION_Q_RE.test(clean) && clean.length < 260) return true;
  if (STEM_ONLY_HEADER_RE.test(clean)) return true;
  return false;
}

export function isLegacyCourse(
  course: Pick<CatalogCourseSummary, "branches" | "is_legacy">
): boolean {
  return Boolean(course.is_legacy || course.branches.includes("Legacy"));
}

export function getOriginBranches(course: Pick<CatalogCourseSummary, "origin_branches">): string[] {
  return (course.origin_branches ?? [])
    .map((b) => b.trim())
    .filter((b) => Boolean(b) && b !== "Legacy");
}

export function formatCourseBranchLabel(
  course: Pick<CatalogCourseSummary, "branches" | "is_legacy" | "origin_branches" | "program">,
  fallback = ""
): string {
  if (isLegacyCourse(course)) {
    const origins = getOriginBranches(course);
    return origins.length > 0 ? `Legacy · ${origins.join(", ")}` : "Legacy";
  }
  if (course.branches.length > 0) {
    return course.branches.join(" · ");
  }
  return fallback || formatProgramLabel(course.program);
}

export function isOcrUnavailablePaper(
  paper: Pick<PaperRecord, "low_confidence" | "ocr_engine">
): boolean {
  if (paper.low_confidence) return true;
  const engine = (paper.ocr_engine || "").trim();
  return Boolean(engine && !VALID_OCR_ENGINES.has(engine));
}

export interface CourseUnitWeightageResult {
  units: UnitStat[];
  marksCoveragePct: number;
  paperCount: number;
  questionCount: number;
  isFiltered: boolean;
}

export function computeUnitWeightageForCourse(
  course: CourseDetail,
  selectedYear: string
): CourseUnitWeightageResult {
  if (!selectedYear || selectedYear === "all") {
    const nonBoilerplateQuestions = course.questions.filter(
      (q) => !isBoilerplateQuestionText(q.text)
    );
    const questionCount =
      course.questions.length > 0 ? nonBoilerplateQuestions.length : course.question_count;
    const paperCount = course.papers.length || course.paper_count;

    let marksCoveragePct: number;
    if (typeof course.marks_coverage_pct === "number") {
      marksCoveragePct = course.marks_coverage_pct;
    } else {
      const mapped = nonBoilerplateQuestions.filter(
        (q) => q.unit_number !== null && q.unit_number !== undefined
      );
      if (mapped.length > 0) {
        const knownCount = mapped.filter((q) => q.marks !== null && q.marks !== undefined).length;
        marksCoveragePct = Math.round((knownCount / mapped.length) * 1000) / 10;
      } else {
        let weightedSum = 0;
        let weightTotal = 0;
        for (const stat of course.unit_stats) {
          if (typeof stat.marks_coverage_pct === "number" && stat.question_count > 0) {
            weightedSum += stat.marks_coverage_pct * stat.question_count;
            weightTotal += stat.question_count;
          }
        }
        marksCoveragePct = weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 10) / 10 : 0;
      }
    }

    return {
      units: course.unit_stats,
      marksCoveragePct,
      paperCount,
      questionCount,
      isFiltered: false,
    };
  }

  const targetYear = Number(selectedYear);
  if (!Number.isFinite(targetYear)) {
    return {
      units: [],
      marksCoveragePct: 0,
      paperCount: 0,
      questionCount: 0,
      isFiltered: true,
    };
  }

  const yearPapers = course.papers.filter((p) => p.year === targetYear);
  const yearQuestions = course.questions.filter(
    (q) => q.year === targetYear && !isBoilerplateQuestionText(q.text)
  );

  const paperIds = new Set<string>(yearPapers.map((p) => p.paper_id));
  if (paperIds.size === 0) {
    for (const q of yearQuestions) {
      paperIds.add(q.paper_id);
    }
  }
  const paperCount = paperIds.size;

  const unitTitles = new Map<number, string>();
  for (const unit of course.syllabus?.units ?? []) {
    unitTitles.set(unit.unit_number, unit.title);
  }
  for (const stat of course.unit_stats) {
    if (!unitTitles.has(stat.unit_number)) {
      unitTitles.set(stat.unit_number, stat.unit_title);
    }
  }

  const unitMarks = new Map<number, number>();
  const unitQCount = new Map<number, number>();
  const unitPapers = new Map<number, Set<string>>();
  const unitKnownMarksCount = new Map<number, number>();

  let totalMappedMarks = 0;
  let mappedQCount = 0;
  let mappedKnownMarksCount = 0;

  for (const q of yearQuestions) {
    if (q.unit_number === null || q.unit_number === undefined) continue;
    const uNum = q.unit_number;
    const pts = q.marks !== null && q.marks !== undefined ? q.marks : 5.0;
    totalMappedMarks += pts;
    mappedQCount += 1;

    unitMarks.set(uNum, (unitMarks.get(uNum) ?? 0) + pts);
    unitQCount.set(uNum, (unitQCount.get(uNum) ?? 0) + 1);
    if (!unitPapers.has(uNum)) unitPapers.set(uNum, new Set());
    unitPapers.get(uNum)!.add(q.paper_id);

    if (q.marks !== null && q.marks !== undefined) {
      mappedKnownMarksCount += 1;
      unitKnownMarksCount.set(uNum, (unitKnownMarksCount.get(uNum) ?? 0) + 1);
    }
    if (q.unit_title && !unitTitles.has(uNum)) {
      unitTitles.set(uNum, q.unit_title);
    }
  }

  const unitNums = Array.from(new Set([...unitTitles.keys(), ...unitMarks.keys()])).sort(
    (a, b) => a - b
  );
  const unitCount = unitNums.length;

  const units: UnitStat[] = unitNums.map((uNum) => {
    const marksSum = unitMarks.get(uNum) ?? 0;
    const share = totalMappedMarks > 0 ? marksSum / totalMappedMarks : 0;
    const qCount = unitQCount.get(uNum) ?? 0;
    const lift = unitCount > 0 ? share * unitCount : 0;

    let weightageTier: UnitStat["weightage_tier"] = "Standard";
    if (lift >= 1.25 && (unitCount <= 1 || qCount >= 2)) {
      weightageTier = "High";
    } else if (lift >= 0.9) {
      weightageTier = "Medium";
    }

    const papersAppeared = unitPapers.get(uNum)?.size ?? 0;
    const papersAppearedPct =
      paperCount > 0 ? Math.round((papersAppeared / paperCount) * 1000) / 10 : 0;
    const unitCoveragePct =
      qCount > 0 ? Math.round(((unitKnownMarksCount.get(uNum) ?? 0) / qCount) * 1000) / 10 : 0;

    return {
      unit_number: uNum,
      unit_title: unitTitles.get(uNum) || `Unit ${uNum}`,
      total_marks: Math.round(marksSum * 10) / 10,
      marks_share_pct: Math.round(share * 1000) / 10,
      question_count: qCount,
      papers_appeared: papersAppeared,
      papers_appeared_pct: papersAppearedPct,
      weightage_tier: weightageTier,
      marks_coverage_pct: unitCoveragePct,
    };
  });

  const marksCoveragePct =
    mappedQCount > 0 ? Math.round((mappedKnownMarksCount / mappedQCount) * 1000) / 10 : 0;

  return {
    units,
    marksCoveragePct,
    paperCount,
    questionCount: yearQuestions.length,
    isFiltered: true,
  };
}

export function rehydrateCourseDetail(course: CourseDetail): CourseDetail {
  const questions: ExtractedQuestion[] = course.questions.map((q) =>
    q.course_id ? q : { ...q, course_id: course.course_id }
  );
  return { ...course, questions };
}

export function tokenizeSearchQuery(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesAllTokens(haystack: string, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.every((tok) => lower.includes(tok));
}

export function isCourseIdentifierQuery(
  query: string,
  course: Pick<
    CatalogCourseSummary,
    "course_name" | "course_codes" | "branches" | "origin_branches"
  >
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length < 2) return false;
  const compact = trimmed.replace(/[\s-]+/g, "");

  for (const code of course.course_codes) {
    const codeNorm = code
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "");
    if (!codeNorm) continue;
    if (codeNorm === compact || codeNorm.includes(compact) || compact.includes(codeNorm)) {
      return true;
    }
  }

  const nameLower = course.course_name.toLowerCase();
  if (nameLower === trimmed || (trimmed.length >= 4 && nameLower.includes(trimmed))) {
    return true;
  }

  return (
    course.branches.some((b) => b.toLowerCase() === trimmed) ||
    (course.origin_branches ?? []).some((b) => b.toLowerCase() === trimmed)
  );
}

interface ExcerptSegment {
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
  return input.replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/g, (m) => ENTITY_MAP[m] ?? m);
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

interface CourseFilterInput {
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
  if (nameLower.startsWith(qLower) || codesLower.some((code) => code.includes(qLower))) {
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
    if (
      branch !== "all" &&
      !c.branches.includes(branch) &&
      !(branch === "Legacy" && isLegacyCourse(c)) &&
      !(!isLegacyCourse(c) && (c.origin_branches ?? []).includes(branch))
    ) {
      return false;
    }
    if (semester !== "all" && !c.semesters.includes(Number(semester))) return false;
    if (year !== "all" && !c.years.includes(Number(year))) return false;
    if (onlyWithSyllabus && !c.has_syllabus) return false;
    if (onlyHighWeightage && c.high_weightage_units.length === 0) return false;
    if (onlyRepeated && c.repeated_cluster_count === 0) return false;
    if (onlyPinned && !pinnedIds.has(c.course_id)) return false;

    if (qLower.length >= 2) {
      if (rankMap.has(c.course_id)) return true;
      const originBranches = (c.origin_branches ?? []).join(" ");
      const metaHay = `${c.course_name} ${c.course_codes.join(" ")} ${c.topics.join(" ")} ${c.branches.join(" ")} ${originBranches}`;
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

interface QuestionFilterInput {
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
