import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { buildCourseAiPrompt, copyTextToClipboard } from "../lib/aiPrompt";
import { formatProgramLabel, plural } from "../lib/config";
import {
  computeUnitWeightageForCourse,
  filterCoursePapers,
  filterCourseQuestions,
  formatCourseBranchLabel,
  getCoursePaperFilterOptions,
  isCourseIdentifierQuery,
} from "../lib/filters";
import {
  applySearchHighlights,
  clearSearchHighlights,
  supportsCustomHighlight,
} from "../lib/highlight";
import type { CourseDetail, ExtractedQuestion, PaperRecord, UnitStat } from "../lib/types";
import type { StudyTab } from "../lib/urlState";
import { ExamPrepTab } from "./ExamPrepTab";
import { PapersTab } from "./PapersTab";
import { QuestionBankTab } from "./QuestionBankTab";
import { SyllabusTab } from "./SyllabusTab";

interface Props {
  course: CourseDetail;
  activeTab: StudyTab;
  onTabChange: (tab: StudyTab) => void;
  selectedUnit: string;
  onUnitChange: (unit: string) => void;
  globalQuery: string;
  globalYear: string;
  onlyHighWeightage: boolean;
  onlyRepeated: boolean;
  isPinned: boolean;
  onTogglePin: () => void;
  revisedQuestionIds: ReadonlySet<string>;
  onToggleRevised: (questionId: string) => void;
  onShareLink: () => Promise<boolean> | boolean;
  onOpenPdf: (paper: PaperRecord, initialPage?: number) => void;
}

const TAB_ORDER: StudyTab[] = ["prep", "papers", "syllabus", "bank"];
const CLUSTER_PAGE_SIZE = 20;
const BANK_PAGE_SIZE = 50;

