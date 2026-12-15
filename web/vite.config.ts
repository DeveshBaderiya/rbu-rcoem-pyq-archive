import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

interface CatalogMetrics {
  total_courses?: number;
  total_papers?: number;
  total_questions?: number;
  courses?: Array<{ has_syllabus?: boolean }>;
}

const FALLBACK_METRICS = {
  totalCourses: 1834,
  totalPapers: 12742,
  totalQuestions: 213856,
  syllabiCount: 110,
};

function countPdfFiles(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += countPdfFiles(path.join(dir, entry.name));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) total += 1;
  }
  return total;
}

function tryOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

function updateCspMeta(html: string, isDevServer: boolean): string {
  const cspMetaRe =
    /(<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=["'])([^"']*)(["'][^>]*>)/i;
  const match = html.match(cspMetaRe);
  if (!match) return html;

  const directives = match[2]
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

  const workerOrigin = tryOrigin(process.env.VITE_PING_WORKER_URL);
  const gistOrigin = tryOrigin(process.env.VITE_STATUS_GIST_URL);

  // Collect hashes of non-JSON-LD inline scripts so strict CSP stays valid in production builds
  const scriptHashes: string[] = [];
  const inlineScriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let scriptMatch: RegExpExecArray | null;
  while ((scriptMatch = inlineScriptRe.exec(html)) !== null) {
    const attrs = scriptMatch[1] || "";
    const body = scriptMatch[2] || "";
    if (/\bsrc\s*=/.test(attrs)) continue;
    if (/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
    if (!body.trim()) continue;
    const digest = crypto.createHash("sha256").update(body).digest("base64");
    scriptHashes.push(`'sha256-${digest}'`);
  }

  const nextDirectives = directives.map((directive) => {
    const tokens = directive.split(/\s+/);
    const name = tokens[0]?.toLowerCase();
    const values = new Set(tokens.slice(1));

    if (name === "script-src") {
      if (isDevServer) {
        values.add("'unsafe-inline'");
      } else {
        for (const hashToken of scriptHashes) values.add(hashToken);
      }
    } else if (name === "connect-src") {
      if (isDevServer) {
        values.add("ws:");
        values.add("http:");
      }
      if (workerOrigin) values.add(workerOrigin);
      if (gistOrigin) values.add(gistOrigin);
    } else if (name === "frame-src") {
      if (workerOrigin) values.add(workerOrigin);
    }

    return `${tokens[0]} ${Array.from(values).join(" ")}`;
  });

  const updatedPolicy = nextDirectives.join("; ");
  return html.replace(cspMetaRe, `$1${updatedPolicy}$3`);
}

function injectCatalogStatsPlugin(): Plugin {
  return {
    name: "inject-catalog-stats",
    transformIndexHtml(html, ctx) {
      let totalCourses = FALLBACK_METRICS.totalCourses;
      let totalPapers = FALLBACK_METRICS.totalPapers;
      let totalQuestions = FALLBACK_METRICS.totalQuestions;
      let syllabiCount = FALLBACK_METRICS.syllabiCount;

      const catalogPath = path.resolve(__dirname, "public/data/catalog.json");
      let catalog: CatalogMetrics | null = null;
      if (fs.existsSync(catalogPath)) {
        try {
          catalog = JSON.parse(fs.readFileSync(catalogPath, "utf-8")) as CatalogMetrics;
          if (typeof catalog.total_courses === "number") {
            totalCourses = catalog.total_courses;
          } else if (Array.isArray(catalog.courses) && catalog.courses.length > 0) {
            totalCourses = catalog.courses.length;
          }
          if (typeof catalog.total_papers === "number") totalPapers = catalog.total_papers;
          if (typeof catalog.total_questions === "number") totalQuestions = catalog.total_questions;
        } catch {
          // Keep fallback metrics if catalog.json is malformed
        }
      }

      const rawSyllabiDir = path.resolve(__dirname, "../syllabi/raw");
      if (fs.existsSync(rawSyllabiDir)) {
        try {
          const pdfCount = countPdfFiles(rawSyllabiDir);
          if (pdfCount > 0) syllabiCount = pdfCount;
        } catch {
          // Keep fallback syllabi count
        }
      } else if (catalog && Array.isArray(catalog.courses)) {
        const mappedCount = catalog.courses.filter((c) => c.has_syllabus).length;
        if (mappedCount > 0) syllabiCount = mappedCount;
      }

      let out = html
        .replaceAll("__TOTAL_COURSES__", totalCourses.toLocaleString("en-US"))
        .replaceAll("__TOTAL_PAPERS__", totalPapers.toLocaleString("en-US"))
        .replaceAll("__TOTAL_QUESTIONS__", totalQuestions.toLocaleString("en-US"))
        .replaceAll("__SYLLABI_COUNT__", syllabiCount.toLocaleString("en-US"));

      out = updateCspMeta(out, Boolean(ctx.server));
      return out;
    },
  };
}

export default defineConfig({
  plugins: [react(), injectCatalogStatsPlugin()],
  base: process.env.VITE_BASE_PATH || "/projects/1249/",
  build: {
    target: "es2020",
    outDir: "dist",
  },
});
