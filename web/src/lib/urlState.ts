export type StudyTab = "prep" | "papers" | "syllabus" | "bank";
export type SortMode = "relevance" | "papers" | "repeats" | "recent" | "az";

export interface UrlAppState {
  courseId: string;
  tab: StudyTab;
  program: string;
  branch: string;
  semester: string;
  year: string;
  query: string;
  unit: string;
  sortMode?: SortMode;
  onlyHighWeightage?: boolean;
  onlyRepeated?: boolean;
  onlyWithSyllabus?: boolean;
  onlyPinned?: boolean;
}

const VALID_TABS = new Set<StudyTab>(["prep", "papers", "syllabus", "bank"]);
const VALID_SORTS = new Set<SortMode>(["relevance", "papers", "repeats", "recent", "az"]);

export const DEFAULT_URL_STATE: UrlAppState = {
  courseId: "",
  tab: "prep",
  program: "all",
  branch: "all",
  semester: "all",
  year: "all",
  query: "",
  unit: "all",
  onlyHighWeightage: false,
  onlyRepeated: false,
  onlyWithSyllabus: false,
  onlyPinned: false,
};

export function parseUrlState(search: string): UrlAppState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const rawTab = params.get("tab") || "prep";
  const tab: StudyTab = VALID_TABS.has(rawTab as StudyTab) ? (rawTab as StudyTab) : "prep";
  const rawSort = params.get("sort");
  const sortMode =
    rawSort && VALID_SORTS.has(rawSort as SortMode) ? (rawSort as SortMode) : undefined;

  return {
    courseId: (params.get("c") || "").trim(),
    tab,
    program: (params.get("prog") || "all").trim() || "all",
    branch: (params.get("branch") || "all").trim() || "all",
    semester: (params.get("sem") || "all").trim() || "all",
    year: (params.get("yr") || "all").trim() || "all",
    query: params.get("q") || "",
    unit: (params.get("unit") || "all").trim() || "all",
    sortMode,
    onlyHighWeightage: params.get("hw") === "1",
    onlyRepeated: params.get("rep") === "1",
    onlyWithSyllabus: params.get("syl") === "1",
    onlyPinned: params.get("pin") === "1",
  };
}

export function buildUrlSearch(state: UrlAppState): string {
  const params = new URLSearchParams();
  if (state.courseId) params.set("c", state.courseId);
  if (state.tab && state.tab !== "prep") params.set("tab", state.tab);
  if (state.program && state.program !== "all") params.set("prog", state.program);
  if (state.branch && state.branch !== "all") params.set("branch", state.branch);
  if (state.semester && state.semester !== "all") params.set("sem", state.semester);
  if (state.year && state.year !== "all") params.set("yr", state.year);
  if (state.query.trim()) params.set("q", state.query.trim());
  if (state.unit && state.unit !== "all") params.set("unit", state.unit);

  const defaultSort: SortMode = state.query.trim().length >= 2 ? "relevance" : "papers";
  if (state.sortMode && state.sortMode !== defaultSort) {
    params.set("sort", state.sortMode);
  }
  if (state.onlyHighWeightage) params.set("hw", "1");
  if (state.onlyRepeated) params.set("rep", "1");
  if (state.onlyWithSyllabus) params.set("syl", "1");
  if (state.onlyPinned) params.set("pin", "1");

  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function buildShareUrl(currentHref: string, state: UrlAppState): string {
  const url = new URL(currentHref);
  url.search = buildUrlSearch(state);
  url.hash = "";
  return url.toString();
}