export function CourseDetailView({
  course,
  activeTab,
  onTabChange,
  selectedUnit,
  onUnitChange,
  globalQuery,
  globalYear,
  onlyHighWeightage,
  onlyRepeated,
  isPinned,
  onTogglePin,
  revisedQuestionIds,
  onToggleRevised,
  onShareLink,
  onOpenPdf,
}: Props) {
  const [selectedTopic, setSelectedTopic] = useState<string>("all");
  const [selectedYear, setSelectedYear] = useState<string>(globalYear);
  const [selectedExamType, setSelectedExamType] = useState<string>("all");
  const [selectedSession, setSelectedSession] = useState<string>("all");
  const [selectedPaperIdx, setSelectedPaperIdx] = useState<number>(0);
  const [bankQuery, setBankQuery] = useState<string>("");
  const [inheritedQueryDismissed, setInheritedQueryDismissed] = useState<boolean>(false);
  const [localHighOnly, setLocalHighOnly] = useState<boolean>(false);
  const [localRepeatedOnly, setLocalRepeatedOnly] = useState<boolean>(false);
  const [revisedOnly, setRevisedOnly] = useState<boolean>(false);
  const [clusterLimit, setClusterLimit] = useState<number>(CLUSTER_PAGE_SIZE);
  const [bankLimit, setBankLimit] = useState<number>(BANK_PAGE_SIZE);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [copiedAiPrompt, setCopiedAiPrompt] = useState<boolean>(false);

  const studioBodyRef = useRef<HTMLDivElement | null>(null);
  const ocrSheetRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Partial<Record<StudyTab, HTMLButtonElement | null>>>({});
  const aiCopyTimerRef = useRef<number | null>(null);

  const customHighlightSupported = useMemo(() => supportsCustomHighlight(), []);

  useEffect(() => {
    setSelectedTopic("all");
    setSelectedYear(globalYear);
    setSelectedExamType("all");
    setSelectedSession("all");
    setSelectedPaperIdx(0);
    setBankQuery("");
    setInheritedQueryDismissed(false);
    setLocalHighOnly(false);
    setLocalRepeatedOnly(false);
    setRevisedOnly(false);
    setClusterLimit(CLUSTER_PAGE_SIZE);
    setBankLimit(BANK_PAGE_SIZE);
    setCopiedAiPrompt(false);
  }, [course.course_id, globalYear]);

  useEffect(() => {
    return () => {
      if (aiCopyTimerRef.current !== null) {
        window.clearTimeout(aiCopyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setInheritedQueryDismissed(false);
  }, [globalQuery]);

  useEffect(() => {
    setBankLimit(BANK_PAGE_SIZE);
  }, [
    selectedUnit,
    selectedTopic,
    selectedYear,
    selectedExamType,
    selectedSession,
    bankQuery,
    globalQuery,
    inheritedQueryDismissed,
    onlyHighWeightage,
    localHighOnly,
    onlyRepeated,
    localRepeatedOnly,
    revisedOnly,
  ]);

  const yearEntries = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of course.papers) {
      if (typeof p.year === "number") {
        counts.set(p.year, (counts.get(p.year) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0] - b[0]);
  }, [course.papers]);

  const maxYearCount = useMemo(
    () => Math.max(1, ...yearEntries.map(([, count]) => count)),
    [yearEntries]
  );

  const weightage = useMemo(
    () => computeUnitWeightageForCourse(course, selectedYear),
    [course, selectedYear]
  );

  const unitStatByNumber = useMemo(() => {
    const map = new Map<number, UnitStat>();
    for (const stat of weightage.units) {
      map.set(stat.unit_number, stat);
    }
    return map;
  }, [weightage.units]);

  const sortedUnits = useMemo(
    () =>
      [...weightage.units].sort(
        (a, b) => b.marks_share_pct - a.marks_share_pct || b.question_count - a.question_count
      ),
    [weightage.units]
  );

  const paperById = useMemo(() => {
    const map = new Map<string, PaperRecord>();
    for (const p of course.papers) {
      map.set(p.paper_id, p);
    }
    return map;
  }, [course.papers]);

  const questionById = useMemo(() => {
    const map = new Map<string, ExtractedQuestion>();
    for (const q of course.questions) {
      map.set(q.question_id, q);
    }
    return map;
  }, [course.questions]);

  const allTopics = useMemo(() => {
    const set = new Set<string>();
    for (const q of course.questions) {
      if (q.topic) set.add(q.topic);
    }
    return Array.from(set).sort();
  }, [course.questions]);

  const paperFilterOptions = useMemo(
    () => getCoursePaperFilterOptions(course.papers),
    [course.papers]
  );

  const filteredPapers = useMemo(
    () => filterCoursePapers(course.papers, selectedYear, selectedExamType, selectedSession),
    [course.papers, selectedYear, selectedExamType, selectedSession]
  );

  const filteredClusters = useMemo(() => {
    if (selectedYear === "all") return course.repeated_clusters;
    const yr = Number(selectedYear);
    return course.repeated_clusters.filter((c) => c.years.includes(yr));
  }, [course.repeated_clusters, selectedYear]);

  const visibleClusters = useMemo(
    () => filteredClusters.slice(0, clusterLimit),
    [filteredClusters, clusterLimit]
  );

  const isGlobalCourseLookup = useMemo(
    () => isCourseIdentifierQuery(globalQuery, course),
    [globalQuery, course]
  );

  const inheritedGlobalQuery = useMemo(() => {
    if (bankQuery.trim()) return "";
    const gq = globalQuery.trim();
    if (gq.length < 2 || isGlobalCourseLookup || inheritedQueryDismissed) return "";
    return gq;
  }, [bankQuery, globalQuery, isGlobalCourseLookup, inheritedQueryDismissed]);

  const effectiveBankQuery = bankQuery.trim() || inheritedGlobalQuery;

  const courseRevisedCount = useMemo(() => {
    let count = 0;
    for (const q of course.questions) {
      if (revisedQuestionIds.has(q.question_id)) count += 1;
    }
    return count;
  }, [course.questions, revisedQuestionIds]);

  const filteredQuestions = useMemo(
    () =>
      filterCourseQuestions({
        questions: course.questions,
        unit: selectedUnit,
        topic: selectedTopic,
        year: selectedYear,
        examType: selectedExamType,
        session: selectedSession,
        highOnly: onlyHighWeightage || localHighOnly,
        repeatedOnly: onlyRepeated || localRepeatedOnly,
        revisedOnly,
        revisedIds: revisedQuestionIds,
        query: effectiveBankQuery,
      }),
    [
      course.questions,
      selectedUnit,
      selectedTopic,
      selectedYear,
      selectedExamType,
      selectedSession,
      onlyHighWeightage,
      localHighOnly,
      onlyRepeated,
      localRepeatedOnly,
      revisedOnly,
      revisedQuestionIds,
      effectiveBankQuery,
    ]
  );

  const visibleQuestions = useMemo(
    () => filteredQuestions.slice(0, bankLimit),
    [filteredQuestions, bankLimit]
  );

  const activeHighlightQuery = activeTab === "bank" ? effectiveBankQuery : globalQuery.trim();

  useEffect(() => {
    const el = studioBodyRef.current;
    if (!customHighlightSupported) return;
    applySearchHighlights(el, activeHighlightQuery);
    return () => {
      clearSearchHighlights(el);
    };
  }, [
    customHighlightSupported,
    activeTab,
    activeHighlightQuery,
    visibleClusters,
    visibleQuestions,
    selectedPaperIdx,
    course.course_id,
  ]);

  const activePaper = filteredPapers[selectedPaperIdx] ?? filteredPapers[0] ?? null;
  const latestScopedPaper = filteredPapers[0] ?? course.papers[0] ?? null;
  const syllabusUnits = course.syllabus?.units ?? [];
  const primaryCodes = course.course_codes.slice(0, 3);
  const extraCodes = course.course_codes.slice(3);
  const topUnit = sortedUnits[0] && sortedUnits[0].marks_share_pct > 0 ? sortedUnits[0] : null;
  const branchLabel = formatCourseBranchLabel(course, "General");
  const isLegacySyllabus =
    Boolean(course.is_legacy) &&
    (course.has_syllabus || Boolean(course.syllabus)) &&
    course.syllabus_is_latest === false;
  const coveragePctRounded = Number.isInteger(weightage.marksCoveragePct)
    ? String(weightage.marksCoveragePct)
    : weightage.marksCoveragePct.toFixed(1);
  const isProxyWeightage = weightage.marksCoveragePct < 30;
  const peakYear = useMemo(() => {
    if (!yearEntries.length) return null;
    return [...yearEntries].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
  }, [yearEntries]);

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, currentTab: StudyTab) => {
    const idx = TAB_ORDER.indexOf(currentTab);
    if (idx === -1) return;
    let nextTab: StudyTab | null = null;
    if (e.key === "ArrowRight") nextTab = TAB_ORDER[(idx + 1) % TAB_ORDER.length];
    else if (e.key === "ArrowLeft")
      nextTab = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
    else if (e.key === "Home") nextTab = TAB_ORDER[0];
    else if (e.key === "End") nextTab = TAB_ORDER[TAB_ORDER.length - 1];
    if (nextTab) {
      e.preventDefault();
      onTabChange(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const handleShareClick = async () => {
    const ok = await onShareLink();
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyAiPrompt = async () => {
    const promptText = buildCourseAiPrompt(course);
    const ok = await copyTextToClipboard(promptText);
    if (ok) {
      setCopiedAiPrompt(true);
      if (aiCopyTimerRef.current !== null) {
        window.clearTimeout(aiCopyTimerRef.current);
      }
      aiCopyTimerRef.current = window.setTimeout(() => setCopiedAiPrompt(false), 2400);
    }
  };

  const useFallbackMark = !customHighlightSupported && activeHighlightQuery.length >= 2;

  return (
    <section className="study-canvas" aria-labelledby="course-detail-heading">
      <div className="studio-hero">
        <div className="hero-top">
          <div className="crumb">
            <span>{formatProgramLabel(course.program)}</span>
            {(course.branches.length > 0 || course.is_legacy) && (
              <>
                <span aria-hidden="true">/</span>
                <span>{branchLabel}</span>
              </>
            )}
            {course.semesters.length > 0 && (
              <>
                <span aria-hidden="true">/</span>
                <span className="tabular">Sem {course.semesters.join(", ")}</span>
              </>
            )}
            <span aria-hidden="true">/</span>
            <span className="tabular">
              {plural(course.paper_count, "paper")} · {course.question_count.toLocaleString()}{" "}
              questions
            </span>
          </div>

          <div className="hero-actions-row">
            <button
              type="button"
              className={`pill-btn pin-btn ${isPinned ? "is-pinned" : ""}`}
              aria-pressed={isPinned}
              onClick={onTogglePin}
              title={isPinned ? "Remove from My Semester pinned courses" : "Pin to My Semester"}
            >
              <span aria-hidden="true">{isPinned ? "★" : "☆"}</span>
              <span>{isPinned ? "Pinned" : "Pin"}</span>
            </button>

            <button
              type="button"
              className={`pill-btn ai-prompt-btn ${copiedAiPrompt ? "is-copied" : ""}`}
              onClick={() => void handleCopyAiPrompt()}
              title="Copy a structured AI study prompt with repo clone/star instructions and course data paths"
            >
              {copiedAiPrompt ? (
                <span>✓ Prompt Copied!</span>
              ) : (
                <>
                  <span aria-hidden="true">✨</span>
                  <span>Ask AI</span>
                </>
              )}
            </button>

            <button
              type="button"
              className="pill-btn"
              onClick={() => void handleShareClick()}
              title="Copy direct link to this course and active tab"
            >
              <span>{copiedLink ? "✓ Copied!" : "Share Link"}</span>
            </button>

            <button
              type="button"
              className="pill-btn hide-print"
              onClick={() => window.print()}
              title="Print or save cheat-sheet PDF of this view"
            >
              <span>Print Cheat-Sheet</span>
            </button>

            <span
              className={`status-badge ${
                isLegacySyllabus
                  ? "status-badge--warn"
                  : course.has_syllabus
                    ? "status-badge--ok"
                    : "status-badge--muted"
              }`}
              title={
                isLegacySyllabus
                  ? "Syllabus belongs to an earlier scheme and is excluded from the active current-scheme syllabus filter"
                  : undefined
              }
            >
              {isLegacySyllabus
                ? "Legacy Syllabus"
                : course.has_syllabus
                  ? `✓ ${course.syllabus?.course_code || "Syllabus"} Mapped`
                  : "PYQ Archive"}
            </span>
          </div>
        </div>

        <div className="hero-grid">
          <div style={{ minWidth: 0 }}>
            <h2 id="course-detail-heading" className="hero-title">
              {course.course_name}
            </h2>
            {course.course_codes.length > 0 && (
              <div className="code-strip">
                {primaryCodes.map((code) => (
                  <span key={code} className="code-pill">
                    {code}
                  </span>
                ))}
                {extraCodes.length > 0 && (
                  <details className="more-codes">
                    <summary>+{extraCodes.length} equivalent codes</summary>
                    <div className="more-codes-body">
                      {extraCodes.map((code) => (
                        <span key={code} className="code-pill">
                          {code}
                        </span>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>

          {yearEntries.length > 0 && (
            <div className="year-spark-card">
              <div className="spark-head">
                <span>Exam Years (tap to filter)</span>
                {selectedYear !== "all" && (
                  <button
                    type="button"
                    className="clear-btn"
                    onClick={() => setSelectedYear("all")}
                  >
                    All yrs
                  </button>
                )}
              </div>
              <div className="spark-bars" role="group" aria-label="Filter by exam year">
                {yearEntries.map(([yr, count]) => {
                  const barHeight = Math.max(7, Math.round((count / maxYearCount) * 28));
                  const pressed = selectedYear === String(yr);
                  return (
                    <button
                      key={yr}
                      type="button"
                      className="spark-col"
                      aria-pressed={pressed}
                      title={`${yr}: ${plural(count, "paper")}`}
                      onClick={() => setSelectedYear(pressed ? "all" : String(yr))}
                    >
                      <span className="spark-bar" style={{ height: `${barHeight}px` }} />
                      <span className="spark-yr">{String(yr).slice(-2)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="studio-tabs" role="tablist" aria-label="Course study views">
          <button
            ref={(el) => {
              tabRefs.current.prep = el;
            }}
            id="studio-tab-prep"
            type="button"
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === "prep"}
            aria-controls="studio-tabpanel"
            tabIndex={activeTab === "prep" ? 0 : -1}
            onClick={() => onTabChange("prep")}
            onKeyDown={(e) => handleTabKeyDown(e, "prep")}
          >
            Exam Prep <span className="tab-count tabular">{filteredClusters.length}</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.papers = el;
            }}
            id="studio-tab-papers"
            type="button"
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === "papers"}
            aria-controls="studio-tabpanel"
            tabIndex={activeTab === "papers" ? 0 : -1}
            onClick={() => onTabChange("papers")}
            onKeyDown={(e) => handleTabKeyDown(e, "papers")}
          >
            Question Papers <span className="tab-count tabular">{filteredPapers.length}</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.syllabus = el;
            }}
            id="studio-tab-syllabus"
            type="button"
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === "syllabus"}
            aria-controls="studio-tabpanel"
            tabIndex={activeTab === "syllabus" ? 0 : -1}
            onClick={() => onTabChange("syllabus")}
            onKeyDown={(e) => handleTabKeyDown(e, "syllabus")}
          >
            Syllabus Units <span className="tab-count tabular">{syllabusUnits.length}</span>
          </button>
          <button
            ref={(el) => {
              tabRefs.current.bank = el;
            }}
            id="studio-tab-bank"
            type="button"
            className="tab-btn"
            role="tab"
            aria-selected={activeTab === "bank"}
            aria-controls="studio-tabpanel"
            tabIndex={activeTab === "bank" ? 0 : -1}
            onClick={() => onTabChange("bank")}
            onKeyDown={(e) => handleTabKeyDown(e, "bank")}
          >
            Question Bank <span className="tab-count tabular">{filteredQuestions.length}</span>
          </button>
        </div>
      </div>

      <div
        ref={studioBodyRef}
        id="studio-tabpanel"
        role="tabpanel"
        aria-labelledby={`studio-tab-${activeTab}`}
        className="studio-body"
      >
        {selectedYear !== "all" && (
          <div className="active-year-banner">
            <span>
              Filtered to <strong>{selectedYear}</strong> exam papers &amp; questions
            </span>
            <button type="button" className="btn-ghost" onClick={() => setSelectedYear("all")}>
              Show all years
            </button>
          </div>
        )}

        {activeTab === "prep" && (
          <ExamPrepTab
            course={course}
            weightage={weightage}
            selectedYear={selectedYear}
            coveragePctRounded={coveragePctRounded}
            isProxyWeightage={isProxyWeightage}
            isLegacySyllabus={isLegacySyllabus}
            topUnit={topUnit}
            peakYear={peakYear}
            branchLabel={branchLabel}
            latestScopedPaper={latestScopedPaper}
            filteredClusters={filteredClusters}
            visibleClusters={visibleClusters}
            clusterPageSize={CLUSTER_PAGE_SIZE}
            questionById={questionById}
            paperById={paperById}
            activeHighlightQuery={activeHighlightQuery}
            useFallbackMark={useFallbackMark}
            onResetYear={() => setSelectedYear("all")}
            onSelectUnitForBank={(unitNum) => {
              onUnitChange(unitNum);
              onTabChange("bank");
            }}
            onOpenPapersTabAtFirst={() => {
              setSelectedPaperIdx(0);
              onTabChange("papers");
            }}
            onTabChange={onTabChange}
            onOpenPdf={onOpenPdf}
            onShowMoreClusters={() => setClusterLimit((n) => n + CLUSTER_PAGE_SIZE)}
            onShowAllClusters={() => setClusterLimit(filteredClusters.length)}
          />
        )}

        {activeTab === "papers" && (
          <PapersTab
            filteredPapers={filteredPapers}
            activePaper={activePaper}
            examTypes={paperFilterOptions.examTypes}
            sessions={paperFilterOptions.sessions}
            selectedExamType={selectedExamType}
            selectedSession={selectedSession}
            activeHighlightQuery={activeHighlightQuery}
            useFallbackMark={useFallbackMark}
            ocrSheetRef={ocrSheetRef}
            onSelectExamType={(val) => {
              setSelectedExamType(val);
              setSelectedPaperIdx(0);
            }}
            onSelectSession={(val) => {
              setSelectedSession(val);
              setSelectedPaperIdx(0);
            }}
            onSelectPaperIdx={setSelectedPaperIdx}
            onOpenPdf={onOpenPdf}
          />
        )}

        {activeTab === "syllabus" && (
          <SyllabusTab
            courseName={course.course_name}
            syllabusUnits={syllabusUnits}
            unitStatByNumber={unitStatByNumber}
            isLegacySyllabus={isLegacySyllabus}
            activeHighlightQuery={activeHighlightQuery}
            useFallbackMark={useFallbackMark}
            onSelectUnitForBank={(unitNum) => {
              onUnitChange(unitNum);
              onTabChange("bank");
            }}
          />
        )}

        {activeTab === "bank" && (
          <QuestionBankTab
            totalQuestionCount={course.question_count}
            weightage={weightage}
            allTopics={allTopics}
            examTypes={paperFilterOptions.examTypes}
            sessions={paperFilterOptions.sessions}
            bankQuery={bankQuery}
            inheritedGlobalQuery={inheritedGlobalQuery}
            effectiveBankQuery={effectiveBankQuery}
            useFallbackMark={useFallbackMark}
            selectedUnit={selectedUnit}
            selectedTopic={selectedTopic}
            selectedExamType={selectedExamType}
            selectedSession={selectedSession}
            localHighOnly={localHighOnly}
            localRepeatedOnly={localRepeatedOnly}
            revisedOnly={revisedOnly}
            courseRevisedCount={courseRevisedCount}
            revisedQuestionIds={revisedQuestionIds}
            filteredQuestions={filteredQuestions}
            visibleQuestions={visibleQuestions}
            bankPageSize={BANK_PAGE_SIZE}
            paperById={paperById}
            onBankQueryChange={setBankQuery}
            onDismissInheritedQuery={() => setInheritedQueryDismissed(true)}
            onUnitChange={onUnitChange}
            onTopicChange={setSelectedTopic}
            onExamTypeChange={setSelectedExamType}
            onSessionChange={setSelectedSession}
            onToggleHighOnly={() => setLocalHighOnly((v) => !v)}
            onToggleRepeatedOnly={() => setLocalRepeatedOnly((v) => !v)}
            onToggleRevisedOnly={() => setRevisedOnly((v) => !v)}
            onToggleRevised={onToggleRevised}
            onOpenPdf={onOpenPdf}
            onShowMoreQuestions={() => setBankLimit((n) => n + BANK_PAGE_SIZE)}
            onShowAllQuestions={() => setBankLimit(filteredQuestions.length)}
          />
        )}
      </div>
    </section>
  );
}
