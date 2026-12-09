import { describe, expect, it } from "vitest";
import { buildShareUrl, buildUrlSearch, parseUrlState } from "../urlState";

describe("urlState", () => {
  it("parses defaults safely for empty or invalid query strings", () => {
    const state = parseUrlState("?tab=invalid&hw=0");
    expect(state.courseId).toBe("");
    expect(state.tab).toBe("prep");
    expect(state.program).toBe("all");
    expect(state.branch).toBe("all");
    expect(state.semester).toBe("all");
    expect(state.year).toBe("all");
    expect(state.unit).toBe("all");
    expect(state.query).toBe("");
    expect(state.onlyHighWeightage).toBe(false);
    expect(state.sortMode).toBeUndefined();
  });

  it("round-trips full deep-link state accurately", () => {
    const search = buildUrlSearch({
      courseId: "be__computer-networks",
      tab: "bank",
      program: "B. E",
      branch: "CSE",
      semester: "5",
      year: "2024",
      query: "sliding window",
      unit: "3",
      sortMode: "repeats",
      onlyHighWeightage: true,
      onlyRepeated: true,
      onlyWithSyllabus: true,
      onlyPinned: true,
    });

    const parsed = parseUrlState(search);
    expect(parsed).toEqual({
      courseId: "be__computer-networks",
      tab: "bank",
      program: "B. E",
      branch: "CSE",
      semester: "5",
      year: "2024",
      query: "sliding window",
      unit: "3",
      sortMode: "repeats",
      onlyHighWeightage: true,
      onlyRepeated: true,
      onlyWithSyllabus: true,
      onlyPinned: true,
    });
  });

  it("omits default values and default sort modes from serialized URL", () => {
    expect(
      buildUrlSearch({
        courseId: "",
        tab: "prep",
        program: "all",
        branch: "all",
        semester: "all",
        year: "all",
        query: "",
        unit: "all",
        sortMode: "papers",
      })
    ).toBe("");

    // When searching, default sort is "relevance" so it should be omitted
    expect(
      buildUrlSearch({
        courseId: "be__os",
        tab: "prep",
        program: "all",
        branch: "all",
        semester: "all",
        year: "all",
        query: "deadlock",
        unit: "all",
        sortMode: "relevance",
      })
    ).toBe("?c=be__os&q=deadlock");
  });

  it("builds clean shareable URLs preserving subpath deployment root", () => {
    const shared = buildShareUrl(
      "https://deveshbaderiya.github.io/projects/1249/?c=old#section",
      {
        courseId: "be__database-management-system",
        tab: "papers",
        program: "B. E",
        branch: "CSE",
        semester: "4",
        year: "all",
        query: "",
        unit: "all",
      }
    );
    expect(shared).toBe(
      "https://deveshbaderiya.github.io/projects/1249/?c=be__database-management-system&tab=papers&prog=B.+E&branch=CSE&sem=4"
    );
  });
});
