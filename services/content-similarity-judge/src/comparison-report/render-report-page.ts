/** How does the report data become one offline HTML file that runs only its own script and style? */
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { ReportPage } from "./declare-report-page";

export type PageAssets = { script: string; style: string };

const PAGE_DIR = join(import.meta.dir, "page");

export async function bundlePageAssets(): Promise<PageAssets> {
  const built = await Bun.build({
    entrypoints: [join(PAGE_DIR, "start-report.ts")], target: "browser", format: "iife", minify: true,
  });
  if (!built.success) throw new AggregateError(built.logs, "The report's script did not build");
  return { script: await built.outputs[0]!.text(), style: await Bun.file(join(PAGE_DIR, "report.css")).text() };
}

/** A browser hashes the text with LF line ends, and an inline script ends at the first closing tag it sees. */
const inlineScript = (text: string) => text.replace(/\r\n?/gu, "\n")
  .replace(/<\/(script)/giu, "<\\/$1").replace(/<!--/gu, "<\\!--");
const sourceHash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export function renderReportHtml(page: ReportPage, assets: PageAssets): string {
  const script = inlineScript(assets.script);
  const style = assets.style.replace(/\r\n?/gu, "\n");
  if (/<\/style/iu.test(style)) throw new Error("The report style must not close its own element");
  // Every "<" leaves the data block as an escape, so no fetched text can end it or open a tag.
  const data = JSON.stringify(page).replaceAll("<", "\\u003c");
  const policy = `default-src 'none'; script-src ${sourceHash(script)}; style-src ${sourceHash(style)}; `
    + "base-uri 'none'; form-action 'none'";
  const runs = [...new Set(page.about.runs.map(run => run.run_id).filter(id => /^\d+$/u.test(id)))].join(", ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Judge comparison ${runs}</title>
<style>${style}</style>
</head>
<body>
<noscript>This report draws itself with its own script, which this browser has turned off.</noscript>
<div id="report"></div>
<script type="application/json" id="report-data">${data}</script>
<script>${script}</script>
</body>
</html>
`;
}
