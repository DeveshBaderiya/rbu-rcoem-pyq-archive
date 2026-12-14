import type { RefObject } from "react";
import { inlinePdfUrl, plural } from "../lib/config";
import { isOcrUnavailablePaper } from "../lib/filters";
import type { PaperRecord } from "../lib/types";
import { HighlightedText } from "./HighlightedText";

interface PapersTabProps {
  filteredPapers: PaperRecord[];
  activePaper: PaperRecord | null;
  examTypes: string[];
  sessions: string[];
  selectedExamType: string;
  selectedSession: string;
  activeHighlightQuery: string;
  useFallbackMark: boolean;
  ocrSheetRef: RefObject<HTMLElement | null>;
  onSelectExamType: (value: string) => void;
  onSelectSession: (value: string) => void;
  onSelectPaperIdx: (index: number) => void;
  onOpenPdf: (paper: PaperRecord, initialPage?: number) => void;
}

/** Course paper listing, session/exam-type filters, and side-by-side OCR text preview. */
export function PapersTab({
  filteredPapers,
  activePaper,
  examTypes,
  sessions,
  selectedExamType,
  selectedSession,
  activeHighlightQuery,
  useFallbackMark,
  ocrSheetRef,
  onSelectExamType,
  onSelectSession,
  onSelectPaperIdx,
  onOpenPdf,
}: PapersTabProps) {
  return (
    <>
      {(examTypes.length > 1 || sessions.length > 1) && (
        <div className="bank-toolbar" style={{ marginBottom: "-6px" }}>
          {examTypes.length > 1 && (
            <select
              aria-label="Filter papers by exam type"
              className="field-select"
              style={{ width: "auto", minWidth: "130px" }}
              value={selectedExamType}
              onChange={(e) => onSelectExamType(e.target.value)}
            >
              <option value="all">All Exam Types</option>
              {examTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>
          )}
          {sessions.length > 1 && (
            <select
              aria-label="Filter papers by exam session"
              className="field-select"
              style={{ width: "auto", minWidth: "130px" }}
              value={selectedSession}
              onChange={(e) => onSelectSession(e.target.value)}
            >
              <option value="all">All Sessions</option>
              {sessions.map((s) => (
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
                      {paper.course_code && <span className="code-tag">{paper.course_code}</span>}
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
                          onSelectPaperIdx(idx);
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
            <aside ref={ocrSheetRef} className="ocr-sheet" aria-label="OCR Exam Paper Preview">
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
                    activePaper.full_text_excerpt || "OCR text preview unavailable for this paper."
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
  );
}
