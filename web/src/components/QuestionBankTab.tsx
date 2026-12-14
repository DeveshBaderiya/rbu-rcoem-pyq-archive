import type { CourseUnitWeightageResult } from "../lib/filters";
import type { ExtractedQuestion, PaperRecord } from "../lib/types";
import { HighlightedText } from "./HighlightedText";

interface QuestionBankTabProps {
  totalQuestionCount: number;
  weightage: CourseUnitWeightageResult;
  allTopics: string[];
  examTypes: string[];
  sessions: string[];
  bankQuery: string;
  inheritedGlobalQuery: string;
  effectiveBankQuery: string;
  useFallbackMark: boolean;
  selectedUnit: string;
  selectedTopic: string;
  selectedExamType: string;
  selectedSession: string;
  localHighOnly: boolean;
  localRepeatedOnly: boolean;
  revisedOnly: boolean;
  courseRevisedCount: number;
  revisedQuestionIds: ReadonlySet<string>;
  filteredQuestions: ExtractedQuestion[];
  visibleQuestions: ExtractedQuestion[];
  bankPageSize: number;
  paperById: Map<string, PaperRecord>;
  onBankQueryChange: (value: string) => void;
  onDismissInheritedQuery: () => void;
  onUnitChange: (unit: string) => void;
  onTopicChange: (topic: string) => void;
  onExamTypeChange: (examType: string) => void;
  onSessionChange: (session: string) => void;
  onToggleHighOnly: () => void;
  onToggleRepeatedOnly: () => void;
  onToggleRevisedOnly: () => void;
  onToggleRevised: (questionId: string) => void;
  onOpenPdf: (paper: PaperRecord, initialPage?: number) => void;
  onShowMoreQuestions: () => void;
  onShowAllQuestions: () => void;
}

/** Searchable, multi-faceted extracted question bank with revision tracking. */
export function QuestionBankTab({
  totalQuestionCount,
  weightage,
  allTopics,
  examTypes,
  sessions,
  bankQuery,
  inheritedGlobalQuery,
  effectiveBankQuery,
  useFallbackMark,
  selectedUnit,
  selectedTopic,
  selectedExamType,
  selectedSession,
  localHighOnly,
  localRepeatedOnly,
  revisedOnly,
  courseRevisedCount,
  revisedQuestionIds,
  filteredQuestions,
  visibleQuestions,
  bankPageSize,
  paperById,
  onBankQueryChange,
  onDismissInheritedQuery,
  onUnitChange,
  onTopicChange,
  onExamTypeChange,
  onSessionChange,
  onToggleHighOnly,
  onToggleRepeatedOnly,
  onToggleRevisedOnly,
  onToggleRevised,
  onOpenPdf,
  onShowMoreQuestions,
  onShowAllQuestions,
}: QuestionBankTabProps) {
  return (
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
          onChange={(e) => onBankQueryChange(e.target.value)}
          placeholder={`Filter ${totalQuestionCount.toLocaleString()} extracted questions...`}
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
            onChange={(e) => onTopicChange(e.target.value)}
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
          onChange={(e) => onExamTypeChange(e.target.value)}
        >
          <option value="all">All Exams</option>
          {examTypes.map((et) => (
            <option key={et} value={et}>
              {et}
            </option>
          ))}
        </select>

        {sessions.length > 1 && (
          <select
            aria-label="Filter by exam session"
            className="field-select"
            style={{ width: "auto", minWidth: "125px" }}
            value={selectedSession}
            onChange={(e) => onSessionChange(e.target.value)}
          >
            <option value="all">All Sessions</option>
            {sessions.map((s) => (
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
          onClick={onToggleHighOnly}
        >
          High Weightage
        </button>

        <button
          type="button"
          className="toggle-chip"
          aria-pressed={localRepeatedOnly}
          onClick={onToggleRepeatedOnly}
        >
          Repeated 2+
        </button>

        <button
          type="button"
          className="toggle-chip"
          aria-pressed={revisedOnly}
          onClick={onToggleRevisedOnly}
        >
          ✓ Revised ({courseRevisedCount}/{totalQuestionCount})
        </button>
      </div>

      {inheritedGlobalQuery && (
        <div className="inherited-query-bar">
          <span>
            Filtered by global search: <strong>&ldquo;{inheritedGlobalQuery}&rdquo;</strong>
          </span>
          <button type="button" className="btn-ghost" onClick={onDismissInheritedQuery}>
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
                    {q.marks !== null && <span className="mono muted-text">{q.marks} Marks</span>}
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
          <button type="button" className="pill-btn" onClick={onShowMoreQuestions}>
            Show {Math.min(bankPageSize, filteredQuestions.length - visibleQuestions.length)} more (
            {filteredQuestions.length - visibleQuestions.length} left)
          </button>
          <button type="button" className="btn-ghost" onClick={onShowAllQuestions}>
            Show all {filteredQuestions.length}
          </button>
        </div>
      )}
    </>
  );
}
