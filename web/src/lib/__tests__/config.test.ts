import { describe, expect, it } from "vitest";
import { SITE_CONFIG, inlinePdfUrl } from "../config";

describe("config", () => {
  it("leaves pingWorkerUrl and pdfProxyBase empty when VITE_PING_WORKER_URL is unset", () => {
    expect(SITE_CONFIG.pingWorkerUrl).toBe("");
    expect(SITE_CONFIG.pdfProxyBase).toBe("");
  });

  it("returns raw GitHub release PDF URL directly when pdfProxyBase is empty", () => {
    const raw =
      "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2024/sample.pdf";
    expect(inlinePdfUrl(raw)).toBe(raw);
    expect(inlinePdfUrl(raw, "")).toBe(raw);
  });

  it("proxies GitHub release URLs only when an explicit Worker proxyBase is configured", () => {
    const raw =
      "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2024/sample.pdf";
    expect(inlinePdfUrl(raw, "https://example.workers.dev/")).toBe(
      `https://example.workers.dev/pdf?url=${encodeURIComponent(raw)}`
    );
    expect(inlinePdfUrl("https://example.com/other.pdf", "https://example.workers.dev")).toBe(
      "https://example.com/other.pdf"
    );
    expect(inlinePdfUrl("")).toBe("");
  });
});
