import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CourseDetailView } from "./components/CourseDetailView";
import { PdfViewerDialog } from "./components/PdfViewerDialog";
import { StarRepoButton, StarRepoPopup } from "./components/StarRepoPopup";
import { StatusBanner } from "./components/StatusBanner";
import { ThemeToggle } from "./components/ThemeToggle";
import { REPO_URL, dataUrl, formatProgramLabel, plural } from "./lib/config";
import {
  filterAndSortCourses,
  formatCourseBranchLabel,
  isLegacyCourse,
  parsePagefindExcerpt,
  rehydrateCourseDetail,
} from "./lib/filters";
import { searchPagefind, type PagefindHit } from "./lib/pagefind";
import {
  loadPinnedCourses,
  loadRevisedQuestions,
  markPositiveEngagement,
  togglePinnedCourse,
  toggleRevisedQuestion,
} from "./lib/studyStorage";
import type { CatalogIndex, CourseDetail, PaperRecord } from "./lib/types";
import {
  buildShareUrl,
  buildUrlSearch,
  parseUrlState,
  type SortMode,
  type StudyTab,
  type UrlAppState,
} from "./lib/urlState";

const COMPACT_MQ = "(max-width: 1040px)";
const COURSE_LIST_WINDOW_SIZE = 80;

export function App() {
  const initialUrl = useMemo(
    () =>
      typeof window !== "undefined" ? parseUrlState(window.location.search) : parseUrlState(""),
    []
  );

  const [catalog, setCatalog] = useState<CatalogIndex | null>(null);
  const [loadError, setLoadError] = useState<string>("");

  const [query, setQuery] = useState<string>(initialUrl.query);
  const [pagefindHits, setPagefindHits] = useState<PagefindHit[] | null>(null);
  const [pagefindTotalCount, setPagefindTotalCount] = useState<number>(0);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [resolvedSearchQuery, setResolvedSearchQuery] = useState<string>("");

  const [program, setProgram] = useState<string>(initialUrl.program);
  const [branch, setBranch] = useState<string>(initialUrl.branch);
  const [semester, setSemester] = useState<string>(initialUrl.semester);
  const [year, setYear] = useState<string>(initialUrl.year);
  const [sortMode, setSortMode] = useState<SortMode>(
    initialUrl.sortMode ?? (initialUrl.query.trim().length >= 2 ? "relevance" : "papers")
  );
  const [onlyHighWeightage, setOnlyHighWeightage] = useState<boolean>(
    Boolean(initialUrl.onlyHighWeightage)
  );
  const [onlyRepeated, setOnlyRepeated] = useState<boolean>(Boolean(initialUrl.onlyRepeated));
  const [onlyWithSyllabus, setOnlyWithSyllabus] = useState<boolean>(
    Boolean(initialUrl.onlyWithSyllabus)
  );
  const [onlyPinned, setOnlyPinned] = useState<boolean>(Boolean(initialUrl.onlyPinned));

  const [studyDrawerOpen, setStudyDrawerOpen] = useState<boolean>(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState<boolean>(false);
  const [mobileRailOpen, setMobileRailOpen] = useState<boolean>(false);

  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialUrl.courseId);
  const [activeTab, setActiveTab] = useState<StudyTab>(initialUrl.tab);
  const [selectedUnit, setSelectedUnit] = useState<string>(initialUrl.unit);

  const [courseDetail, setCourseDetail] = useState<CourseDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [activePdfPaper, setActivePdfPaper] = useState<PaperRecord | null>(null);
  const [activePdfPage, setActivePdfPage] = useState<number>(1);

  const [pinnedCourseIds, setPinnedCourseIds] = useState<Set<string>>(loadPinnedCourses);
  const [revisedQuestionIds, setRevisedQuestionIds] = useState<Set<string>>(loadRevisedQuestions);
  const [courseWindowLimit, setCourseWindowLimit] = useState<number>(COURSE_LIST_WINDOW_SIZE);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const courseCacheRef = useRef<Map<string, CourseDetail>>(new Map());
  const optionRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const searchSeqRef = useRef<number>(0);
  const skipNextHistoryPushRef = useRef<boolean>(false);
  const prevNavKeyRef = useRef<string>(`${initialUrl.courseId}::${initialUrl.tab}`);
  const initialCourseFromUrlRef = useRef<string>(initialUrl.courseId);
  const initialAutoSelectRef = useRef<boolean>(false);
  const courseViewCountRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    fetch(dataUrl("data/catalog.json"))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<CatalogIndex>;
      })
      .then((data) => {
        if (!active) return;
        setCatalog(data);
        if (data.courses.length === 0) return;

        const requestedId = initialCourseFromUrlRef.current;
        if (requestedId && data.courses.some((c) => c.course_id === requestedId)) {
          setSelectedCourseId(requestedId);
          return;
        }

        const isCompact = typeof window !== "undefined" && window.matchMedia(COMPACT_MQ).matches;
        if (!isCompact) {
          const sortedFirst = [...data.courses].sort((a, b) => b.paper_count - a.paper_count)[0];
          initialAutoSelectRef.current = true;
          setSelectedCourseId(sortedFirst.course_id);
        }
      })
      .catch((err) => {
        if (active) setLoadError(String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const seq = ++searchSeqRef.current;
    if (trimmed.length < 2) {
      setPagefindHits(null);
      setPagefindTotalCount(0);
      setIsSearching(false);
      setResolvedSearchQuery("");
      return;
    }

    setIsSearching(true);
    const timer = window.setTimeout(() => {
      void searchPagefind(trimmed, { program, branch, semester }).then((res) => {
        if (seq !== searchSeqRef.current) return;
        setPagefindHits(res?.hits ?? null);
        setPagefindTotalCount(res?.totalCount ?? 0);
        setResolvedSearchQuery(trimmed);
        setIsSearching(false);
      });
    }, 180);

    return () => window.clearTimeout(timer);
  }, [query, program, branch, semester]);

  useEffect(() => {
    if (!selectedCourseId) {
      setCourseDetail(null);
      setLoadingDetail(false);
      if (catalog) {
        document.title = "RBU & RCOEM PYQ Archive — Searchable Exam Papers & Syllabus Insights";
      }
      return;
    }

    const cached = courseCacheRef.current.get(selectedCourseId);
    if (cached) {
      setCourseDetail(cached);
      setLoadingDetail(false);
      document.title = `${cached.course_name} | RBU & RCOEM PYQ Archive`;
      return;
    }

    const controller = new AbortController();
    let active = true;
    setLoadingDetail(true);

    fetch(dataUrl(`data/courses/${selectedCourseId}.json`), { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<CourseDetail>;
      })
      .then((raw) => {
        if (!active) return;
        const detail = rehydrateCourseDetail(raw);
        courseCacheRef.current.set(selectedCourseId, detail);
        setCourseDetail(detail);
        document.title = `${detail.course_name} | RBU & RCOEM PYQ Archive`;
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return;
        setCourseDetail(null);
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedCourseId, catalog]);

  // Sync state <-> URL query params
  const currentUrlState: UrlAppState = useMemo(
    () => ({
      courseId: selectedCourseId,
      tab: activeTab,
      program,
      branch,
      semester,
      year,
      query,
      unit: selectedUnit,
      sortMode,
      onlyHighWeightage,
      onlyRepeated,
      onlyWithSyllabus,
      onlyPinned,
    }),
    [
      selectedCourseId,
      activeTab,
      program,
      branch,
      semester,
      year,
      query,
      selectedUnit,
      sortMode,
      onlyHighWeightage,
      onlyRepeated,
      onlyWithSyllabus,
      onlyPinned,
    ]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const parsed = parseUrlState(window.location.search);
      skipNextHistoryPushRef.current = true;
      setSelectedCourseId(parsed.courseId);
      setActiveTab(parsed.tab);
      setProgram(parsed.program);
      setBranch(parsed.branch);
      setSemester(parsed.semester);
      setYear(parsed.year);
      setQuery(parsed.query);
      setSelectedUnit(parsed.unit);
      setSortMode(parsed.sortMode ?? (parsed.query.trim().length >= 2 ? "relevance" : "papers"));
      setOnlyHighWeightage(Boolean(parsed.onlyHighWeightage));
      setOnlyRepeated(Boolean(parsed.onlyRepeated));
      setOnlyWithSyllabus(Boolean(parsed.onlyWithSyllabus));
      setOnlyPinned(Boolean(parsed.onlyPinned));
      prevNavKeyRef.current = `${parsed.courseId}::${parsed.tab}`;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (skipNextHistoryPushRef.current) {
      skipNextHistoryPushRef.current = false;
      return;
    }
    const nextSearch = buildUrlSearch(currentUrlState);
    const navKey = `${selectedCourseId}::${activeTab}`;
    const prevNavKey = prevNavKeyRef.current;
    prevNavKeyRef.current = navKey;

    if (nextSearch === window.location.search) return;

    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    const wasAutoSelect = initialAutoSelectRef.current;
    initialAutoSelectRef.current = false;
    const isNavChange = !wasAutoSelect && navKey !== prevNavKey;
    if (isNavChange) {
      window.history.pushState(null, "", nextUrl);
    } else {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [currentUrlState, selectedCourseId, activeTab]);

  const branchOptions = useMemo(() => {
    if (!catalog) return [];
    if (program === "all") return [...catalog.facets.branches].sort((a, b) => a.localeCompare(b));
    const set = new Set<string>();
    for (const c of catalog.courses) {
      if (c.program === program) {
        c.branches.forEach((b) => set.add(b));
        if (isLegacyCourse(c)) set.add("Legacy");
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalog, program]);

  const semesterOptions = useMemo(() => {
    if (!catalog) return [];
    if (program === "all") return [...catalog.facets.semesters].sort((a, b) => a - b);
    const set = new Set<number>();
    for (const c of catalog.courses) {
      if (c.program === program) {
        c.semesters.forEach((s) => set.add(s));
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [catalog, program]);

  const pagefindHitMap = useMemo(() => {
    const map = new Map<string, PagefindHit>();
    if (!pagefindHits) return map;
    for (const hit of pagefindHits) {
      if (!map.has(hit.courseId)) map.set(hit.courseId, hit);
    }
    return map;
  }, [pagefindHits]);

  const filteredCourses = useMemo(() => {
    if (!catalog) return [];
    return filterAndSortCourses({
      courses: catalog.courses,
      query,
      program,
      branch,
      semester,
      year,
      onlyWithSyllabus,
      onlyHighWeightage,
      onlyRepeated,
      onlyPinned,
      pinnedIds: pinnedCourseIds,
      pagefindHits,
      sortMode,
    });
  }, [
    catalog,
    query,
    program,
    branch,
    semester,
    year,
    onlyWithSyllabus,
    onlyHighWeightage,
    onlyRepeated,
    onlyPinned,
    pinnedCourseIds,
    pagefindHits,
    sortMode,
  ]);

  const searchPending =
    query.trim().length >= 2 && (isSearching || resolvedSearchQuery !== query.trim());

  useEffect(() => {
    setCourseWindowLimit(COURSE_LIST_WINDOW_SIZE);
  }, [
    query,
    program,
    branch,
    semester,
    year,
    onlyHighWeightage,
    onlyRepeated,
    onlyWithSyllabus,
    onlyPinned,
    sortMode,
  ]);

  const selectedCourseIndex = useMemo(
    () =>
      selectedCourseId ? filteredCourses.findIndex((c) => c.course_id === selectedCourseId) : -1,
    [filteredCourses, selectedCourseId]
  );

  const effectiveCourseLimit =
    selectedCourseIndex >= courseWindowLimit
      ? Math.ceil((selectedCourseIndex + 1) / COURSE_LIST_WINDOW_SIZE) * COURSE_LIST_WINDOW_SIZE
      : courseWindowLimit;

  const visibleCourses = useMemo(
    () => filteredCourses.slice(0, effectiveCourseLimit),
    [filteredCourses, effectiveCourseLimit]
  );

  const remainingCoursesCount = Math.max(0, filteredCourses.length - visibleCourses.length);

  const selectCourse = useCallback((courseId: string, resetTab = false) => {
    setSelectedCourseId((prev) => {
      if (prev && prev !== courseId) {
        courseViewCountRef.current += 1;
        if (courseViewCountRef.current >= 1) {
          markPositiveEngagement();
        }
      }
      return courseId;
    });
    setSelectedUnit("all");
    if (resetTab) setActiveTab("prep");
  }, []);

  // Keep selected course valid when filters narrow results (never hijack during Pagefind search or mobile cold-start prompt)
  useEffect(() => {
    if (!catalog || searchPending) return;
    if (!selectedCourseId) return;
    if (
      filteredCourses.length > 0 &&
      !filteredCourses.some((c) => c.course_id === selectedCourseId)
    ) {
      if (
        initialCourseFromUrlRef.current === selectedCourseId &&
        catalog.courses.some((c) => c.course_id === selectedCourseId)
      ) {
        return;
      }
      setSelectedCourseId(filteredCourses[0].course_id);
      setSelectedUnit("all");
    }
  }, [catalog, filteredCourses, selectedCourseId, searchPending]);

  // Clear initial URL course guard once user changes filters/course manually
  const clearInitialCourseGuard = useCallback(() => {
    initialCourseFromUrlRef.current = "";
  }, []);

  const handleQueryChange = useCallback(
    (next: string) => {
      clearInitialCourseGuard();
      setQuery(next);
      const nextLen = next.trim().length;
      if (nextLen >= 2 && sortMode === "papers") {
        setSortMode("relevance");
      } else if (nextLen < 2 && sortMode === "relevance") {
        setSortMode("papers");
      }
    },
    [clearInitialCourseGuard, sortMode]
  );

  const handleProgramChange = useCallback(
    (nextProg: string) => {
      clearInitialCourseGuard();
      setProgram(nextProg);
      if (!catalog || nextProg === "all") return;
      const nextBranches = new Set<string>();
      const nextSems = new Set<number>();
      for (const c of catalog.courses) {
        if (c.program === nextProg) {
          c.branches.forEach((b) => nextBranches.add(b));
          if (isLegacyCourse(c)) nextBranches.add("Legacy");
          c.semesters.forEach((s) => nextSems.add(s));
        }
      }
      if (branch !== "all" && !nextBranches.has(branch)) setBranch("all");
      if (semester !== "all" && !nextSems.has(Number(semester))) setSemester("all");
    },
    [catalog, branch, semester, clearInitialCourseGuard]
  );

  const resetAllFilters = useCallback(() => {
    clearInitialCourseGuard();
    setQuery("");
    setProgram("all");
    setBranch("all");
    setSemester("all");
    setYear("all");
    setOnlyHighWeightage(false);
    setOnlyRepeated(false);
    setOnlyWithSyllabus(false);
    setOnlyPinned(false);
    if (sortMode === "relevance") setSortMode("papers");
  }, [clearInitialCourseGuard, sortMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === "/" && !inInput && !activePdfPaper) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (target === searchInputRef.current) {
          if (query) {
            e.preventDefault();
            handleQueryChange("");
          } else {
            searchInputRef.current?.blur();
          }
          return;
        }
        if (mobileRailOpen) {
          setMobileRailOpen(false);
          return;
        }
      }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !inInput && !activePdfPaper) {
        if (filteredCourses.length === 0) return;
        const idx = filteredCourses.findIndex((c) => c.course_id === selectedCourseId);
        const nextIdx =
          idx === -1
            ? 0
            : e.key === "ArrowDown"
              ? Math.min(filteredCourses.length - 1, idx + 1)
              : Math.max(0, idx - 1);
        const nextCourse = filteredCourses[nextIdx];
        if (nextCourse && nextCourse.course_id !== selectedCourseId) {
          e.preventDefault();
          clearInitialCourseGuard();
          selectCourse(nextCourse.course_id);
          window.requestAnimationFrame(() => {
            optionRefs.current.get(nextCourse.course_id)?.scrollIntoView({ block: "nearest" });
          });
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    filteredCourses,
    selectedCourseId,
    activePdfPaper,
    query,
    mobileRailOpen,
    handleQueryChange,
    clearInitialCourseGuard,
    selectCourse,
  ]);

  const handleOpenPdf = useCallback((paper: PaperRecord, initialPage = 1) => {
    markPositiveEngagement();
    setActivePdfPaper(paper);
    setActivePdfPage(initialPage);
  }, []);

  const handleShareLink = useCallback(async () => {
    if (typeof window === "undefined") return false;
    const url = buildShareUrl(window.location.href, currentUrlState);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      window.history.replaceState(null, "", url);
      return true;
    } catch {
      return false;
    }
  }, [currentUrlState]);

  const activeSummary = useMemo(() => {
    if (courseDetail) return courseDetail;
    return filteredCourses.find((c) => c.course_id === selectedCourseId) ?? null;
  }, [courseDetail, filteredCourses, selectedCourseId]);

  const popularCourses = useMemo(() => {
    if (!catalog) return [];
    const pinned = catalog.courses.filter((c) => pinnedCourseIds.has(c.course_id));
    if (pinned.length >= 4) return pinned.slice(0, 6);
    const seen = new Set(pinned.map((c) => c.course_id));
    const top = [...catalog.courses]
      .filter((c) => !seen.has(c.course_id))
      .sort((a, b) => b.paper_count - a.paper_count)
      .slice(0, 6 - pinned.length);
    return [...pinned, ...top];
  }, [catalog, pinnedCourseIds]);

  const activeStudyFilterCount =
    (year !== "all" ? 1 : 0) +
    (onlyHighWeightage ? 1 : 0) +
    (onlyRepeated ? 1 : 0) +
    (onlyWithSyllabus ? 1 : 0) +
    (onlyPinned ? 1 : 0);

  const activeMobileFilterCount =
    (program !== "all" ? 1 : 0) +
    (branch !== "all" ? 1 : 0) +
    (semester !== "all" ? 1 : 0) +
    activeStudyFilterCount;

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg width="34" height="34" viewBox="0 0 64 64" fill="none">
                <defs>
                  <linearGradient
                    id="brandGrad"
                    x1="6"
                    y1="6"
                    x2="58"
                    y2="58"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#5b8cff" />
                    <stop offset="100%" stopColor="#7c3aed" />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#brandGrad)" />
                <path
                  d="M17 45.5V19.5A5.5 5.5 0 0 1 22.5 14H45a2 2 0 0 1 2 2v32a2 2 0 0 1-2 2H22.5a5.5 5.5 0 0 1-5.5-4.5Zm0 0A4.5 4.5 0 0 1 21.5 41H47"
                  stroke="#ffffff"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M25 22h14M25 29h10"
                  stroke="#e2e8f0"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <circle cx="48" cy="16" r="6" fill="#34d399" stroke="#0f172a" strokeWidth="2.2" />
              </svg>
            </div>
            <div style={{ minWidth: 0 }}>
              <h1 className="brand-title">RBU &amp; RCOEM PYQ Archive</h1>
              <p className="brand-sub tabular">
                {catalog
                  ? `${catalog.total_courses.toLocaleString()} courses · ${catalog.total_papers.toLocaleString()} papers · ${catalog.total_questions.toLocaleString()} questions`
                  : "Loading archive index..."}
              </p>
            </div>
          </div>

          <search className="search-wrap" role="search">
            <span className="search-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </span>
            <label htmlFor="global-search" className="sr-only">
              Search courses, codes, or exam questions
            </label>
            <input
              ref={searchInputRef}
              id="global-search"
              className="search-input"
              type="search"
              aria-keyshortcuts="/ Control+k Meta+k"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search courses, codes, or questions..."
            />
            <div className="search-kbd">
              {isSearching && (
                <span className="muted-text" aria-live="polite" style={{ fontSize: "11px" }}>
                  Searching…
                </span>
              )}
              {query.trim() && (
                <button
                  type="button"
                  className="clear-btn"
                  aria-label="Clear search"
                  onClick={() => {
                    handleQueryChange("");
                    searchInputRef.current?.focus();
                  }}
                >
                  Clear
                </button>
              )}
              <span className="kbd-chip">/</span>
            </div>
          </search>

          <div className="topbar-actions">
            <StarRepoButton />
            <StatusBanner />
            <ThemeToggle />
          </div>
        </div>

        <nav className="filter-bar" aria-label="Catalog filters">
          <div className="mobile-filter-toggle-row">
            <button
              type="button"
              className="pill-btn"
              aria-expanded={mobileFiltersOpen}
              aria-controls="catalog-filter-controls"
              onClick={() => setMobileFiltersOpen((v) => !v)}
            >
              <span>
                Filters{activeMobileFilterCount > 0 ? ` (${activeMobileFilterCount})` : ""}
              </span>
              <span aria-hidden="true">{mobileFiltersOpen ? "▴" : "▾"}</span>
            </button>
            <button
              type="button"
              className="toggle-chip"
              aria-pressed={onlyPinned}
              onClick={() => {
                clearInitialCourseGuard();
                setOnlyPinned((v) => !v);
              }}
            >
              ★ My Semester ({pinnedCourseIds.size})
            </button>
            {activeMobileFilterCount > 0 && (
              <button type="button" className="clear-btn" onClick={resetAllFilters}>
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
                onChange={(e) => handleProgramChange(e.target.value)}
              >
                <option value="all">All Programs</option>
                {catalog?.facets.programs.map((p) => (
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
                onChange={(e) => {
                  clearInitialCourseGuard();
                  setBranch(e.target.value);
                }}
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
                onChange={(e) => {
                  clearInitialCourseGuard();
                  setSemester(e.target.value);
                }}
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
                onChange={(e) => setSortMode(e.target.value as SortMode)}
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
                onClick={() => setStudyDrawerOpen((v) => !v)}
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
                onChange={(e) => {
                  clearInitialCourseGuard();
                  setYear(e.target.value);
                }}
              >
                <option value="all">All Years</option>
                {catalog?.facets.years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="toggle-chip"
                aria-pressed={onlyPinned}
                onClick={() => {
                  clearInitialCourseGuard();
                  setOnlyPinned((v) => !v);
                }}
              >
                ★ My Semester ({pinnedCourseIds.size})
              </button>
              <button
                type="button"
                className="toggle-chip"
                aria-pressed={onlyWithSyllabus}
                onClick={() => {
                  clearInitialCourseGuard();
                  setOnlyWithSyllabus((v) => !v);
                }}
              >
                ✓ Has Syllabus Mapped
              </button>
              <button
                type="button"
                className="toggle-chip"
                aria-pressed={onlyHighWeightage}
                onClick={() => {
                  clearInitialCourseGuard();
                  setOnlyHighWeightage((v) => !v);
                }}
              >
                ★ High Weightage Units
              </button>
              <button
                type="button"
                className="toggle-chip"
                aria-pressed={onlyRepeated}
                onClick={() => {
                  clearInitialCourseGuard();
                  setOnlyRepeated((v) => !v);
                }}
              >
                ↻ Repeated Questions (2+ Yrs)
              </button>
              <button
                type="button"
                className="clear-btn"
                style={{ marginLeft: "auto" }}
                onClick={resetAllFilters}
              >
                Reset all filters
              </button>
            </div>
          )}
        </nav>
      </header>

      <main id="main-content" tabIndex={-1} className="workspace">
        {loadError ? (
          <div className="section-panel" style={{ gridColumn: "1 / -1" }}>
            <h2 style={{ marginTop: 0 }}>Failed loading archive index</h2>
            <p className="muted-text">{loadError}</p>
          </div>
        ) : catalog && catalog.courses.length === 0 ? (
          <div className="section-panel" style={{ gridColumn: "1 / -1" }}>
            <h2 style={{ marginTop: 0 }}>No PYQs indexed yet</h2>
            <p className="muted-text">
              Run the <code>backfill-ocr</code> workflow to crawl the campus FTP, OCR all PDFs,
              upload release assets, and rebuild the site index.
            </p>
          </div>
        ) : (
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
                onClick={() => setMobileRailOpen((v) => !v)}
              >
                <span>Courses ({filteredCourses.length})</span>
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
                  <strong className="tabular">Showing {filteredCourses.length}</strong> of{" "}
                  {catalog ? catalog.total_courses.toLocaleString() : "…"}
                  {query.trim().length >= 2 && pagefindTotalCount > filteredCourses.length
                    ? ` (${pagefindTotalCount} index hits)`
                    : ""}
                </span>
                <span className="mono">↑ ↓</span>
              </div>
              <ul
                className="course-list"
                role="listbox"
                aria-label="Courses"
                aria-activedescendant={
                  selectedCourseId ? `course-opt-${selectedCourseId}` : undefined
                }
              >
                {filteredCourses.length === 0 ? (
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
                      onClick={resetAllFilters}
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
                            onClick={() => {
                              clearInitialCourseGuard();
                              selectCourse(c.course_id);
                              setMobileRailOpen(false);
                            }}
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
                              {c.course_codes[0] && (
                                <span className="code-tag">{c.course_codes[0]}</span>
                              )}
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
                          onClick={() =>
                            setCourseWindowLimit(effectiveCourseLimit + COURSE_LIST_WINDOW_SIZE)
                          }
                        >
                          Show {Math.min(COURSE_LIST_WINDOW_SIZE, remainingCoursesCount)} more (
                          {remainingCoursesCount.toLocaleString()} remaining)
                        </button>
                      </li>
                    )}
                  </>
                )}
              </ul>
            </aside>

            <div style={{ minWidth: 0 }}>
              {loadingDetail ? (
                <div className="study-canvas" style={{ padding: "28px" }}>
                  <progress aria-label="Loading course details" style={{ width: "100%" }} />
                </div>
              ) : courseDetail ? (
                <CourseDetailView
                  course={courseDetail}
                  activeTab={activeTab}
                  onTabChange={(tab) => setActiveTab(tab)}
                  selectedUnit={selectedUnit}
                  onUnitChange={(unit) => setSelectedUnit(unit)}
                  globalQuery={query}
                  globalYear={year}
                  onlyHighWeightage={onlyHighWeightage}
                  onlyRepeated={onlyRepeated}
                  isPinned={pinnedCourseIds.has(courseDetail.course_id)}
                  onTogglePin={() =>
                    setPinnedCourseIds((prev) => togglePinnedCourse(prev, courseDetail.course_id))
                  }
                  revisedQuestionIds={revisedQuestionIds}
                  onToggleRevised={(qid) =>
                    setRevisedQuestionIds((prev) => toggleRevisedQuestion(prev, qid))
                  }
                  onShareLink={handleShareLink}
                  onOpenPdf={handleOpenPdf}
                />
              ) : (
                <div className="study-canvas mobile-quick-start">
                  <h2 style={{ margin: "0 0 6px", fontSize: "1.15rem" }}>
                    Select a subject to start studying
                  </h2>
                  <p className="muted-text" style={{ margin: "0 0 14px" }}>
                    Pick a popular or pinned course below, search above, or browse all{" "}
                    {filteredCourses.length.toLocaleString()} matching courses without downloading
                    extra data upfront.
                  </p>
                  {popularCourses.length > 0 && (
                    <div className="quick-pick-grid">
                      {popularCourses.map((c) => (
                        <button
                          key={c.course_id}
                          type="button"
                          className="quick-pick-card"
                          onClick={() => {
                            clearInitialCourseGuard();
                            selectCourse(c.course_id);
                          }}
                        >
                          <span className="quick-pick-title">
                            {pinnedCourseIds.has(c.course_id) ? "★ " : ""}
                            {c.course_name}
                          </span>
                          <span className="muted-text tabular">
                            {c.course_codes[0] ? `${c.course_codes[0]} · ` : ""}
                            {plural(c.paper_count, "paper")}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="cta-primary"
                    style={{ marginTop: "14px" }}
                    onClick={() => setMobileRailOpen(true)}
                  >
                    Browse All {filteredCourses.length.toLocaleString()} Matching Courses ▾
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <footer className="site-footer">
        <span>
          Served via GitHub Pages &amp; GitHub Releases · Automated archive sync &amp; OCR pipeline
          ·{" "}
        </span>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Star on GitHub ★
        </a>
      </footer>

      <PdfViewerDialog
        paper={activePdfPaper}
        papers={courseDetail?.papers ?? []}
        initialPage={activePdfPage}
        onSelectPaper={(next) => {
          setActivePdfPaper(next);
          setActivePdfPage(1);
        }}
        onClose={() => setActivePdfPaper(null)}
      />
      <StarRepoPopup />
    </div>
  );
}
