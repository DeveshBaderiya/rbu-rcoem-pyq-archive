import type { MutableRefObject } from "react";
import { formatProgramLabel, plural } from "../lib/config";
import { formatCourseBranchLabel, parsePagefindExcerpt } from "../lib/filters";
import type { PagefindHit } from "../lib/pagefind";
import type { CatalogCourseSummary, CourseDetail } from "../lib/types";

interface CourseSidebarProps {
  activeSummary: CatalogCourseSummary | CourseDetail | null;
  totalCatalogCourses: number | null;
  filteredCount: number;
  visibleCourses: CatalogCourseSummary[];
  remainingCoursesCount: number;
  windowStep: number;
  query: string;
  pagefindTotalCount: number;
  pagefindHitMap: Map<string, PagefindHit>;
  selectedCourseId: string;
  pinnedCourseIds: ReadonlySet<string>;
  onlyPinned: boolean;
  mobileRailOpen: boolean;
  optionRefs: MutableRefObject<Map<string, HTMLButtonElement | null>>;
  onToggleMobileRail: () => void;
  onSelectCourse: (courseId: string) => void;
  onShowMoreCourses: () => void;
  onResetFilters: () => void;
}

/** Mobile course-switcher header and windowed course listbox sidebar. */
export function CourseSidebar({
  activeSummary,
  totalCatalogCourses,
  filteredCount,
  visibleCourses,
  remainingCoursesCount,
  windowStep,
  query,
  pagefindTotalCount,
  pagefindHitMap,
  selectedCourseId,
  pinnedCourseIds,
  onlyPinned,
  mobileRailOpen,
  optionRefs,
  onToggleMobileRail,
  onSelectCourse,
  onShowMoreCourses,
  onResetFilters,
}: CourseSidebarProps) {
  return (
    <>
      <div className="mobile-switcher-bar">
        <div className="mobile-switcher-info">
          <span className="mobile-switcher-sub">
            {activeSummary
              ? `${formatProgramLabel(activeSummary.program)} · ${formatCourseBranchLabel(activeSummary, "General")}`
              : "Select subject"}
          </span>
          <span className="mobile-switcher-title">
            {activeSummary?.course_name || "Browse Courses"}
          </span>
        </div>
        <button
          type="button"
          className="pill-btn"
          aria-expanded={mobileRailOpen}
          aria-controls="course-rail"
          onClick={onToggleMobileRail}
        >
          <span>Courses ({filteredCount})</span>
          <span aria-hidden="true">{mobileRailOpen ? "▴" : "▾"}</span>
        </button>
      </div>

      <aside
        id="course-rail"
        className={`course-rail ${mobileRailOpen ? "is-mobile-open" : ""}`}
        aria-label="Matching courses"
      >
        <div className="rail-head" aria-live="polite">
          <span>
            <strong className="tabular">Showing {filteredCount}</strong> of{" "}
            {totalCatalogCourses !== null ? totalCatalogCourses.toLocaleString() : "…"}
            {query.trim().length >= 2 && pagefindTotalCount > filteredCount
              ? ` (${pagefindTotalCount} index hits)`
              : ""}
          </span>
          <span className="mono">↑ ↓</span>
        </div>
        <ul
          className="course-list"
          role="listbox"
          aria-label="Courses"
          aria-activedescendant={selectedCourseId ? `course-opt-${selectedCourseId}` : undefined}
        >
          {filteredCount === 0 ? (
            <li role="none" style={{ padding: "22px 12px", textAlign: "center" }}>
              <div className="muted-text">
                {onlyPinned && pinnedCourseIds.size === 0
                  ? "No courses pinned yet. Open any subject and click Pin to build My Semester."
                  : "No subjects match those filters."}
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ marginTop: "10px" }}
                onClick={onResetFilters}
              >
                Reset filters
              </button>
            </li>
          ) : (
            <>
              {visibleCourses.map((c) => {
                const active = selectedCourseId === c.course_id;
                const isPinned = pinnedCourseIds.has(c.course_id);
                const pfHit =
                  query.trim().length >= 2 ? pagefindHitMap.get(c.course_id) : undefined;
                const excerptSegs = pfHit?.excerpt ? parsePagefindExcerpt(pfHit.excerpt) : [];
                return (
                  <li key={c.course_id} role="none">
                    <button
                      ref={(el) => {
                        optionRefs.current.set(c.course_id, el);
                      }}
                      id={`course-opt-${c.course_id}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`course-item-btn ${active ? "is-active" : ""}`}
                      onClick={() => onSelectCourse(c.course_id)}
                    >
                      <span className="course-item-title">
                        {isPinned && (
                          <span className="course-pin-star" aria-label="Pinned">
                            ★{" "}
                          </span>
                        )}
                        {c.course_name}
                      </span>
                      <span className="course-item-meta">
                        {c.course_codes[0] && <span className="code-tag">{c.course_codes[0]}</span>}
                        {c.course_codes.length > 1 && (
                          <span className="tabular">+{c.course_codes.length - 1}</span>
                        )}
                        <span>·</span>
                        <span>{formatCourseBranchLabel(c)}</span>
                        <span>·</span>
                        <span className="tabular">{plural(c.paper_count, "paper")}</span>
                      </span>
                      {pfHit && (
                        <div className="course-hit-wrap">
                          <span className="qhit-pill">Match</span>
                          {excerptSegs.length > 0 && (
                            <span className="course-excerpt">
                              {excerptSegs.map((seg, i) =>
                                seg.mark ? (
                                  <mark key={i}>{seg.text}</mark>
                                ) : (
                                  <span key={i}>{seg.text}</span>
                                )
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
              {remainingCoursesCount > 0 && (
                <li role="none" className="course-list-more">
                  <button
                    type="button"
                    className="pill-btn course-more-btn"
                    onClick={onShowMoreCourses}
                  >
                    Show {Math.min(windowStep, remainingCoursesCount)} more (
                    {remainingCoursesCount.toLocaleString()} remaining)
                  </button>
                </li>
              )}
            </>
          )}
        </ul>
      </aside>
    </>
  );
}
