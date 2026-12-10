import { dataUrl } from "./config";

export interface PagefindHit {
  courseId: string;
  excerpt: string;
  title: string;
  rank: number;
}

export interface PagefindSearchFilters {
  program?: string;
  branch?: string;
  semester?: string;
}

export interface PagefindSearchResult {
  hits: PagefindHit[];
  totalCount: number;
  query: string;
}

export interface PagefindResultItemData {
  url: string;
  excerpt: string;
  meta?: { title?: string; course_id?: string };
}

export interface PagefindModule {
  init: () => Promise<void>;
  filters?: () => Promise<Record<string, Record<string, number>>>;
  search: (
    query: string,
    options?: { filters?: Record<string, string[]> }
  ) => Promise<{
    results: Array<{
      id: string;
      data: () => Promise<PagefindResultItemData>;
    }>;
  }>;
}

const MAX_FRAGMENT_FETCH = 60;

let cachedPagefind: PagefindModule | null = null;
let cachedFilterKeys: Set<string> | null = null;
let loadAttempted = false;

export function resetPagefindCacheForTests(): void {
  cachedPagefind = null;
  cachedFilterKeys = null;
  loadAttempted = false;
}

export function extractCourseIdFromPagefindData(data: PagefindResultItemData): string {
  let courseId = data.meta?.course_id || "";
  if (!courseId && data.url) {
    const m = data.url.match(/search-docs\/([^/.]+)\.html/);
    if (m) courseId = m[1];
  }
  return courseId;
}

export function buildPagefindFilterPayload(
  filters: PagefindSearchFilters | undefined,
  availableFilterKeys: ReadonlySet<string> | null
): Record<string, string[]> | undefined {
  if (!filters || !availableFilterKeys || availableFilterKeys.size === 0) return undefined;
  const payload: Record<string, string[]> = {};
  if (filters.program && filters.program !== "all" && availableFilterKeys.has("program")) {
    payload.program = [filters.program];
  }
  if (filters.branch && filters.branch !== "all" && availableFilterKeys.has("branch")) {
    payload.branch = [filters.branch];
  }
  if (filters.semester && filters.semester !== "all" && availableFilterKeys.has("semester")) {
    payload.semester = [filters.semester];
  }
  return Object.keys(payload).length > 0 ? payload : undefined;
}

async function getPagefind(): Promise<PagefindModule | null> {
  if (cachedPagefind) return cachedPagefind;
  if (loadAttempted) return null;
  loadAttempted = true;
  try {
    const pfUrl = dataUrl("pagefind/pagefind.js");
    const mod = (await import(/* @vite-ignore */ pfUrl)) as PagefindModule;
    await mod.init();
    if (typeof mod.filters === "function") {
      try {
        const available = await mod.filters();
        cachedFilterKeys = new Set(Object.keys(available || {}));
      } catch {
        cachedFilterKeys = new Set();
      }
    } else {
      cachedFilterKeys = new Set();
    }
    cachedPagefind = mod;
    return mod;
  } catch {
    return null;
  }
}

export async function searchPagefind(
  query: string,
  filters?: PagefindSearchFilters,
  customLoader?: () => Promise<PagefindModule | null>
): Promise<PagefindSearchResult | null> {
  const q = query.trim();
  if (q.length < 2) return null;

  let pf: PagefindModule | null;
  let filterKeys: Set<string> | null;

  if (customLoader) {
    pf = await customLoader();
    if (pf && typeof pf.filters === "function") {
      const avail = await pf.filters();
      filterKeys = new Set(Object.keys(avail || {}));
    } else {
      filterKeys = new Set();
    }
  } else {
    pf = await getPagefind();
    filterKeys = cachedFilterKeys;
  }

  if (!pf) return null;

  const filterPayload = buildPagefindFilterPayload(filters, filterKeys);
  const res = await pf.search(q, filterPayload ? { filters: filterPayload } : undefined);
  const slice = res.results.slice(0, MAX_FRAGMENT_FETCH);
  const items = await Promise.all(
    slice.map((item) => item.data().catch(() => null))
  );

  const hits: PagefindHit[] = [];
  items.forEach((data, rank) => {
    if (!data) return;
    const courseId = extractCourseIdFromPagefindData(data);
    if (courseId) {
      hits.push({
        courseId,
        excerpt: data.excerpt,
        title: data.meta?.title || courseId,
        rank,
      });
    }
  });

  return {
    hits,
    totalCount: res.results.length,
    query: q,
  };
}
