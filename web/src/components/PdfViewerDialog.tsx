import { useEffect, useMemo, useRef, useState } from "react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
  TextLayer as PdfTextLayer,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { inlinePdfUrl } from "../lib/config";
import { isOcrUnavailablePaper } from "../lib/filters";
import type { PaperRecord } from "../lib/types";

interface Props {
  paper: PaperRecord | null;
  papers?: PaperRecord[];
  initialPage?: number;
  onSelectPaper?: (paper: PaperRecord) => void;
  onClose: () => void;
}

type ReaderMode = "pdfjs" | "iframe";

const COMPACT_MEDIA = "(max-width: 1040px)";

function detectTouchOrCompact(): boolean {
  if (typeof window === "undefined") return false;
  const isCompact = window.matchMedia(COMPACT_MEDIA).matches;
  const isTouchDevice =
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 1 &&
    !window.matchMedia("(pointer: fine)").matches;
  return isCompact || isTouchDevice;
}

function formatPaperOptionLabel(p: PaperRecord): string {
  const yr = p.year || "Archive";
  const parts = [`${yr} ${p.session}`, p.exam_type];
  if (p.course_code) parts.push(p.course_code);
  return parts.join(" · ");
}

export function PdfViewerDialog({
  paper,
  papers = [],
  initialPage = 1,
  onSelectPaper,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const initialPageRef = useRef<number>(initialPage);
  initialPageRef.current = initialPage;

  const [isTouchOrCompact, setIsTouchOrCompact] = useState<boolean>(detectTouchOrCompact);
  const [modeOverride, setModeOverride] = useState<ReaderMode | null>(null);

  // Desktop iframe loading/timeout state
  const [iframeLoaded, setIframeLoaded] = useState<boolean>(false);
  const [iframeSlow, setIframeSlow] = useState<boolean>(false);

  // PDF.js state
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit");
  const [customScale, setCustomScale] = useState<number>(1.25);
  const [pdfLoading, setPdfLoading] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string>("");
  const [stageWidth, setStageWidth] = useState<number>(640);

  const effectiveMode: ReaderMode = modeOverride ?? (isTouchOrCompact ? "pdfjs" : "iframe");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(COMPACT_MEDIA);
    const update = () => setIsTouchOrCompact(detectTouchOrCompact());
    mq.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      mq.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (paper) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [paper]);

  const paperId = paper?.paper_id ?? "";
  const viewerUrl = paper ? inlinePdfUrl(paper.pdf_url) : "";
  const iframeSrc = useMemo(() => {
    if (!viewerUrl) return "";
    return initialPage > 1 ? `${viewerUrl}#page=${initialPage}` : viewerUrl;
  }, [viewerUrl, initialPage]);

  const currentPaperIndex = useMemo(() => {
    if (!paper || papers.length === 0) return -1;
    return papers.findIndex((p) => p.paper_id === paper.paper_id);
  }, [paper, papers]);

  const prevPaper = currentPaperIndex > 0 ? papers[currentPaperIndex - 1] : null;
  const nextPaper =
    currentPaperIndex >= 0 && currentPaperIndex < papers.length - 1
      ? papers[currentPaperIndex + 1]
      : null;

  // Reset iframe feedback when paper or mode changes
  useEffect(() => {
    if (!paperId || effectiveMode !== "iframe") {
      setIframeLoaded(false);
      setIframeSlow(false);
      return;
    }
    setIframeLoaded(false);
    setIframeSlow(false);
    const timer = window.setTimeout(() => setIframeSlow(true), 7500);
    return () => window.clearTimeout(timer);
  }, [paperId, initialPage, effectiveMode]);

  // Measure PDF.js container width cleanly for Fit-Width scaling
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || effectiveMode !== "pdfjs") return;
    const updateWidth = () => {
      const next = Math.max(260, stage.clientWidth - 24);
      setStageWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [effectiveMode, paperId]);

  // Load PDF document via PDF.js lazily when in "pdfjs" mode
  useEffect(() => {
    if (!paperId || !viewerUrl || effectiveMode !== "pdfjs") {
      setPdfDoc(null);
      setNumPages(0);
      setPdfLoading(false);
      setPdfError("");
      return;
    }

    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let loadedDoc: PDFDocumentProxy | null = null;

    setPdfLoading(true);
    setPdfError("");
    setPdfDoc(null);
    setNumPages(0);

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        if (cancelled) return;
        loadingTask = pdfjs.getDocument({
          url: viewerUrl,
          disableAutoFetch: true,
          disableStream: false,
          rangeChunkSize: 262144,
        });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        const safeInitial = Math.min(Math.max(1, initialPageRef.current || 1), loadedDoc.numPages);
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        setCurrentPage(safeInitial);
      } catch (err) {
        if (!cancelled) {
          setPdfError(
            err instanceof Error
              ? err.message
              : "Could not render PDF inline. Try opening in a full browser tab."
          );
        }
      } finally {
        if (!cancelled) setPdfLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (loadedDoc) void loadedDoc.cleanup();
      if (loadingTask) void loadingTask.destroy();
    };
  }, [paperId, viewerUrl, effectiveMode]);

  // Jump cleanly if initialPage changes on same already-loaded paper
  useEffect(() => {
    if (pdfDoc && numPages > 0) {
      setCurrentPage(Math.min(Math.max(1, initialPage || 1), numPages));
    }
  }, [initialPage, pdfDoc, numPages]);

  // Render active page + selectable OCR TextLayer
  useEffect(() => {
    if (!pdfDoc || effectiveMode !== "pdfjs") return;
    const canvas = canvasRef.current;
    const textLayerEl = textLayerRef.current;
    if (!canvas) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let activeTextLayer: PdfTextLayer | null = null;

    (async () => {
      try {
        const [pdfjs, page] = await Promise.all([
          import("pdfjs-dist"),
          pdfDoc.getPage(currentPage),
        ]);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const fitScale = Math.max(0.5, Math.min(2.2, stageWidth / baseVp.width));
        const scale = zoomMode === "fit" ? fitScale : customScale;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;

        if (textLayerEl) {
          textLayerEl.replaceChildren();
          textLayerEl.style.width = `${Math.floor(viewport.width)}px`;
          textLayerEl.style.height = `${Math.floor(viewport.height)}px`;
          textLayerEl.style.setProperty("--total-scale-factor", String(viewport.scale));

          activeTextLayer = new pdfjs.TextLayer({
            textContentSource: page.streamTextContent(),
            container: textLayerEl,
            viewport,
          });
          await activeTextLayer.render();
        }
      } catch (err) {
        if (!cancelled && err instanceof Error && err.name !== "RenderingCancelledException") {
          setPdfError(err.message);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
      if (activeTextLayer) activeTextLayer.cancel();
    };
  }, [pdfDoc, currentPage, zoomMode, customScale, stageWidth, effectiveMode]);

  return (
    <dialog
      ref={dialogRef}
      className="pdf-dialog"
      aria-labelledby="pdf-viewer-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      {paper && (
        <div className="pdf-dialog-shell">
          <header className="pdf-dialog-head">
            <div className="pdf-dialog-meta">
              <strong id="pdf-viewer-title" className="pdf-dialog-title">
                {paper.course_name} · {paper.year || "Archive"} {paper.session} ({paper.exam_type})
              </strong>
              <span className="muted-text mono">
                {[
                  paper.course_code,
                  paper.branch,
                  paper.semester ? `Sem ${paper.semester}` : null,
                  initialPage > 1 ? `Page ${initialPage}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {isOcrUnavailablePaper(paper) && (
                <div>
                  <span
                    className="warn-pill"
                    title={
                      paper.ocr_engine
                        ? `OCR status: ${paper.ocr_engine}`
                        : "Low OCR confidence — scan may not be searchable"
                    }
                  >
                    OCR unavailable / non-searchable scan
                  </span>
                </div>
              )}
            </div>

            {papers.length > 1 && onSelectPaper && (
              <div className="pdf-paper-switcher" role="group" aria-label="Switch exam paper">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={!prevPaper}
                  aria-label="Previous exam paper"
                  onClick={() => prevPaper && onSelectPaper(prevPaper)}
                >
                  ← Prev
                </button>
                <select
                  aria-label="Select exam paper"
                  className="field-select pdf-paper-select"
                  value={paper.paper_id}
                  onChange={(e) => {
                    const next = papers.find((p) => p.paper_id === e.target.value);
                    if (next) onSelectPaper(next);
                  }}
                >
                  {papers.map((p) => (
                    <option key={p.paper_id} value={p.paper_id}>
                      {formatPaperOptionLabel(p)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={!nextPaper}
                  aria-label="Next exam paper"
                  onClick={() => nextPaper && onSelectPaper(nextPaper)}
                >
                  Next →
                </button>
              </div>
            )}

            <div className="pdf-dialog-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setModeOverride(effectiveMode === "pdfjs" ? "iframe" : "pdfjs")}
                title="Switch between built-in PDF.js canvas reader and browser PDF frame"
              >
                {effectiveMode === "pdfjs" ? "Browser Frame" : "Built-in Reader"}
              </button>
              <a className="btn-ghost" href={viewerUrl} target="_blank" rel="noopener noreferrer">
                Open Full Tab ↗
              </a>
              <a
                className="btn-ghost"
                href={paper.pdf_url}
                download={paper.asset_filename || undefined}
                rel="noopener noreferrer"
              >
                Download
              </a>
              <button type="button" className="pill-btn" onClick={onClose}>
                Close ✕
              </button>
            </div>
          </header>

          {effectiveMode === "pdfjs" ? (
            <div className="pdfjs-container">
              <div className="pdfjs-toolbar" role="toolbar" aria-label="PDF page and zoom controls">
                <div className="pdfjs-toolbar-group">
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={!pdfDoc || currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  >
                    ‹ Page
                  </button>
                  <span className="mono muted-text tabular" style={{ paddingInline: "4px" }}>
                    {numPages > 0 ? `Page ${currentPage} / ${numPages}` : "Loading…"}
                  </span>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={!pdfDoc || currentPage >= numPages}
                    onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                  >
                    Page ›
                  </button>
                </div>

                <div className="pdfjs-toolbar-group">
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label="Zoom out"
                    disabled={!pdfDoc}
                    onClick={() => {
                      setZoomMode("custom");
                      setCustomScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))));
                    }}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className={`btn-ghost ${zoomMode === "fit" ? "is-active" : ""}`}
                    disabled={!pdfDoc}
                    onClick={() => setZoomMode("fit")}
                  >
                    Fit
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label="Zoom in"
                    disabled={!pdfDoc}
                    onClick={() => {
                      setZoomMode("custom");
                      setCustomScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))));
                    }}
                  >
                    +
                  </button>
                </div>
              </div>

              <div ref={stageRef} className="pdfjs-stage">
                {pdfLoading && (
                  <div className="pdf-loading-state" role="status" aria-live="polite">
                    <progress aria-label="Loading PDF document" style={{ width: "220px" }} />
                    <span className="muted-text">Loading OCR-enabled PDF…</span>
                  </div>
                )}

                {pdfError && (
                  <div className="pdf-mobile-fallback">
                    <p className="pdf-mobile-note">
                      Inline reader couldn&apos;t load this PDF ({pdfError}). You can open it
                      directly in a browser tab or download it below.
                    </p>
                    <div className="pdf-mobile-buttons">
                      <a
                        className="cta-primary"
                        href={viewerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open PDF in Browser Tab ↗
                      </a>
                      <a
                        className="btn-ghost"
                        href={paper.pdf_url}
                        download={paper.asset_filename || undefined}
                        rel="noopener noreferrer"
                      >
                        Download File
                      </a>
                    </div>
                    {paper.full_text_excerpt && (
                      <pre
                        className="ocr-sheet-body"
                        style={{ maxHeight: "42vh", marginTop: "14px" }}
                      >
                        {paper.full_text_excerpt}
                      </pre>
                    )}
                  </div>
                )}

                {!pdfError && (
                  <div className="pdfjs-page-wrap" hidden={pdfLoading || !pdfDoc}>
                    <canvas ref={canvasRef} className="pdfjs-canvas" />
                    <div ref={textLayerRef} className="pdfjs-text-layer" />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="pdf-iframe-wrap">
              {!iframeLoaded && (
                <div className="pdf-iframe-overlay" role="status" aria-live="polite">
                  <progress aria-label="Loading PDF preview" style={{ width: "220px" }} />
                  <span className="muted-text">Loading PDF from archive proxy…</span>
                  {iframeSlow && (
                    <div
                      style={{
                        display: "flex",
                        gap: "8px",
                        flexWrap: "wrap",
                        justifyContent: "center",
                      }}
                    >
                      <button
                        type="button"
                        className="pill-btn"
                        onClick={() => setModeOverride("pdfjs")}
                      >
                        Switch to Built-in Reader
                      </button>
                      <a
                        className="btn-ghost"
                        href={viewerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open Full Tab ↗
                      </a>
                    </div>
                  )}
                </div>
              )}
              <iframe
                key={`${paper.paper_id}-${initialPage}`}
                className="pdf-iframe"
                src={iframeSrc}
                title={`${paper.course_name} ${paper.year || ""} ${paper.session} PDF`}
                onLoad={() => setIframeLoaded(true)}
              />
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
