// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  applySearchHighlights,
  clearSearchHighlights,
  splitHighlightSegments,
} from "../highlight";

describe("highlight", () => {
  it("splits multi-word queries case-insensitively and merges overlapping spans", () => {
    const segs = splitHighlightSegments("Explain AVL tree rotation cleanly", "avl rotation");
    expect(segs).toEqual([
      { text: "Explain ", match: false },
      { text: "AVL", match: true },
      { text: " tree ", match: false },
      { text: "rotation", match: true },
      { text: " cleanly", match: false },
    ]);
  });

  it("wraps and unwraps <mark> DOM fallback cleanly when CSS.highlights is unavailable", () => {
    const container = document.createElement("div");
    container.innerHTML = "<p>Deadlock avoidance via Banker algorithm.</p><button>PDF</button>";

    applySearchHighlights(container, "deadlock algorithm");
    const marks = container.querySelectorAll('mark[data-search-mark="1"]');
    expect(marks).toHaveLength(2);
    expect(marks[0].textContent).toBe("Deadlock");
    expect(marks[1].textContent).toBe("algorithm");

    clearSearchHighlights(container);
    expect(container.querySelectorAll("mark")).toHaveLength(0);
    expect(container.querySelector("p")?.textContent).toBe(
      "Deadlock avoidance via Banker algorithm."
    );
  });
});
