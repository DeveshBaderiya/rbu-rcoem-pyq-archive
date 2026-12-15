import { useCallback, useState } from "react";
import { REPO_URL } from "../lib/config";
import { isPopupSnoozed, snoozePopup } from "../lib/studyStorage";
import { FloatingPopupCard } from "./FloatingPopupCard";

const SEARCH_TIP_DISMISS_KEY = "campus-pyq-search-tip-dismissed-at";
const SEARCH_TIP_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
const KNOWN_ISSUES_URL = `${REPO_URL}/issues/10`;

export interface SearchTipPopupProps {
  onFocusSearch?: () => void;
}

/** Floating notice advising visitors to search by course name while metadata mappings are fixed. */
export function SearchTipPopup({ onFocusSearch }: SearchTipPopupProps) {
  const [visible, setVisible] = useState<boolean>(
    () => !isPopupSnoozed(SEARCH_TIP_DISMISS_KEY, SEARCH_TIP_SNOOZE_MS)
  );

  const dismiss = useCallback(() => {
    snoozePopup(SEARCH_TIP_DISMISS_KEY);
    setVisible(false);
  }, []);

  const handleFocusSearch = () => {
    snoozePopup(SEARCH_TIP_DISMISS_KEY);
    setVisible(false);
    onFocusSearch?.();
  };

  if (!visible) return null;

  return (
    <FloatingPopupCard
      titleId="search-tip-title"
      title="Tip: Search by course name"
      dismissLabel="Dismiss course search tip"
      className="star-popup search-tip-popup"
      emblemClassName="star-emblem star-emblem--info"
      emblem="⌕"
      onDismiss={dismiss}
    >
      <p className="star-popup-copy">
        Due to ongoing syllabus, course-code, and branch mapping issues, searching directly by{" "}
        <strong>course name</strong> (for example, &ldquo;Computer Networks&rdquo; or &ldquo;Data
        Structures&rdquo;) is preferred so you don&rsquo;t miss papers.
      </p>
      <div className="star-popup-actions">
        <button
          type="button"
          className="cta-primary"
          style={{ width: "auto", paddingInline: "14px" }}
          onClick={handleFocusSearch}
        >
          Search course name
        </button>
        <button type="button" className="btn-ghost" onClick={dismiss}>
          Got it
        </button>
        <a
          href={KNOWN_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="search-tip-link"
        >
          Known issues ↗
        </a>
      </div>
    </FloatingPopupCard>
  );
}
