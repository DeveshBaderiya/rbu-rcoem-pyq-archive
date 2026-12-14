export interface Env {
  GITHUB_PAT: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH: string;
  WORKFLOW_FILE: string;
  ALLOWED_ORIGIN: string;
  COOLDOWN_SECONDS: string;
  AUTO_COOLDOWN_SECONDS?: string;
  PING_RATE_LIMITER?: RateLimit;
  PDF_RATE_LIMITER?: RateLimit;
}

interface WorkflowRunsResponse {
  workflow_runs?: Array<{
    id: number;
    status: string;
    created_at: string;
  }>;
}

const ACTIVE_RUN_STATUSES = new Set([
  "queued",
  "in_progress",
  "waiting",
  "requested",
  "pending",
]);

export function isAllowedOrigin(origin: string | null, allowedOrigin: string): origin is string {
  if (!origin) return false;
  if (origin === allowedOrigin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

function corsHeaders(origin: string | null, allowedOrigin: string): Record<string, string> {
  const allow = isAllowedOrigin(origin, allowedOrigin) ? origin : allowedOrigin;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
    Vary: "Origin",
    "X-Content-Type-Options": "nosniff",
  };
}

function pdfCorsHeaders(origin: string | null, allowedOrigin: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range",
    "Cross-Origin-Resource-Policy": "cross-origin",
    Vary: "Origin, Range",
    "X-Content-Type-Options": "nosniff",
  };
  if (isAllowedOrigin(origin, allowedOrigin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function parsePositiveCooldown(raw: string | undefined, fallback: number): number {
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseAllowedReleasePdf(
  rawUrl: string | null,
  githubRepo: string
): { url: URL; filename: string } | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  if (parsed.hostname.toLowerCase() !== "github.com") return null;

  const lowerPath = parsed.pathname.toLowerCase();
  const allowedPrefix = `/${githubRepo.toLowerCase()}/releases/download/`;
  if (!lowerPath.startsWith(allowedPrefix) || !lowerPath.endsWith(".pdf")) {
    return null;
  }
  const cleanUrl = new URL(`https://github.com${parsed.pathname}`);
  const rawName = parsed.pathname.split("/").pop() || "question-paper.pdf";
  const safeName = rawName.replace(/[^A-Za-z0-9._-]/g, "_");
  return { url: cleanUrl, filename: safeName };
}

function logEvent(level: "info" | "error", event: string, fields: Record<string, unknown>): void {
  const payload = JSON.stringify({ level, event, ...fields });
  if (level === "error") {
    console.error(payload);
  } else {
    console.log(payload);
  }
}

async function handlePdfRequest(request: Request, env: Env, reqUrl: URL): Promise<Response> {
  const origin = request.headers.get("Origin");
  const baseHeaders = pdfCorsHeaders(origin, env.ALLOWED_ORIGIN);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: baseHeaders });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: baseHeaders });
  }

  if (env.PDF_RATE_LIMITER) {
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.PDF_RATE_LIMITER.limit({ key: `pdf:${clientIp}` });
    if (!success) {
      logEvent("info", "pdf_rate_limited", { client_ip: clientIp });
      return new Response("Too many requests", { status: 429, headers: baseHeaders });
    }
  }

  const target = parseAllowedReleasePdf(reqUrl.searchParams.get("url"), env.GITHUB_REPO);
  if (!target) {
    return new Response("Invalid or disallowed PDF URL", { status: 403, headers: baseHeaders });
  }

  const upstreamHeaders: Record<string, string> = {
    "User-Agent": "campus-pyq-ping-worker",
  };
  const range = request.headers.get("Range");
  if (range) upstreamHeaders["Range"] = range;

  let upstream: Response;
  try {
    upstream = await fetch(target.url.toString(), {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });
  } catch (err) {
    logEvent("error", "pdf_upstream_fetch_failed", {
      pathname: target.url.pathname,
      error: err instanceof Error ? err.message : String(err),
    });
    return new Response("Upstream PDF fetch failed", { status: 502, headers: baseHeaders });
  }

  if (!upstream.ok && upstream.status !== 206) {
    logEvent("error", "pdf_upstream_status", {
      pathname: target.url.pathname,
      upstream_status: upstream.status,
    });
    return new Response(`Upstream asset returned ${upstream.status}`, {
      status: upstream.status === 404 ? 404 : 502,
      headers: baseHeaders,
    });
  }

  const headers = new Headers(baseHeaders);
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Disposition", `inline; filename="${target.filename}"`);
  headers.set("Cache-Control", "public, max-age=86400");
  headers.set("Accept-Ranges", upstream.headers.get("Accept-Ranges") || "bytes");
  const len = upstream.headers.get("Content-Length");
  if (len) headers.set("Content-Length", len);
  const contentRange = upstream.headers.get("Content-Range");
  if (contentRange) headers.set("Content-Range", contentRange);
  const etag = upstream.headers.get("ETag");
  if (etag) headers.set("ETag", etag);

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}

