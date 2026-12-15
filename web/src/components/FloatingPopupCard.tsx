import { useEffect, type ReactNode } from "react";

export interface FloatingPopupCardProps {
  titleId: string;
  title: string;
  emblem: ReactNode;
  emblemClassName?: string;
  dismissLabel: string;
  className?: string;
  onDismiss: () => void;
  children: ReactNode;
}

/** Shared accessible floating notice card supporting Escape and button dismissal. */
export function FloatingPopupCard({
  titleId,
  title,
  emblem,
  emblemClassName = "star-emblem",
  dismissLabel,
  className = "star-popup",
  onDismiss,
  children,
}: FloatingPopupCardProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onDismiss();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <aside className={className} role="region" aria-labelledby={titleId}>
      <div className="star-popup-head">
        <div className="star-popup-title-row">
          <span className={emblemClassName} aria-hidden="true">
            {emblem}
          </span>
          <h2 id={titleId} className="star-popup-title">
            {title}
          </h2>
        </div>
        <button type="button" className="clear-btn" aria-label={dismissLabel} onClick={onDismiss}>
          ✕
        </button>
      </div>
      {children}
    </aside>
  );
}
