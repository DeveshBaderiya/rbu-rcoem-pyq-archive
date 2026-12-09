import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

interface CatalogMetrics {
  total_papers?: number;
  total_questions?: number;
  courses?: Array<{ has_syllabus?: boolean }>;
}

function injectCatalogStatsPlugin(): Plugin {
  return {
    name: "inject-catalog-stats",
    transformIndexHtml(html) {
      const catalogPath = path.resolve(__dirname, "public/data/catalog.json");
      if (!fs.existsSync(catalogPath)) return html;
      try {
        const raw = fs.readFileSync(catalogPath, "utf-8");
        const catalog = JSON.parse(raw) as CatalogMetrics;
        const papers =
          typeof catalog.total_papers === "number"
            ? catalog.total_papers.toLocaleString("en-US")
            : null;
        const questions =
          typeof catalog.total_questions === "number"
            ? catalog.total_questions.toLocaleString("en-US")
            : null;

        let out = html;
        if (papers) out = out.replaceAll("12,742", papers);
        if (questions) out = out.replaceAll("216,563", questions);

        const rawSyllabiDir = path.resolve(__dirname, "../syllabi/raw");
        if (fs.existsSync(rawSyllabiDir)) {
          const countPdfFiles = (dir: string): number => {
            let total = 0;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              if (entry.isDirectory()) total += countPdfFiles(path.join(dir, entry.name));
              else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) total += 1;
            }
            return total;
          };
          const pdfCount = countPdfFiles(rawSyllabiDir);
          if (pdfCount > 0) {
            out = out.replaceAll("53 parsed", `${pdfCount.toLocaleString("en-US")} parsed`);
          }
        } else if (Array.isArray(catalog.courses)) {
          const mappedCount = catalog.courses.filter((c) => c.has_syllabus).length;
          if (mappedCount > 0) {
            out = out.replaceAll(
              "53 parsed RBU and RCOEM official syllabus PDFs",
              `${mappedCount.toLocaleString("en-US")} syllabus-mapped RBU and RCOEM courses`
            );
          }
        }
        return out;
      } catch {
        return html;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), injectCatalogStatsPlugin()],
  base: process.env.VITE_BASE_PATH || "/projects/1249/",
  build: {
    target: "esnext",
    outDir: "dist",
  },
});
