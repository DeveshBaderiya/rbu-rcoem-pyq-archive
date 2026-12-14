import { splitHighlightSegments } from "../lib/highlight";

interface HighlightedTextProps {
  text: string;
  query: string;
  enabled: boolean;
}

/** Render inline `<mark>` highlights when the CSS Custom Highlight API is unavailable. */
export function HighlightedText({ text, query, enabled }: HighlightedTextProps) {
  if (!enabled || query.trim().length < 2) {
    return <>{text}</>;
  }
  const segments = splitHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark key={i} data-search-mark="fallback">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}
