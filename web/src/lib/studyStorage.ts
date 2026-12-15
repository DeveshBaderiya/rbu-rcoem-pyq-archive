const PINNED_KEY = "campus-pyq-pinned-courses";
const REVISED_KEY = "campus-pyq-revised-questions";
const STAR_CACHE_KEY = "campus-pyq-star-cache";
const STAR_CACHE_TTL_MS = 60 * 60 * 1000;

export const ENGAGED_EVENT = "campus-pyq:engaged";

let sessionEngaged = false;

function readStringSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === "string"));
  } catch {
    return new Set();
  }
}

function writeStringSet(key: string, values: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(values)));
  } catch {
    // ignore storage errors
  }
}

export function loadPinnedCourses(): Set<string> {
  return readStringSet(PINNED_KEY);
}

export function togglePinnedCourse(current: ReadonlySet<string>, courseId: string): Set<string> {
  const next = new Set(current);
  if (next.has(courseId)) next.delete(courseId);
  else next.add(courseId);
  writeStringSet(PINNED_KEY, next);
  return next;
}

export function loadRevisedQuestions(): Set<string> {
  return readStringSet(REVISED_KEY);
}

export function toggleRevisedQuestion(
  current: ReadonlySet<string>,
  questionId: string
): Set<string> {
  const next = new Set(current);
  if (next.has(questionId)) next.delete(questionId);
  else next.add(questionId);
  writeStringSet(REVISED_KEY, next);
  return next;
}

export function readCachedStarCount(now = Date.now()): number | null {
  try {
    const raw = localStorage.getItem(STAR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { count?: unknown; fetchedAt?: unknown };
    if (
      typeof parsed.count === "number" &&
      typeof parsed.fetchedAt === "number" &&
      now - parsed.fetchedAt < STAR_CACHE_TTL_MS
    ) {
      return parsed.count;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeCachedStarCount(count: number, now = Date.now()): void {
  try {
    localStorage.setItem(STAR_CACHE_KEY, JSON.stringify({ count, fetchedAt: now }));
  } catch {
    // ignore storage errors
  }
}

export function markPositiveEngagement(): void {
  sessionEngaged = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ENGAGED_EVENT));
  }
}

export function hasSessionEngagement(): boolean {
  return sessionEngaged;
}

export function resetSessionEngagementForTests(): void {
  sessionEngaged = false;
}

export function isPopupSnoozed(
  dismissKey: string,
  snoozeMs: number,
  permanentKey?: string,
  now = Date.now()
): boolean {
  try {
    if (permanentKey && localStorage.getItem(permanentKey) === "1") return true;
    const raw = localStorage.getItem(dismissKey);
    if (!raw) return false;
    const ts = Number(raw);
    return !Number.isNaN(ts) && now - ts <= snoozeMs;
  } catch {
    return true;
  }
}

export function snoozePopup(dismissKey: string, now = Date.now()): void {
  try {
    localStorage.setItem(dismissKey, String(now));
  } catch {
    // ignore storage errors
  }
}
