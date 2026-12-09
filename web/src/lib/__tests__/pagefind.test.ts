import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPagefindFilterPayload,
  extractCourseIdFromPagefindData,
  resetPagefindCacheForTests,
  searchPagefind,
  type PagefindModule,
} from "../pagefind";

describe("pagefind", () => {
  beforeEach(() => {
    resetPagefindCacheForTests();
  });

  it("extracts courseId from meta or search-docs URL fallback", () => {
    expect(
      extractCourseIdFromPagefindData({
        url: "/projects/1249/search-docs/be__os.html",
        excerpt: "",
        meta: { course_id: "be__operating-systems" },
      })
    ).toBe("be__operating-systems");

    expect(
      extractCourseIdFromPagefindData({
        url: "/projects/1249/search-docs/be__computer-networks.html",
        excerpt: "",
      })
    ).toBe("be__computer-networks");
  });

  it("builds filter payload only for keys indexed by Pagefind", () => {
    const avail = new Set(["program", "branch", "semester"]);
    expect(
      buildPagefindFilterPayload({ program: "B. E", branch: "CSE", semester: "all" }, avail)
    ).toEqual({
      program: ["B. E"],
      branch: ["CSE"],
    });

    expect(
      buildPagefindFilterPayload({ program: "B. E", branch: "CSE", semester: "4" }, new Set())
    ).toBeUndefined();
  });

  it("fetches hits in parallel, passes filters, and returns totalCount + rank", async () => {
    const searchSpy = vi.fn(async () => ({
      results: Array.from({ length: 70 }, (_, idx) => ({
        id: `hit-${idx}`,
        data: async () => ({
          url: `/projects/1249/search-docs/course_${idx}.html`,
          excerpt: `Hit <mark>${idx}</mark>`,
          meta: { title: `Course ${idx}`, course_id: `course_${idx}` },
        }),
      })),
    }));

    const mockMod: PagefindModule = {
      init: vi.fn(async () => {}),
      filters: vi.fn(async () => ({
        program: { "B. E": 100 },
        branch: { CSE: 40 },
        semester: { "4": 20 },
      })),
      search: searchSpy,
    };

    const res = await searchPagefind(
      "deadlock",
      { program: "B. E", branch: "CSE", semester: "4" },
      async () => mockMod
    );

    expect(searchSpy).toHaveBeenCalledWith("deadlock", {
      filters: {
        program: ["B. E"],
        branch: ["CSE"],
        semester: ["4"],
      },
    });
    expect(res).not.toBeNull();
    expect(res!.totalCount).toBe(70);
    // Capped at 60 fragment fetches, preserving rank order
    expect(res!.hits).toHaveLength(60);
    expect(res!.hits[0].rank).toBe(0);
    expect(res!.hits[59].courseId).toBe("course_59");
  });
});
