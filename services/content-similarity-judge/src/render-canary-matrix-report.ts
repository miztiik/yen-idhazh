/** How do the report's tabs become one offline page that runs only its own script and style? */
import { createHash } from "node:crypto";
import { html, raw } from "hono/html";
import { RULINGS_VERSION, type ReportRun } from "./declare-canary-report";
import { renderCases, renderHistory, renderProgress, renderReasons } from "./render-report-evidence-tabs";
import { utc } from "./render-report-parts";
import { renderRulings } from "./render-report-ruling-tab";
import { renderLines, renderOverview } from "./render-report-score-tabs";
import type { ReportModel } from "./summarize-canary-report";

export type ReportAssets = { css: string; client: string };

const sourceHash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export async function renderCanaryMatrixReport(
  model: ReportModel, history: readonly ReportRun[], assets: ReportAssets,
): Promise<string> {
  // A browser hashes the page's text with LF line ends, so the policy must hash the same text.
  const css = assets.css.replace(/\r\n?/gu, "\n");
  const client = assets.client.replace(/\r\n?/gu, "\n");
  const policy = `default-src 'none'; script-src ${sourceHash(client)}; style-src ${sourceHash(css)}; `
    + "base-uri 'none'; form-action 'none'";
  const data = JSON.stringify({
    storageKey: `matrix-rulings:${model.input_sha256}`, rulingsVersion: RULINGS_VERSION, rulings: model.rulings,
  }).replaceAll("<", "\\u003c");
  const { ruled, queued } = model.coverage;
  const tabs = [
    ["overview", html`Overview`, renderOverview(model)],
    ["line", html`Line`, renderLines(model)],
    ["rulings", html`Rulings <span class="count" data-tab-count>${ruled}/${queued}</span>`, renderRulings(model)],
    ["cases", html`Cases`, renderCases(model)],
    ["reasons", html`Reasons`, renderReasons(model)],
    ["progress", html`Progress`, renderProgress(model)],
    ["history", html`History`, renderHistory(model, history)],
  ] as const;
  const page = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${raw(policy)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Judge comparison ${model.run_ids.join(", ")}</title>
<style>${raw(css)}</style>
</head>
<body>
<header class="masthead">
  <h1>Judge comparison</h1>
  <p class="meta">Rendered ${utc(model.rendered_at)}. Private: holds published article text.</p>
  <p class="unsaved" data-unsaved role="status" hidden></p>
</header>
<nav class="tabs" role="tablist" aria-label="Report sections">${tabs.map(([key, label], at) =>
    html`<button type="button" role="tab" id="tab-${key}" data-tab="${key}" aria-controls="panel-${key}" aria-selected="${at === 0 ? "true" : "false"}">${label}</button>`)}</nav>
<main>${tabs.map(([key, , body]) =>
    html`<section role="tabpanel" id="panel-${key}" aria-labelledby="tab-${key}" tabindex="0">${body}</section>`)}</main>
<script type="application/json" id="report-data">${raw(data)}</script>
<script>${raw(client)}</script>
</body>
</html>
`;
  return String(await page);
}
