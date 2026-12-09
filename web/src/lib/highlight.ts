import { tokenizeSearchQuery } from "./filters";

export interface HighlightSegment {
  text: string;
  match: boolean;
}

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "BUTTON",
  "MARK",
]);

export function supportsCustomHighlight(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof CSS !== "undefined" &&
    "highlights" in CSS &&
    typeof Highlight !== "undefined"
  );
}

function extractHighlightTerms(query: string): string[] {
  const tokens = tokenizeSearchQuery(query).filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    const trimmed = query.trim().toLowerCase();
    return trimmed.length >= 2 ? [trimmed] : [];
  }
  return Array.from(new Set(tokens)).sort((a, b) => b.length - a.length);
}

function findMatchSpans(text: string, terms: string[]): Array<[number, number]> {
  if (!text || terms.length === 0) return [];
  const lower = text.toLowerCase();
  const spans: Array<[number, number]> = [];
  for (const term of terms) {
    let idx = lower.indexOf(term);
    while (idx !== -1) {
      spans.push([idx, idx + term.length]);
      idx = lower.indexOf(term, idx + term.length);
    }
  }
  if (spans.length === 0) return [];
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = spans[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
  const terms = extractHighlightTerms(query);
  const spans = findMatchSpans(text, terms);
  if (spans.length === 0) return text ? [{ text, match: false }] : [];

  const out: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start > cursor) {
      out.push({ text: text.slice(cursor, start), match: false });
    }
    out.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) {
    out.push({ text: text.slice(cursor), match: false });
  }
  return out;
}

export function clearSearchHighlights(container: HTMLElement | null): void {
  if (supportsCustomHighlight()) {
    CSS.highlights.delete("search-results");
  }
  if (!container || typeof document === "undefined") return;
  const marks = container.querySelectorAll('mark[data-search-mark="1"]');
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
    parent.normalize();
  });
}

/**
 * Highlight matching search tokens inside a container using CSS Custom Highlight API
 * when supported, falling back safely to `<mark data-search-mark="1">` wrapping.
 */
export function applySearchHighlights(container: HTMLElement | null, query: string): void {
  if (!container || typeof document === "undefined") return;
  const terms = extractHighlightTerms(query);

  if (supportsCustomHighlight()) {
    CSS.highlights.delete("search-results");
    if (terms.length === 0) return;

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const ranges: Range[] = [];
    let node = walker.nextNode();
    while (node) {
      const parentEl = node.parentElement;
      if (!parentEl || !SKIP_TAGS.has(parentEl.tagName)) {
        const spans = findMatchSpans(node.textContent || "", terms);
        for (const [start, end] of spans) {
          const range = new Range();
          range.setStart(node, start);
          range.setEnd(node, end);
          ranges.push(range);
        }
      }
      node = walker.nextNode();
    }
    if (ranges.length > 0) {
      CSS.highlights.set("search-results", new Highlight(...ranges));
    }
    return;
  }

  clearSearchHighlights(container);
  if (terms.length === 0) return;

  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    const parentEl = current.parentElement;
    if (parentEl && !SKIP_TAGS.has(parentEl.tagName)) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  for (const textNode of textNodes) {
    const content = textNode.textContent || "";
    const spans = findMatchSpans(content, terms);
    if (spans.length === 0) continue;
    const parent = textNode.parentNode;
    if (!parent) continue;

    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const [start, end] of spans) {
      if (start > cursor) {
        frag.appendChild(document.createTextNode(content.slice(cursor, start)));
      }
      const mark = document.createElement("mark");
      mark.setAttribute("data-search-mark", "1");
      mark.textContent = content.slice(start, end);
      frag.appendChild(mark);
      cursor = end;
    }
    if (cursor < content.length) {
      frag.appendChild(document.createTextNode(content.slice(cursor)));
    }
    parent.replaceChild(frag, textNode);
  }
}
