import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { isAllowedOrigin, parseAllowedReleasePdf, type Env } from "./index";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    GITHUB_PAT: "test-pat",
    GITHUB_REPO: "deveshbaderiya/rbu-rcoem-pyq-archive",
    GITHUB_BRANCH: "main",
    WORKFLOW_FILE: "check-ftp.yml",
    ALLOWED_ORIGIN: "https://deveshbaderiya.github.io",
    COOLDOWN_SECONDS: "5400",
    AUTO_COOLDOWN_SECONDS: "864000",
    ...overrides,
  };
}

describe("origin & PDF URL validation", () => {
  it("allows configured origin and localhost/127.0.0.1 only", () => {
    const allowed = "https://deveshbaderiya.github.io";
    expect(isAllowedOrigin(allowed, allowed)).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173", allowed)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4173", allowed)).toBe(true);
    expect(isAllowedOrigin("http://localhost:evil.com", allowed)).toBe(false);
    expect(isAllowedOrigin("https://evil.example", allowed)).toBe(false);
    expect(isAllowedOrigin(null, allowed)).toBe(false);
  });

  it("enforces release PDF allowlist, rejects legacy campus-pyq-archive, and strips query strings", () => {
    const repo = "deveshbaderiya/rbu-rcoem-pyq-archive";
    const parsed = parseAllowedReleasePdf(
      "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/os%20paper.pdf?token=leak",
      repo
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.url.toString()).toBe(
      "https://github.com/DeveshBaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/os%20paper.pdf"
    );
    expect(parsed?.filename).toBe("os_20paper.pdf");

    expect(
      parseAllowedReleasePdf(
        "https://github.com/deveshbaderiya/campus-pyq-archive/releases/download/pyqs-be-2025/os.pdf",
        repo
      )
    ).toBeNull();
    expect(
      parseAllowedReleasePdf(
        "https://github.com/other/rbu-rcoem-pyq-archive/releases/download/tag/os.pdf",
        repo
      )
    ).toBeNull();
  });
});

