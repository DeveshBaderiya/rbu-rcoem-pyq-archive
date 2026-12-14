import { useCallback, useEffect, useRef, useState } from "react";
import { SITE_CONFIG } from "../lib/config";
import type { FtpStatusFeed } from "../lib/types";

function isStale(checkedAt: string | undefined, staleMinutes: number): boolean {
  if (!checkedAt) return true;
  const ts = Date.parse(checkedAt);
  if (Number.isNaN(ts)) return true;
  return Date.now() - ts > staleMinutes * 60_000;
}

function formatRelative(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function StatusBanner() {
  const [status, setStatus] = useState<FtpStatusFeed | null>(null);
  const [pingNote, setPingNote] = useState<string>("");
  const [open, setOpen] = useState<boolean>(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const triggerBackgroundPing = useCallback(async (manualClick: boolean) => {
    if (!SITE_CONFIG.pingWorkerUrl) return;
    try {
      const resp = await fetch(SITE_CONFIG.pingWorkerUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manual: manualClick }),
      });
      if (!resp.ok) {
        if (manualClick) setPingNote("Sync worker unavailable right now.");
        return;
      }
      const body = (await resp.json()) as { status?: string; cooldown_seconds?: number };
      if (manualClick) {
        if (body.status === "dispatched") {
          setPingNote("Sync check started — newly uploaded papers will be queued.");
        } else if (body.status === "already_running") {
          setPingNote("Archive sync check is already in progress.");
        } else {
          const mins = body.cooldown_seconds ? Math.round(body.cooldown_seconds / 60) : 90;
          setPingNote(`Checked recently (${mins}m cooldown active).`);
        }
      }
    } catch {
      if (manualClick) {
        setPingNote("Could not reach sync service right now.");
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadStatus() {
      if (!SITE_CONFIG.statusGistUrl) return;
      try {
        const resp = await fetch(
          `${SITE_CONFIG.statusGistUrl}?t=${Math.floor(Date.now() / 60_000)}`
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as FtpStatusFeed;
        if (!active) return;
        setStatus(data);
        if (data.checked_at && isStale(data.checked_at, SITE_CONFIG.staleMinutes)) {
          void triggerBackgroundPing(false);
        }
      } catch {
        // Do not dispatch sync checks blindly if status feed temporarily fails
      }
    }
    void loadStatus();
    return () => {
      active = false;
    };
  }, [triggerBackgroundPing]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  let dotClass = "status-dot";
  let pillTone = "pill-btn--ok";
  let shortLabel: string;
  let detailSummary = "Monitoring campus exam archive for newly published papers.";

  if (!SITE_CONFIG.statusGistUrl && !SITE_CONFIG.pingWorkerUrl) {
    dotClass = "status-dot status-dot--muted";
    pillTone = "";
    shortLabel = "Last Synced";
    detailSummary = "Static archive snapshot active (campus papers & syllabi indexed).";
  } else if (status && typeof status.accessible === "boolean" && Boolean(status.checked_at)) {
    if (!status.accessible) {
      dotClass = "status-dot status-dot--err";
      pillTone = "pill-btn--err";
      shortLabel = "Sync Paused";
      detailSummary = `Last synced ${formatRelative(status.checked_at)} — campus source temporarily unreachable.`;
    } else if (status.changed) {
      dotClass = "status-dot status-dot--warn";
      pillTone = "pill-btn--warn";
      shortLabel = "New Papers";
      detailSummary = `${status.added_count + status.modified_count} new/updated papers detected (${formatRelative(status.checked_at)}).`;
    } else {
      shortLabel = `Synced ${formatRelative(status.checked_at)}`;
      detailSummary = `${status.remote_count.toLocaleString()} PDFs indexed · Last synced ${formatRelative(status.checked_at)}.`;
    }
  } else {
    dotClass = "status-dot status-dot--muted";
    pillTone = "";
    shortLabel = "Checking Sync";
  }

  return (
    <div ref={anchorRef} className="popover-anchor">
      <button
        type="button"
        className={`pill-btn ${pillTone}`}
        aria-expanded={open}
        aria-label={`Archive freshness: ${shortLabel}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={dotClass} aria-hidden="true" />
        <span className="hide-xs">{shortLabel}</span>
      </button>

      {open && (
        <div className="popover-card" role="dialog" aria-label="Archive Freshness & Sync">
          <div className="popover-head">
            <strong>Archive Freshness</strong>
            <span className="tabular muted-text">{shortLabel}</span>
          </div>
          <p className="muted-text" style={{ margin: "0 0 10px" }}>
            {detailSummary}
          </p>
          <div className="popover-foot">
            <span className="muted-text" style={{ flex: 1 }}>
              {pingNote || "Campus archive checked automatically"}
            </span>
            {SITE_CONFIG.pingWorkerUrl && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void triggerBackgroundPing(true)}
              >
                Check for New
              </button>
            )}
          </div>
          {status?.changed && status.new_files_sample.length > 0 && (
            <details style={{ marginTop: "10px" }}>
              <summary style={{ cursor: "pointer", fontSize: "12px", fontWeight: 600 }}>
                View {status.new_files_sample.length} detected updates
              </summary>
              <ul className="ftp-changes-list">
                {status.new_files_sample.map((path) => (
                  <li key={path}>
                    <code className="mono">{path}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
