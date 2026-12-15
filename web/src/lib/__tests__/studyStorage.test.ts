// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  ENGAGED_EVENT,
  hasSessionEngagement,
  isPopupSnoozed,
  loadPinnedCourses,
  loadRevisedQuestions,
  markPositiveEngagement,
  readCachedStarCount,
  resetSessionEngagementForTests,
  snoozePopup,
  togglePinnedCourse,
  toggleRevisedQuestion,
  writeCachedStarCount,
} from "../studyStorage";

describe("studyStorage", () => {
  beforeEach(() => {
    localStorage.clear();
    resetSessionEngagementForTests();
  });

  it("persists pinned courses and revised questions in localStorage", () => {
    let pinned = loadPinnedCourses();
    expect(pinned.size).toBe(0);
    pinned = togglePinnedCourse(pinned, "be__os");
    expect(pinned.has("be__os")).toBe(true);
    expect(loadPinnedCourses().has("be__os")).toBe(true);
    pinned = togglePinnedCourse(pinned, "be__os");
    expect(pinned.has("be__os")).toBe(false);
    expect(loadPinnedCourses().has("be__os")).toBe(false);

    let revised = loadRevisedQuestions();
    revised = toggleRevisedQuestion(revised, "q_123");
    expect(revised.has("q_123")).toBe(true);
    expect(loadRevisedQuestions().has("q_123")).toBe(true);
  });

  it("caches GitHub stars with 1-hour TTL", () => {
    writeCachedStarCount(42, 1_000_000);
    expect(readCachedStarCount(1_000_000 + 30 * 60 * 1000)).toBe(42);
    expect(readCachedStarCount(1_000_000 + 61 * 60 * 1000)).toBeNull();
  });

  it("dispatches engagement event once user interacts positively", () => {
    let fired = 0;
    window.addEventListener(ENGAGED_EVENT, () => {
      fired += 1;
    });
    expect(hasSessionEngagement()).toBe(false);
    markPositiveEngagement();
    expect(hasSessionEngagement()).toBe(true);
    expect(fired).toBe(1);
  });

  it("handles popup snooze windows and permanent keys", () => {
    const key = "test-popup-dismiss";
    const ttl = 7 * 24 * 60 * 60 * 1000;
    expect(isPopupSnoozed(key, ttl, undefined, 10_000)).toBe(false);
    snoozePopup(key, 10_000);
    expect(isPopupSnoozed(key, ttl, undefined, 10_000 + 60_000)).toBe(true);
    expect(isPopupSnoozed(key, ttl, undefined, 10_000 + ttl + 1)).toBe(false);
    localStorage.setItem("perm-key", "1");
    expect(isPopupSnoozed(key, ttl, "perm-key", 10_000 + ttl + 1)).toBe(true);
  });
});
