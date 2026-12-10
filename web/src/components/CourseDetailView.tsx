import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { buildCourseAiPrompt, copyTextToClipboard } from "../lib/aiPrompt";
import { formatProgramLabel, inlinePdfUrl, plural } from "../lib/config";
import {
  computeUnitWeightageForCourse,
  filterCoursePapers,
  filterCourseQuestions,
  formatCourseBranchLabel,
  getCoursePaperFilterOptions,
  isCourseIdentifierQuery,
  isOcrUnavailablePaper,
} from "../lib/filters";
import {
  applySearchHighlights,
  clearSearchHighlights,
  splitHighlightSegments,
  supportsCustomHighlight,
} from "../lib/highlight";
import type { CourseDetail, ExtractedQuestion, PaperRecord, UnitStat } from "../lib/types";
import type { StudyTab } from "../lib/urlState";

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

function HighlightedText({
  text,
  query,
  enabled,
}: {
  text: string;
  query: string;
  enabled: boolean;
}) {
  if (!enabled || query.trim().length < 2) {
    return <>{text}</>;
  }
  const segments = splitHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark key={i} data-search-mark="fallback">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}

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
    (course.has_syllabus || Boolean(course.syllabus)) && course.syllabus_is_latest === false;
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
          <>
            {weightage.units.length > 0 ? (
              <div className="prep-top-grid">
                <div className="section-panel">
                  <div className="panel-title-row">
                    <div>
                      <h3 className="panel-heading">
                        {weightage.isFiltered
                          ? `${selectedYear} Weightage Blueprint (${plural(weightage.paperCount, "paper")})`
                          : "Unit Weightage Blueprint"}
                      </h3>
                      <div className="blueprint-sub-row">
                        <span
                          className={`coverage-pill tabular ${isProxyWeightage ? "coverage-pill--proxy" : ""}`}
                          title={`Explicit marks extracted for ${coveragePctRounded}% of mapped questions`}
                        >
                          {isProxyWeightage
                            ? `Question-count proxy (${coveragePctRounded}% marks)`
                            : `Based on ${coveragePctRounded}% extracted marks`}
                        </span>
                        {isLegacySyllabus && (
                          <span className="status-badge status-badge--warn">Legacy Syllabus</span>
                        )}
                      </div>
                    </div>
                    <div className="blueprint-actions">
                      {weightage.isFiltered && (
                        <button
                          type="button"
                          className="clear-btn"
                          onClick={() => setSelectedYear("all")}
                        >
                          Reset year
                        </button>
                      )}
                      <span className="muted-text">Tap unit to practice</span>
                    </div>
                  </div>
                  <div className="unit-bars">
                    {weightage.units.map((u) => (
                      <button
                        key={u.unit_number}
                        type="button"
                        className="unit-row-btn"
                        onClick={() => {
                          onUnitChange(String(u.unit_number));
                          onTabChange("bank");
                        }}
                      >
                        <div className="unit-row-head">
                          <span className="unit-name">
                            Unit {u.unit_number} · {u.unit_title}
                          </span>
                          <span className="unit-share tabular">
                            <strong>{u.marks_share_pct.toFixed(1)}%</strong> ·{" "}
                            {u.papers_appeared_pct.toFixed(0)}% papers
                          </span>
                        </div>
                        <div className="meter-track">
                          <div
                            className={`meter-fill ${u.weightage_tier === "High" ? "meter-fill--high" : ""}`}
                            style={{
                              width: `${Math.min(100, Math.max(4, u.marks_share_pct * 1.9))}%`,
                            }}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="section-panel"
                  style={{ display: "flex", flexDirection: "column", gap: "12px" }}
                >
                  <h3 className="panel-heading">Study Focus Radar</h3>
                  <div className="radar-stats">
                    <div className="radar-item">
                      <div className="radar-label">Highest Weightage Unit</div>
                      <div className="radar-val">
                        {topUnit
                          ? `Unit ${topUnit.unit_number} (${topUnit.marks_share_pct.toFixed(1)}% of marks)`
                          : weightage.isFiltered
                            ? `No mapped marks in ${selectedYear}`
                            : "Not available"}
                      </div>
                    </div>
                    <div className="radar-item">
                      <div className="radar-label">Marks Coverage</div>
                      <div className="radar-val tabular">
                        {isProxyWeightage
                          ? `Question-count proxy (${coveragePctRounded}%)`
                          : `${coveragePctRounded}% extracted marks`}
                      </div>
                    </div>
                    {peakYear && (
                      <div className="radar-item">
                        <div className="radar-label">Peak Exam Volume</div>
                        <div className="radar-val tabular">
                          {peakYear[0]} ({plural(peakYear[1], "paper")})
                        </div>
                      </div>
                    )}
                    <div className="radar-item">
                      <div className="radar-label">Cross-Branch Coverage</div>
                      <div className="radar-val">{branchLabel}</div>
                    </div>
                  </div>
                  {latestScopedPaper && (
                    <button
                      type="button"
                      className="cta-primary"
                      onClick={() => {
                        setSelectedPaperIdx(0);
                        onTabChange("papers");
                      }}
                    >
                      Open Latest {latestScopedPaper.year || "Exam"} Paper →
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="section-panel empty-syl-row">
                <div>
                  <div style={{ fontWeight: 700, fontSize: "14px" }}>
                    Syllabus PDF not mapped for this course yet
                  </div>
                  <div className="muted-text" style={{ marginTop: "2px" }}>
                    Explore recurring question clusters, OCR text previews, and PDFs across{" "}
                    {plural(course.paper_count, "paper")}.
                  </div>
                </div>
                {course.papers.length > 0 && (
                  <button
                    type="button"
                    className="cta-primary"
                    style={{ width: "auto", paddingInline: "16px" }}
                    onClick={() => {
                      setSelectedPaperIdx(0);
                      onTabChange("papers");
                    }}
                  >
                    Open Latest {course.papers[0].year || "Exam"} Paper →
                  </button>
                )}
              </div>
            )}

            <div>
              <div className="panel-title-row">
                <h3 className="panel-heading">Frequently Repeated Questions</h3>
                <span className="muted-text tabular">
                  Showing {visibleClusters.length} of {plural(filteredClusters.length, "cluster")}
                </span>
              </div>
              {filteredClusters.length === 0 ? (
                <div className="section-panel muted-text">
                  No multi-year repeat clusters match the current year selection. Check Question
                  Papers or Question Bank.
                </div>
              ) : (
                <>
                  <div className="q-stream">
                    {visibleClusters.map((cluster) => (
                      <article key={cluster.cluster_id} className="q-card">
                        <div className="q-meta">
                          <div className="q-tags">
                            <span className="repeat-pill tabular">
                              Asked {cluster.repeat_count}×
                            </span>
                            {cluster.unit_number !== null && (
                              <span className="soft-pill">Unit {cluster.unit_number}</span>
                            )}
                            {cluster.topic && (
                              <span className="soft-pill">
                                <HighlightedText
                                  text={cluster.topic}
                                  query={activeHighlightQuery}
                                  enabled={useFallbackMark}
                                />
                              </span>
                            )}
                            {cluster.years.length > 0 && (
                              <span className="soft-pill tabular">{cluster.years.join(", ")}</span>
                            )}
                          </div>
                        </div>
                        <p className="q-prose">
                          <HighlightedText
                            text={cluster.representative_text}
                            query={activeHighlightQuery}
                            enabled={useFallbackMark}
                          />
                        </p>
                        {cluster.question_ids.length > 0 && (
                          <details className="q-appearances">
                            <summary>
                              ▸ Appeared {cluster.question_ids.length} times across exam papers
                            </summary>
                            <div className="appearances-list">
                              {cluster.question_ids.map((qid) => {
                                const q = questionById.get(qid);
                                const p = q ? paperById.get(q.paper_id) : undefined;
                                if (!q) return null;
                                const label = `${q.year || "N/A"} ${q.session} (${q.exam_type})${p?.course_code ? ` · ${p.course_code}` : ""} · ${q.label}${q.marks !== null ? ` (${q.marks}M)` : ""}`;
                                return (
                                  <div key={qid} className="appearance-row">
                                    <span>• {label}</span>
                                    {p?.pdf_url && (
                                      <button
                                        type="button"
                                        className="btn-ghost q-pdf-btn"
                                        onClick={() => onOpenPdf(p, q.page_number)}
                                      >
                                        PDF p.{q.page_number} ↗
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </details>
                        )}
                      </article>
                    ))}
                  </div>

                  {filteredClusters.length > visibleClusters.length && (
                    <div className="pagination-bar">
                      <button
                        type="button"
                        className="pill-btn"
                        onClick={() => setClusterLimit((n) => n + CLUSTER_PAGE_SIZE)}
                      >
                        Show{" "}
                        {Math.min(
                          CLUSTER_PAGE_SIZE,
                          filteredClusters.length - visibleClusters.length
                        )}{" "}
                        more ({filteredClusters.length - visibleClusters.length} left)
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setClusterLimit(filteredClusters.length)}
                      >
                        Show all {filteredClusters.length}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}

        {activeTab === "papers" && (
          <>
            {(paperFilterOptions.examTypes.length > 1 ||
              paperFilterOptions.sessions.length > 1) && (
              <div className="bank-toolbar" style={{ marginBottom: "-6px" }}>
                {paperFilterOptions.examTypes.length > 1 && (
                  <select
                    aria-label="Filter papers by exam type"
                    className="field-select"
                    style={{ width: "auto", minWidth: "130px" }}
                    value={selectedExamType}
                    onChange={(e) => {
                      setSelectedExamType(e.target.value);
                      setSelectedPaperIdx(0);
                    }}
                  >
                    <option value="all">All Exam Types</option>
                    {paperFilterOptions.examTypes.map((et) => (
                      <option key={et} value={et}>
                        {et}
                      </option>
                    ))}
                  </select>
                )}
                {paperFilterOptions.sessions.length > 1 && (
                  <select
                    aria-label="Filter papers by exam session"
                    className="field-select"
                    style={{ width: "auto", minWidth: "130px" }}
                    value={selectedSession}
                    onChange={(e) => {
                      setSelectedSession(e.target.value);
                      setSelectedPaperIdx(0);
                    }}
                  >
                    <option value="all">All Sessions</option>
                    {paperFilterOptions.sessions.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {filteredPapers.length === 0 ? (
              <div className="section-panel muted-text">
                No papers match the active year/exam/session filter.
              </div>
            ) : (
              <div className="papers-split">
                <div className="paper-list">
                  {filteredPapers.map((paper, idx) => {
                    const isSelected = activePaper?.paper_id === paper.paper_id;
                    const viewerUrl = inlinePdfUrl(paper.pdf_url);
                    return (
                      <article
                        key={paper.paper_id}
                        className={`paper-card ${isSelected ? "is-selected" : ""}`}
                      >
                        <div className="paper-card-top">
                          <span className="paper-session-title tabular">
                            {paper.year || "Year N/A"} {paper.session} · {paper.exam_type}
                          </span>
                          <div className="paper-badges-row">
                            {isOcrUnavailablePaper(paper) && (
                              <span
                                className="warn-pill"
                                title={
                                  paper.ocr_engine
                                    ? `OCR status: ${paper.ocr_engine}`
                                    : "Low OCR confidence — scan may not be searchable"
                                }
                              >
                                OCR unavailable / non-searchable scan
                              </span>
                            )}
                            {paper.course_code && (
                              <span className="code-tag">{paper.course_code}</span>
                            )}
                          </div>
                        </div>
                        <div className="muted-text tabular">
                          {[
                            paper.branch,
                            paper.semester ? `Sem ${paper.semester}` : null,
                            paper.max_marks ? `${paper.max_marks} Marks` : null,
                            paper.duration,
                            `${paper.pages} pages`,
                            plural(paper.question_count, "question"),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        {paper.asset_filename && (
                          <div
                            className="muted-text mono"
                            style={{ fontSize: "12px", overflowWrap: "anywhere" }}
                          >
                            {paper.asset_filename}
                          </div>
                        )}
                        <div className="paper-actions">
                          {paper.pdf_url ? (
                            <>
                              <button
                                type="button"
                                className="cta-primary"
                                style={{ width: "auto", paddingInline: "13px", minHeight: "34px" }}
                                onClick={() => onOpenPdf(paper, 1)}
                              >
                                View PDF in Browser
                              </button>
                              <a
                                className="btn-ghost"
                                href={viewerUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                New Tab ↗
                              </a>
                            </>
                          ) : (
                            <span className="soft-pill">Pending Release Upload</span>
                          )}
                          {paper.full_text_excerpt && (
                            <button
                              type="button"
                              className={`btn-ghost ${isSelected ? "is-active" : ""}`}
                              onClick={() => {
                                setSelectedPaperIdx(idx);
                                if (
                                  typeof window !== "undefined" &&
                                  window.matchMedia("(max-width: 1040px)").matches
                                ) {
                                  window.requestAnimationFrame(() => {
                                    ocrSheetRef.current?.scrollIntoView({
                                      behavior: "smooth",
                                      block: "nearest",
                                    });
                                  });
                                }
                              }}
                            >
                              {isSelected ? "Reading OCR" : "Preview OCR"}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {activePaper && (
                  <aside
                    ref={ocrSheetRef}
                    className="ocr-sheet"
                    aria-label="OCR Exam Paper Preview"
                  >
                    <div className="ocr-sheet-head">
                      <div>
                        <strong className="mono">
                          {[activePaper.course_code, activePaper.year, activePaper.session]
                            .filter(Boolean)
                            .join(" · ")}
                        </strong>
                        {isOcrUnavailablePaper(activePaper) && (
                          <div style={{ marginTop: "4px" }}>
                            <span className="warn-pill">OCR unavailable / non-searchable scan</span>
                          </div>
                        )}
                        {activePaper.full_text_excerpt.length >= 3990 && (
                          <div className="muted-text" style={{ marginTop: "2px" }}>
                            Excerpt (first 4,000 chars) — open PDF for complete paper
                          </div>
                        )}
                      </div>
                      {activePaper.pdf_url && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => onOpenPdf(activePaper, 1)}
                        >
                          Open Native PDF
                        </button>
                      )}
                    </div>
                    <pre className="ocr-sheet-body">
                      <HighlightedText
                        text={
                          activePaper.full_text_excerpt ||
                          "OCR text preview unavailable for this paper."
                        }
                        query={activeHighlightQuery}
                        enabled={useFallbackMark}
                      />
                    </pre>
                  </aside>
                )}
              </div>
            )}
          </>
        )}

        {activeTab === "syllabus" && (
          <>
            {syllabusUnits.length === 0 ? (
              <div className="section-panel muted-text">
                No structured syllabus PDF matched {course.course_name}. Use{" "}
                <strong>Exam Prep</strong> or <strong>Question Papers</strong> to review exam
                patterns.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {isLegacySyllabus && (
                  <div className="section-panel legacy-syllabus-card">
                    <span className="status-badge status-badge--warn">Legacy Syllabus</span>
                    <span className="muted-text">
                      Mapped to an earlier academic scheme and excluded from the active
                      current-scheme syllabus filter.
                    </span>
                  </div>
                )}
                {syllabusUnits.map((unit) => {
                  const stat = unitStatByNumber.get(unit.unit_number);
                  return (
                    <details
                      key={unit.unit_number}
                      className="syl-card"
                      open={unit.unit_number <= 2}
                    >
                      <summary>
                        <span>
                          Unit {unit.unit_number}:{" "}
                          <HighlightedText
                            text={unit.title}
                            query={activeHighlightQuery}
                            enabled={useFallbackMark}
                          />
                        </span>
                        {stat && (
                          <span className="soft-pill tabular">
                            {stat.marks_share_pct.toFixed(1)}% weightage · {stat.question_count} Qs
                          </span>
                        )}
                      </summary>
                      <div className="syl-body">
                        {unit.topics.length > 0 && (
                          <div className="topic-chips">
                            {unit.topics.map((topic) => (
                              <span key={topic} className="soft-pill">
                                <HighlightedText
                                  text={topic}
                                  query={activeHighlightQuery}
                                  enabled={useFallbackMark}
                                />
                              </span>
                            ))}
                          </div>
                        )}
                        {unit.raw_text && (
                          <p className="muted-text" style={{ margin: 0, lineHeight: 1.6 }}>
                            <HighlightedText
                              text={unit.raw_text}
                              query={activeHighlightQuery}
                              enabled={useFallbackMark}
                            />
                          </p>
                        )}
                        <div>
                          <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => {
                              onUnitChange(String(unit.unit_number));
                              onTabChange("bank");
                            }}
                          >
                            View Unit {unit.unit_number} Questions →
                          </button>
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === "bank" && (
          <>
            <div className="bank-toolbar">
              <label htmlFor="bank-search-input" className="sr-only">
                Filter questions inside course
              </label>
              <input
                id="bank-search-input"
                className="bank-input"
                type="search"
                value={bankQuery}
                onChange={(e) => setBankQuery(e.target.value)}
                placeholder={`Filter ${course.question_count.toLocaleString()} extracted questions...`}
              />

              {weightage.units.length > 0 && (
                <select
                  aria-label="Filter by syllabus unit"
                  className="field-select"
                  style={{ width: "auto", minWidth: "135px" }}
                  value={selectedUnit}
                  onChange={(e) => onUnitChange(e.target.value)}
                >
                  <option value="all">All Units</option>
                  {weightage.units.map((u) => (
                    <option key={u.unit_number} value={String(u.unit_number)}>
                      Unit {u.unit_number} ({u.weightage_tier})
                    </option>
                  ))}
                </select>
              )}

              {allTopics.length > 0 && (
                <select
                  aria-label="Filter by syllabus topic"
                  className="field-select"
                  style={{ width: "auto", maxWidth: "220px" }}
                  value={selectedTopic}
                  onChange={(e) => setSelectedTopic(e.target.value)}
                >
                  <option value="all">All Topics</option>
                  {allTopics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by exam type"
                className="field-select"
                style={{ width: "auto", minWidth: "125px" }}
                value={selectedExamType}
                onChange={(e) => setSelectedExamType(e.target.value)}
              >
                <option value="all">All Exams</option>
                {paperFilterOptions.examTypes.map((et) => (
                  <option key={et} value={et}>
                    {et}
                  </option>
                ))}
              </select>

              {paperFilterOptions.sessions.length > 1 && (
                <select
                  aria-label="Filter by exam session"
                  className="field-select"
                  style={{ width: "auto", minWidth: "125px" }}
                  value={selectedSession}
                  onChange={(e) => setSelectedSession(e.target.value)}
                >
                  <option value="all">All Sessions</option>
                  {paperFilterOptions.sessions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="toggle-chip"
                aria-pressed={localHighOnly}
                onClick={() => setLocalHighOnly((v) => !v)}
              >
                High Weightage
              </button>

              <button
                type="button"
                className="toggle-chip"
                aria-pressed={localRepeatedOnly}
                onClick={() => setLocalRepeatedOnly((v) => !v)}
              >
                Repeated 2+
              </button>

              <button
                type="button"
                className="toggle-chip"
                aria-pressed={revisedOnly}
                onClick={() => setRevisedOnly((v) => !v)}
              >
                ✓ Revised ({courseRevisedCount}/{course.question_count})
              </button>
            </div>

            {inheritedGlobalQuery && (
              <div className="inherited-query-bar">
                <span>
                  Filtered by global search: <strong>&ldquo;{inheritedGlobalQuery}&rdquo;</strong>
                </span>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setInheritedQueryDismissed(true)}
                >
                  Clear question filter ×
                </button>
              </div>
            )}

            <div className="q-stream">
              {filteredQuestions.length === 0 ? (
                <div className="section-panel muted-text">
                  No extracted questions match this filter combination.
                </div>
              ) : (
                visibleQuestions.map((q) => {
                  const sourcePaper = paperById.get(q.paper_id);
                  const isRevised = revisedQuestionIds.has(q.question_id);
                  return (
                    <article
                      key={q.question_id}
                      className={`q-card ${isRevised ? "q-card--revised" : ""}`}
                      style={{ borderLeftColor: isRevised ? "var(--ok)" : "var(--line-strong)" }}
                    >
                      <div className="q-meta">
                        <div className="q-tags">
                          <span className="code-tag">{q.label}</span>
                          {q.year && (
                            <span className="soft-pill tabular">
                              {q.year} {q.session} · {q.exam_type}
                            </span>
                          )}
                          {q.unit_number !== null && (
                            <span className="soft-pill">
                              Unit {q.unit_number} · {q.weightage_tier}
                            </span>
                          )}
                          {q.repeat_count >= 2 && (
                            <span className="repeat-pill tabular">{q.repeat_count}× Repeated</span>
                          )}
                        </div>
                        <div className="q-card-actions">
                          {q.marks !== null && (
                            <span className="mono muted-text">{q.marks} Marks</span>
                          )}
                          <label className="revise-toggle">
                            <input
                              type="checkbox"
                              checked={isRevised}
                              onChange={() => onToggleRevised(q.question_id)}
                            />
                            <span>{isRevised ? "Revised" : "Mark revised"}</span>
                          </label>
                          {sourcePaper?.pdf_url && (
                            <button
                              type="button"
                              className="btn-ghost q-pdf-btn"
                              onClick={() => onOpenPdf(sourcePaper, q.page_number)}
                            >
                              PDF p.{q.page_number} ↗
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="q-prose">
                        <HighlightedText
                          text={q.text}
                          query={effectiveBankQuery}
                          enabled={useFallbackMark}
                        />
                      </p>
                      {q.topic && (
                        <div className="muted-text">
                          Topic:{" "}
                          <HighlightedText
                            text={q.topic}
                            query={effectiveBankQuery}
                            enabled={useFallbackMark}
                          />
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>

            {filteredQuestions.length > visibleQuestions.length && (
              <div className="pagination-bar">
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setBankLimit((n) => n + BANK_PAGE_SIZE)}
                >
                  Show{" "}
                  {Math.min(BANK_PAGE_SIZE, filteredQuestions.length - visibleQuestions.length)}{" "}
                  more ({filteredQuestions.length - visibleQuestions.length} left)
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setBankLimit(filteredQuestions.length)}
                >
                  Show all {filteredQuestions.length}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
