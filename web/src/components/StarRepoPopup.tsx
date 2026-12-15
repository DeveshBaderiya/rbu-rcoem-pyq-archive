import { useCallback, useEffect, useState } from "react";
import { REPO_API_URL, REPO_URL } from "../lib/config";
import {
  ENGAGED_EVENT,
  hasSessionEngagement,
  isPopupSnoozed,
  readCachedStarCount,
  snoozePopup,
  writeCachedStarCount,
} from "../lib/studyStorage";
import { FloatingPopupCard } from "./FloatingPopupCard";

const DISMISS_KEY = "campus-pyq-star-dismissed-at";
const STARRED_KEY = "campus-pyq-star-clicked";
const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

function markRepoStarred(): void {
  try {
    localStorage.setItem(STARRED_KEY, "1");
  } catch {
    // ignore storage errors
  }
}

export function StarRepoButton() {
  const [stars, setStars] = useState<number | null>(() => readCachedStarCount());

  useEffect(() => {
    if (stars !== null) return;
    let active = true;
    fetch(REPO_API_URL)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { stargazers_count?: unknown } | null) => {
        if (active && data && typeof data.stargazers_count === "number") {
          setStars(data.stargazers_count);
          writeCachedStarCount(data.stargazers_count);
        }
      })
      .catch(() => {
        // Optional cosmetic star counter
      });
    return () => {
      active = false;
    };
  }, [stars]);

  return (
    <a
      className="pill-btn pill-btn--star"
      href={REPO_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Star RBU & RCOEM PYQ Archive on GitHub"
      onClick={markRepoStarred}
    >
      <span aria-hidden="true">★</span>
      <span>Star</span>
      {stars !== null && <span className="star-count tabular">{stars}</span>}
    </a>
  );
}

export function StarRepoPopup() {
  const [visible, setVisible] = useState<boolean>(false);

  useEffect(() => {
    if (isPopupSnoozed(DISMISS_KEY, SNOOZE_MS, STARRED_KEY)) return;

    const revealIfEligible = () => {
      if (!isPopupSnoozed(DISMISS_KEY, SNOOZE_MS, STARRED_KEY)) {
        setVisible(true);
      }
    };

    if (hasSessionEngagement()) {
      const timer = window.setTimeout(revealIfEligible, 900);
      return () => window.clearTimeout(timer);
    }

    const onEngaged = () => {
      window.setTimeout(revealIfEligible, 900);
    };
    window.addEventListener(ENGAGED_EVENT, onEngaged, { once: true });
    return () => {
      window.removeEventListener(ENGAGED_EVENT, onEngaged);
    };
  }, []);

  const dismiss = useCallback(() => {
    snoozePopup(DISMISS_KEY);
    setVisible(false);
  }, []);

  const handleStarClick = () => {
    markRepoStarred();
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <FloatingPopupCard
      titleId="star-popup-title"
      title="Finding this archive helpful?"
      dismissLabel="Dismiss Star reminder"
      emblem="★"
      onDismiss={dismiss}
    >
      <p className="star-popup-copy">
        Star the repository on GitHub so fellow RBU &amp; RCOEM students can discover these papers
        and syllabus breakdowns.
      </p>
      <div className="star-popup-actions">
        <a
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="cta-primary"
          style={{ width: "auto", paddingInline: "14px" }}
          onClick={handleStarClick}
        >
          ★ Star on GitHub ↗
        </a>
        <button type="button" className="btn-ghost" onClick={dismiss}>
          Maybe later
        </button>
      </div>
    </FloatingPopupCard>
  );
}