function githubHeaders(pat: string): Record<string, string> {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "campus-pyq-ping-worker",
    "Content-Type": "application/json",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
        });
      }
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "campus-pyq-ping-worker",
          repo: env.GITHUB_REPO,
          workflow: env.WORKFLOW_FILE,
          rate_limiter_bound: Boolean(env.PING_RATE_LIMITER),
          rate_limiters: {
            ping: Boolean(env.PING_RATE_LIMITER),
            pdf: Boolean(env.PDF_RATE_LIMITER),
          },
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        }
      );
    }

    if (reqUrl.pathname === "/pdf") {
      return handlePdfRequest(request, env, reqUrl);
    }

    const origin = request.headers.get("Origin");
    const headers = corsHeaders(origin, env.ALLOWED_ORIGIN);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
    }

    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGIN)) {
      logEvent("info", "ping_rejected_origin", { origin });
      return new Response(
        JSON.stringify({ status: "forbidden", error: "Origin not allowed" }),
        { status: 403, headers }
      );
    }

    if (env.PING_RATE_LIMITER) {
      const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.PING_RATE_LIMITER.limit({ key: `ping:${clientIp}` });
      if (!success) {
        logEvent("info", "ping_rate_limited", { client_ip: clientIp });
        return new Response(
          JSON.stringify({ status: "rate_limited", error: "Too many requests" }),
          { status: 429, headers }
        );
      }
    }

    let isManual = false;
    try {
      const text = await request.text();
      if (text) {
        const body = JSON.parse(text) as { manual?: unknown };
        isManual = body.manual === true;
      }
    } catch {
      // Treat malformed/empty body as non-manual automatic check
    }

    const manualCooldown = Math.max(60, parsePositiveCooldown(env.COOLDOWN_SECONDS, 5400));
    const autoCooldown = Math.max(
      manualCooldown,
      parsePositiveCooldown(env.AUTO_COOLDOWN_SECONDS, 864000)
    );
    const effectiveCooldown = isManual ? manualCooldown : autoCooldown;

    // Query GitHub Actions directly because caches.default is a no-op on *.workers.dev
    // and per-POP caches do not prevent concurrent triggers across datacenters.
    const runsUrl =
      `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/runs?per_page=1`;
    let runsResp: Response;
    try {
      runsResp = await fetch(runsUrl, {
        method: "GET",
        headers: githubHeaders(env.GITHUB_PAT),
      });
    } catch (err) {
      logEvent("error", "github_runs_fetch_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return new Response(
        JSON.stringify({ status: "error", error: "Unable to verify active workflow runs" }),
        { status: 503, headers }
      );
    }

    if (!runsResp.ok) {
      logEvent("error", "github_runs_non_ok", { github_status: runsResp.status });
      return new Response(
        JSON.stringify({ status: "error", error: "Unable to verify active workflow runs" }),
        { status: 503, headers }
      );
    }

    const runsData = (await runsResp.json()) as WorkflowRunsResponse;
    const latest = runsData.workflow_runs?.[0];
    if (latest) {
      if (ACTIVE_RUN_STATUSES.has(latest.status)) {
        logEvent("info", "ping_already_running", { run_id: latest.id, manual: isManual });
        return new Response(
          JSON.stringify({
            status: "already_running",
            run_id: latest.id,
            created_at: latest.created_at,
          }),
          { status: 200, headers }
        );
      }
      const createdMs = Date.parse(latest.created_at);
      if (!Number.isNaN(createdMs) && Date.now() - createdMs < effectiveCooldown * 1000) {
        logEvent("info", "ping_cooldown", { manual: isManual, cooldown_seconds: effectiveCooldown });
        return new Response(
          JSON.stringify({
            status: "cooldown",
            last_run_at: latest.created_at,
            cooldown_seconds: effectiveCooldown,
          }),
          { status: 200, headers }
        );
      }
    }

    const ghUrl =
      `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.WORKFLOW_FILE}/dispatches`;
    let ghResp: Response;
    try {
      ghResp = await fetch(ghUrl, {
        method: "POST",
        headers: githubHeaders(env.GITHUB_PAT),
        body: JSON.stringify({ ref: env.GITHUB_BRANCH || "main" }),
      });
    } catch (err) {
      logEvent("error", "github_dispatch_fetch_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return new Response(
        JSON.stringify({ status: "error", error: "Failed to dispatch workflow" }),
        { status: 502, headers }
      );
    }

    if (!ghResp.ok) {
      const errText = await ghResp.text();
      logEvent("error", "github_dispatch_non_ok", {
        github_status: ghResp.status,
        detail: errText.slice(0, 200),
      });
      return new Response(
        JSON.stringify({ status: "error", error: "Failed to dispatch workflow" }),
        { status: 502, headers }
      );
    }

    logEvent("info", "ping_dispatched", { manual: isManual, cooldown_seconds: effectiveCooldown });
    return new Response(
      JSON.stringify({ status: "dispatched", manual: isManual, cooldown_seconds: effectiveCooldown }),
      {
        status: 202,
        headers,
      }
    );
  },
};
