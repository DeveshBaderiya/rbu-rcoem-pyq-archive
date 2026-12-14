import type { SyllabusUnit, UnitStat } from "../lib/types";
import { HighlightedText } from "./HighlightedText";

interface SyllabusTabProps {
  courseName: string;
  syllabusUnits: SyllabusUnit[];
  unitStatByNumber: Map<number, UnitStat>;
  isLegacySyllabus: boolean;
  activeHighlightQuery: string;
  useFallbackMark: boolean;
  onSelectUnitForBank: (unitNumber: string) => void;
}

/** Syllabus unit breakdown cards with weightage pills and direct question-bank navigation. */
export function SyllabusTab({
  courseName,
  syllabusUnits,
  unitStatByNumber,
  isLegacySyllabus,
  activeHighlightQuery,
  useFallbackMark,
  onSelectUnitForBank,
}: SyllabusTabProps) {
  if (syllabusUnits.length === 0) {
    return (
      <div className="section-panel muted-text">
        No structured syllabus PDF matched {courseName}. Use <strong>Exam Prep</strong> or{" "}
        <strong>Question Papers</strong> to review exam patterns.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      {isLegacySyllabus && (
        <div className="section-panel legacy-syllabus-card">
          <span className="status-badge status-badge--warn">Legacy Syllabus</span>
          <span className="muted-text">
            Mapped to an earlier academic scheme and excluded from the active current-scheme
            syllabus filter.
          </span>
        </div>
      )}
      {syllabusUnits.map((unit) => {
        const stat = unitStatByNumber.get(unit.unit_number);
        return (
          <details key={unit.unit_number} className="syl-card" open={unit.unit_number <= 2}>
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
                  onClick={() => onSelectUnitForBank(String(unit.unit_number))}
                >
                  View Unit {unit.unit_number} Questions →
                </button>
              </div>
            </div>
          </details>
        );
      })}
    </div>
  );
}
