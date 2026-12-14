import { plural } from "../lib/config";
import type { CourseUnitWeightageResult } from "../lib/filters";
import type {
  CourseDetail,
  ExtractedQuestion,
  PaperRecord,
  RepeatedCluster,
  UnitStat,
} from "../lib/types";
import type { StudyTab } from "../lib/urlState";
import { HighlightedText } from "./HighlightedText";

interface ExamPrepTabProps {
  course: CourseDetail;
  weightage: CourseUnitWeightageResult;
  selectedYear: string;
  coveragePctRounded: string;
  isProxyWeightage: boolean;
  isLegacySyllabus: boolean;
  topUnit: UnitStat | null;
  peakYear: [number, number] | null;
  branchLabel: string;
  latestScopedPaper: PaperRecord | null;
  filteredClusters: RepeatedCluster[];
  visibleClusters: RepeatedCluster[];
  clusterPageSize: number;
  questionById: Map<string, ExtractedQuestion>;
  paperById: Map<string, PaperRecord>;
  activeHighlightQuery: string;
  useFallbackMark: boolean;
  onResetYear: () => void;
  onSelectUnitForBank: (unitNumber: string) => void;
  onOpenPapersTabAtFirst: () => void;
  onTabChange: (tab: StudyTab) => void;
  onOpenPdf: (paper: PaperRecord, initialPage?: number) => void;
  onShowMoreClusters: () => void;
  onShowAllClusters: () => void;
}

/** Unit weightage blueprint, study focus radar, and frequently repeated question clusters. */
export function ExamPrepTab({
  course,
  weightage,
  selectedYear,
  coveragePctRounded,
  isProxyWeightage,
  isLegacySyllabus,
  topUnit,
  peakYear,
  branchLabel,
  latestScopedPaper,
  filteredClusters,
  visibleClusters,
  clusterPageSize,
  questionById,
  paperById,
  activeHighlightQuery,
  useFallbackMark,
  onResetYear,
  onSelectUnitForBank,
  onOpenPapersTabAtFirst,
  onTabChange,
  onOpenPdf,
  onShowMoreClusters,
  onShowAllClusters,
}: ExamPrepTabProps) {
  return (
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
                  <button type="button" className="clear-btn" onClick={onResetYear}>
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
                  onClick={() => onSelectUnitForBank(String(u.unit_number))}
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
              <button type="button" className="cta-primary" onClick={onOpenPapersTabAtFirst}>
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
                onOpenPapersTabAtFirst();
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
            No multi-year repeat clusters match the current year selection. Check Question Papers or
            Question Bank.
          </div>
        ) : (
          <>
            <div className="q-stream">
              {visibleClusters.map((cluster) => (
                <article key={cluster.cluster_id} className="q-card">
                  <div className="q-meta">
                    <div className="q-tags">
                      <span className="repeat-pill tabular">Asked {cluster.repeat_count}×</span>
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
                <button type="button" className="pill-btn" onClick={onShowMoreClusters}>
                  Show {Math.min(clusterPageSize, filteredClusters.length - visibleClusters.length)}{" "}
                  more ({filteredClusters.length - visibleClusters.length} left)
                </button>
                <button type="button" className="btn-ghost" onClick={onShowAllClusters}>
                  Show all {filteredClusters.length}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
