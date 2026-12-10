export const REPO_URL = "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive";
export const REPO_API_URL = "https://api.github.com/repos/DeveshBaderiya/rbu-rcoem-pyq-archive";
export const PORTAL_URL = "https://deveshbaderiya.github.io/projects/1249/";

const pingWorkerUrl = import.meta.env.VITE_PING_WORKER_URL || "";

export const SITE_CONFIG = {
  // Public raw URL to your GitHub Gist holding ftp-status.json
  // Configured via VITE_STATUS_GIST_URL at build time (or edited here)
  statusGistUrl: import.meta.env.VITE_STATUS_GIST_URL || "",
  // Cloudflare Worker proxy URL for rate-limited background FTP check dispatch & /pdf inline viewer
  pingWorkerUrl,
  // PDF inline streaming base (empty when VITE_PING_WORKER_URL is unconfigured)
  pdfProxyBase: pingWorkerUrl.replace(/\/+$/, ""),
  // Cooldown before a page visit triggers a background check (10 days)
  staleMinutes: 14400,
};

export function dataUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const normalizedRel = relativePath.startsWith("/") ? relativePath.slice(1) : relativePath;
  return `${normalizedBase}${normalizedRel}`;
}

export function inlinePdfUrl(rawPdfUrl: string, proxyBase = SITE_CONFIG.pdfProxyBase): string {
  if (!rawPdfUrl) return "";
  const cleanBase = proxyBase.replace(/\/+$/, "");
  if (!cleanBase) return rawPdfUrl;
  try {
    const parsed = new URL(rawPdfUrl);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "github.com" &&
      parsed.pathname.toLowerCase().includes("/releases/download/")
    ) {
      return `${cleanBase}/pdf?url=${encodeURIComponent(rawPdfUrl)}`;
    }
  } catch {
    // Fallback to raw URL
  }
  return rawPdfUrl;
}

const PROGRAM_LABELS: Record<string, string> = {
  "B. E": "B.E / B.Tech",
  "M. TECH": "M.Tech",
  "MBA(INTEGRATED)": "MBA Integrated",
};

export function formatProgramLabel(program: string): string {
  return PROGRAM_LABELS[program] ?? program;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
