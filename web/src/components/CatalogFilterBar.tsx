import { formatProgramLabel } from "../lib/config";
import type { SortMode } from "../lib/urlState";

interface CatalogFilterBarProps {
  query: string;
  program: string;
  programs: string[];
  branch: string;
  branchOptions: string[];
  semester: string;
  semesterOptions: number[];
  year: string;
  years: number[];
  sortMode: SortMode;
  onlyPinned: boolean;
  pinnedCount: number;
  onlyWithSyllabus: boolean;
  onlyHighWeightage: boolean;
  onlyRepeated: boolean;
  studyDrawerOpen: boolean;
  mobileFiltersOpen: boolean;
  activeStudyFilterCount: number;
  activeMobileFilterCount: number;
  onProgramChange: (value: string) => void;
  onBranchChange: (value: string) => void;
  onSemesterChange: (value: string) => void;
  onYearChange: (value: string) => void;
  onSortModeChange: (value: SortMode) => void;
  onTogglePinned: () => void;
  onToggleWithSyllabus: () => void;
  onToggleHighWeightage: () => void;
  onToggleRepeated: () => void;
  onToggleStudyDrawer: () => void;
  onToggleMobileFilters: () => void;
  onResetAll: () => void;
}

/** Catalog facet controls and expandable study-filter drawer. */
export function CatalogFilterBar({
  query,
  program,
  programs,
  branch,
  branchOptions,
  semester,
  semesterOptions,
  year,
  years,
  sortMode,
  onlyPinned,
  pinnedCount,
  onlyWithSyllabus,
  onlyHighWeightage,
  onlyRepeated,
  studyDrawerOpen,
  mobileFiltersOpen,
  activeStudyFilterCount,
  activeMobileFilterCount,
  onProgramChange,
  onBranchChange,
  onSemesterChange,
  onYearChange,
  onSortModeChange,
  onTogglePinned,
  onToggleWithSyllabus,
  onToggleHighWeightage,
  onToggleRepeated,
  onToggleStudyDrawer,
  onToggleMobileFilters,
  onResetAll,
}: CatalogFilterBarProps) {
  return (
    <nav className="filter-bar" aria-label="Catalog filters">
      <div className="mobile-filter-toggle-row">
        <button
          type="button"
          className="pill-btn"
          aria-expanded={mobileFiltersOpen}
          aria-controls="catalog-filter-controls"
          onClick={onToggleMobileFilters}
        >
          <span>Filters{activeMobileFilterCount > 0 ? ` (${activeMobileFilterCount})` : ""}</span>
          <span aria-hidden="true">{mobileFiltersOpen ? "▴" : "▾"}</span>
        </button>
        <button
          type="button"
          className="toggle-chip"
          aria-pressed={onlyPinned}
          onClick={onTogglePinned}
        >
          ★ My Semester ({pinnedCount})
        </button>
        {activeMobileFilterCount > 0 && (
          <button type="button" className="clear-btn" onClick={onResetAll}>
            Reset
          </button>
        )}
      </div>

      <div
        id="catalog-filter-controls"
        className={`filter-inner ${mobileFiltersOpen ? "is-mobile-open" : ""}`}
      >
        <div className="field-group">
          <label htmlFor="filter-program" className="field-label">
            Program
          </label>
          <select
            id="filter-program"
            className="field-select"
            value={program}
            onChange={(e) => onProgramChange(e.target.value)}
          >
            <option value="all">All Programs</option>
            {programs.map((p) => (
              <option key={p} value={p}>
                {formatProgramLabel(p)}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="filter-branch" className="field-label">
            <span>Branch / Specialization</span>
            <span className="muted-text">{branchOptions.length}</span>
          </label>
          <select
            id="filter-branch"
            className="field-select"
            value={branch}
            onChange={(e) => onBranchChange(e.target.value)}
          >
            <option value="all">All Branches ({branchOptions.length})</option>
            {branchOptions.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="filter-semester" className="field-label">
            Semester
          </label>
          <select
            id="filter-semester"
            className="field-select"
            value={semester}
            onChange={(e) => onSemesterChange(e.target.value)}
          >
            <option value="all">All Semesters</option>
            {semesterOptions.map((s) => (
              <option key={s} value={String(s)}>
                Sem {s}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="filter-sort" className="field-label">
            Sort Order
          </label>
          <select
            id="filter-sort"
            className="field-select"
            value={sortMode}
            onChange={(e) => onSortModeChange(e.target.value as SortMode)}
          >
            {query.trim().length >= 2 && <option value="relevance">Best Relevance</option>}
            <option value="papers">Most Papers</option>
            <option value="repeats">Most Repeated</option>
            <option value="recent">Latest Year First</option>
            <option value="az">Course Name A → Z</option>
          </select>
        </div>

        <div className="filter-actions-cell">
          <button
            type="button"
            className="pill-btn"
            style={{ height: "35px" }}
            aria-expanded={studyDrawerOpen}
            onClick={onToggleStudyDrawer}
          >
            <span>Study Filters</span>
            {activeStudyFilterCount > 0 && (
              <span className="mono" style={{ color: "var(--accent)" }}>
                ({activeStudyFilterCount})
              </span>
            )}
          </button>
        </div>
      </div>

      {(studyDrawerOpen || (mobileFiltersOpen && activeStudyFilterCount > 0)) && (
        <div className="study-drawer">
          <select
            aria-label="Filter by exam year"
            className="field-select"
            style={{ width: "auto", minWidth: "120px" }}
            value={year}
            onChange={(e) => onYearChange(e.target.value)}
          >
            <option value="all">All Years</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={onlyPinned}
            onClick={onTogglePinned}
          >
            ★ My Semester ({pinnedCount})
          </button>
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={onlyWithSyllabus}
            onClick={onToggleWithSyllabus}
          >
            ✓ Has Syllabus Mapped
          </button>
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={onlyHighWeightage}
            onClick={onToggleHighWeightage}
          >
            ★ High Weightage Units
          </button>
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={onlyRepeated}
            onClick={onToggleRepeated}
          >
            ↻ Repeated Questions (2+ Yrs)
          </button>
          <button
            type="button"
            className="clear-btn"
            style={{ marginLeft: "auto" }}
            onClick={onResetAll}
          >
            Reset all filters
          </button>
        </div>
      )}
    </nav>
  );
}
