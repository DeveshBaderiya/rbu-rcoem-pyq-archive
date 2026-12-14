// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  ENGAGED_EVENT,
  hasSessionEngagement,
  loadPinnedCourses,
  loadRevisedQuestions,
  markPositiveEngagement,
  readCachedStarCount,
  resetSessionEngagementForTests,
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
});