describe("worker endpoints", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns /health JSON status including rate_limiters", async () => {
    const env = makeEnv({
      PING_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
      PDF_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    });
    const resp = await worker.fetch(new Request("https://worker.example/health"), env);
    expect(resp.status).toBe(200);
    expect(resp.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body).toEqual({
      status: "ok",
      service: "campus-pyq-ping-worker",
      repo: env.GITHUB_REPO,
      workflow: env.WORKFLOW_FILE,
      rate_limiter_bound: true,
      rate_limiters: {
        ping: true,
        pdf: true,
      },
    });
  });

  it("streams /pdf 206 Range responses with security, Vary: Origin, Range, and allowed Origin CORS", async () => {
    const targetUrl =
      "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/sample.pdf?extra=1";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 206,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": "4",
          "Content-Range": "bytes 0-3/100",
          ETag: '"etag-1"',
        },
      })
    );

    const resp = await worker.fetch(
      new Request(`https://worker.example/pdf?url=${encodeURIComponent(targetUrl)}`, {
        headers: {
          Origin: "https://deveshbaderiya.github.io",
          Range: "bytes=0-3",
        },
      }),
      makeEnv()
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [fetchedUrl, fetchedInit] = fetchMock.mock.calls[0];
    expect(fetchedUrl).toBe(
      "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/sample.pdf"
    );
    expect((fetchedInit?.headers as Record<string, string>)["Range"]).toBe("bytes=0-3");

    expect(resp.status).toBe(206);
    expect(resp.headers.get("Content-Type")).toBe("application/pdf");
    expect(resp.headers.get("Content-Disposition")).toBe('inline; filename="sample.pdf"');
    expect(resp.headers.get("Content-Range")).toBe("bytes 0-3/100");
    expect(resp.headers.get("Vary")).toBe("Origin, Range");
    expect(resp.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(resp.headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
    expect(resp.headers.get("Access-Control-Allow-Origin")).toBe("https://deveshbaderiya.github.io");
  });

  it("omits Access-Control-Allow-Origin on /pdf for unauthorized or missing origins", async () => {
    const targetUrl =
      "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/sample.pdf";
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 })
    );

    const unauthorized = await worker.fetch(
      new Request(`https://worker.example/pdf?url=${encodeURIComponent(targetUrl)}`, {
        headers: { Origin: "https://evil.example" },
      }),
      makeEnv()
    );
    expect(unauthorized.status).toBe(200);
    expect(unauthorized.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(unauthorized.headers.get("Vary")).toBe("Origin, Range");

    const localhost = await worker.fetch(
      new Request(`https://worker.example/pdf?url=${encodeURIComponent(targetUrl)}`, {
        headers: { Origin: "http://localhost:5173" },
      }),
      makeEnv()
    );
    expect(localhost.status).toBe(200);
    expect(localhost.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
  });

  it("enforces PDF_RATE_LIMITER on /pdf and returns 429 when exceeded", async () => {
    const limitMock = vi.fn(async () => ({ success: false }));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const targetUrl =
      "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/sample.pdf";

    const resp = await worker.fetch(
      new Request(`https://worker.example/pdf?url=${encodeURIComponent(targetUrl)}`, {
        headers: {
          Origin: "https://deveshbaderiya.github.io",
          "CF-Connecting-IP": "5.6.7.8",
        },
      }),
      makeEnv({ PDF_RATE_LIMITER: { limit: limitMock } })
    );

    expect(resp.status).toBe(429);
    expect(limitMock).toHaveBeenCalledWith({ key: "pdf:5.6.7.8" });
    expect(resp.headers.get("Access-Control-Allow-Origin")).toBe("https://deveshbaderiya.github.io");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns allowed-origin CORS headers when /pdf upstream fetch throws", async () => {
    const targetUrl =
      "https://github.com/deveshbaderiya/rbu-rcoem-pyq-archive/releases/download/pyqs-be-2025/sample.pdf";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network reset"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const resp = await worker.fetch(
      new Request(`https://worker.example/pdf?url=${encodeURIComponent(targetUrl)}`, {
        headers: { Origin: "https://deveshbaderiya.github.io" },
      }),
      makeEnv()
    );

    expect(resp.status).toBe(502);
    expect(resp.headers.get("Access-Control-Allow-Origin")).toBe("https://deveshbaderiya.github.io");
    expect(resp.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("rejects POST / from invalid or missing Origin with 403", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "log").mockImplementation(() => {});

    const resp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      }),
      makeEnv()
    );

    expect(resp.status).toBe(403);
    expect(resp.headers.get("Vary")).toBe("Origin");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces PING_RATE_LIMITER and returns 429 when exceeded", async () => {
    const limitMock = vi.fn(async () => ({ success: false }));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "log").mockImplementation(() => {});

    const resp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: {
          Origin: "https://deveshbaderiya.github.io",
          "CF-Connecting-IP": "1.2.3.4",
        },
      }),
      makeEnv({ PING_RATE_LIMITER: { limit: limitMock } })
    );

    expect(resp.status).toBe(429);
    expect(limitMock).toHaveBeenCalledWith({ key: "ping:1.2.3.4" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when GitHub runs check fails instead of dispatching", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("rate limited", { status: 403 })
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const resp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: { Origin: "https://deveshbaderiya.github.io" },
        body: JSON.stringify({ manual: true }),
      }),
      makeEnv()
    );

    expect(resp.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = (await resp.json()) as Record<string, unknown>;
    expect(body.status).toBe("error");
  });

  it("sanitizes upstream dispatch errors without leaking raw GitHub response text", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response("secret-upstream-detail", { status: 500 }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const resp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: { Origin: "http://localhost:5173" },
        body: JSON.stringify({ manual: true }),
      }),
      makeEnv()
    );

    expect(resp.status).toBe(502);
    expect(resp.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:5173");
    const text = await resp.text();
    expect(text).not.toContain("secret-upstream-detail");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to default cooldowns when COOLDOWN_SECONDS or AUTO_COOLDOWN_SECONDS is NaN/invalid", async () => {
    const recentIso = new Date(Date.now() - 10_000).toISOString();
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            workflow_runs: [{ id: 99, status: "completed", created_at: recentIso }],
          }),
          { status: 200 }
        )
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    const manualResp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: { Origin: "https://deveshbaderiya.github.io" },
        body: JSON.stringify({ manual: true }),
      }),
      makeEnv({ COOLDOWN_SECONDS: "not-a-number", AUTO_COOLDOWN_SECONDS: "-5" })
    );
    expect(manualResp.status).toBe(200);
    expect(await manualResp.json()).toMatchObject({
      status: "cooldown",
      cooldown_seconds: 5400,
    });

    const autoResp = await worker.fetch(
      new Request("https://worker.example/", {
        method: "POST",
        headers: { Origin: "https://deveshbaderiya.github.io" },
        body: JSON.stringify({ manual: false }),
      }),
      makeEnv({ COOLDOWN_SECONDS: "0", AUTO_COOLDOWN_SECONDS: "NaN" })
    );
    expect(autoResp.status).toBe(200);
    expect(await autoResp.json()).toMatchObject({
      status: "cooldown",
      cooldown_seconds: 864000,
    });
  });
});
