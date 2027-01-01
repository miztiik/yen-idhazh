/** How does one run read as one self-contained page: top bar, rail and one view at a time? */
import type { ArticleSet, ShardResult, TaskName, TestSettings } from "./declare-test-contracts";
import { modelTotals, productionTotals } from "./measure-run";
import { differingAnswers, renderArticle } from "./render-article";
import { renderOverview } from "./render-overview";
import { cell, escape, headCell, marked, modelClass, table, tabbedView } from "./render-parts";
import type { PageContext } from "./render-parts";
import { fixed, modelName } from "./render-summary";
import { FONT_FACE, STYLE } from "./report-style";

export type PageLinks = { run: string; runForm: string } | null;

const TASK_TITLES: Record<TaskName, string> = { summarize: "Summary", stance: "Stance", tags: "Tags" };
const TASK_ORDER = Object.keys(TASK_TITLES) as TaskName[];

const plainTable = (head: string[], rows: string[][]) => table(head.map(name => headCell(escape(name))),
  rows.map(([first, ...rest]) => [escape(first!), ...rest.map(value => cell(escape(value)))]));

function promptsView(context: PageContext, set: ArticleSet): string {
  const captured = set.articles.find(article => article.reference)?.reference;
  const lengths = [...new Set(set.articles.flatMap(article => article.length_line ? [article.length_line] : []))];
  const card = (className: string, who: string, body: string) =>
    `<section class="card ${className}"><p class="who">${who}</p>${body}</section>`;
  const production = (body: string) => captured
    ? card("prod", `${marked(context.name(captured.model_id))} <span class="chip">production</span>`, body) : "";
  const small = (task: TaskName) => {
    const system = context.results.find(result => result.task === task)?.system_prompt;
    const extra = task === "summarize" && lengths.length
      ? `<p class="small">After the article: ${lengths.map(line => `<em>${escape(line)}</em>`).join(" / ")}</p>` : "";
    return card(context.models[0] ? modelClass(context, context.models[0]) : "",
      context.models.map(model => marked(context.name(model))).join(" "),
      `<p class="small">System message</p><pre>${escape(system ?? "No result in this run.")}</pre>${extra}`);
  };
  const panel = (task: TaskName, note: string) => `<div class="cards">${production(note)}${small(task)}</div>`;
  const header = `<header><p class="kicker">What each model was asked</p><h2 id="prompts-title">Prompts</h2>
<p class="muted">Every model gets the article as the user message, marked as untrusted text.</p></header>`;
  return tabbedView("prompts", header, [
    { key: "summary", title: "Summary", body: panel("summarize",
      `<p class="small">The request as the digest captured it, article removed</p><pre>${escape(captured?.prompt ?? "")}</pre>`) },
    { key: "stance", title: "Stance", body: panel("stance", "<p>Asked inside the summary request.</p>") },
    { key: "tags", title: "Tags", body: panel("tags", "<p>No prompt: an embedding matcher assigns tags.</p>") },
  ]);
}

function runView(context: PageContext, set: ArticleSet): string {
  const runners = TASK_ORDER.flatMap(task => {
    const host = context.results.find(result => result.task === task)?.host;
    return host ? [[TASK_TITLES[task], host.cpu_model ?? "not recorded", String(host.cpu_logical_processors ?? "-"),
      fixed(host.machine_memory_total_mib === null ? null : host.machine_memory_total_mib / 1024)]] : [];
  });
  const models = new Map(context.results.flatMap(result => result.models.map(model => [modelName(model), model.readiness] as const)));
  const weights = [...models].map(([id, ready]) => ready === null ? [context.name(id), "-", "-", "-", "-"] : [
    context.name(id), `${ready.runtime} ${ready.runtime_version}`, `${fixed(ready.weights_bytes / 1e9, 2)} GB`,
    ready.weights_sha256.slice(0, 12), `${ready.context_tokens} tokens, ${ready.cpu_threads} threads`,
  ]);
  const first = context.results[0];
  const facts = [first ? `Measured ${first.measured_at.slice(0, 16).replace("T", " ")} UTC` : "",
    first ? `commit ${first.git_sha.slice(0, 7)}` : "", set.digest_run_id ? `digest run ${set.digest_run_id}` : "typed article"];
  return `<section class="view" id="run" aria-labelledby="run-title">
<header><p class="kicker">Where and how it ran</p><h2 id="run-title">Run details</h2>
<p class="chips">${facts.filter(Boolean).map(fact => `<span class="chip code">${escape(fact)}</span>`).join("")}</p></header>
${plainTable(["Task", "Processor", "vCPUs", "Memory GiB"], runners)}
${plainTable(["Model", "Runtime", "Weights", "SHA-256", "Context"], weights)}</section>`;
}

/** The current view's rail entry, chosen by the same target that shows the view. */
function selectedRail(views: string[]): string {
  const selectors = ["body:not(:has(:target)) .rail a[href=\"#overview\"]",
    ...views.map(id => `body:has(#${id}:target,#${id} :target) .rail a[href="#${id}"]`)];
  return `${selectors.join(",")}{background:var(--console-selected);color:var(--color-text);box-shadow:inset 3px 0 0 var(--color-accent)}`;
}

function rail(context: PageContext, set: ArticleSet, views: string[]): string {
  const articles = set.articles.map((article, index) => {
    const differences = differingAnswers(context, article);
    return `<a href="#article-${index + 1}"><span class="num">${index + 1}</span><span class="label">${escape(article.title)}`
      + `${differences ? `<br><span class="small badge">${differences} differ</span>` : ""}</span></a>`;
  }).join("");
  return `<style>${selectedRail(views)}</style><nav class="rail" aria-label="Report sections">
<a href="#overview">Overview</a><p class="kicker group">Articles</p>${articles}
<a href="#prompts">Prompts</a><a href="#run">Run details</a></nav>`;
}

export function renderReportPage(input: {
  results: readonly ShardResult[]; set: ArticleSet; settings: TestSettings; labels: Record<string, string>;
  missing: readonly TaskName[]; links: PageLinks; fullText: boolean; reportId: string;
  /** The console stylesheets to embed; null links the copies the site build stages beside the page. */
  inlineCss: string | null;
}): string {
  const { results, set, settings, labels, missing, links, fullText, reportId, inlineCss } = input;
  const context: PageContext = {
    results, labels, fullText, excerptChars: settings.excerpt_chars, runLink: links?.run ?? null,
    models: [...new Set(results.flatMap(result => result.models.map(modelName)))],
    name: id => settings.model_names[id] ?? id,
  };
  const production = productionTotals(set);
  const totals = context.models.map(model => modelTotals(results, set, model, labels));
  const small = context.models.map(context.name).join(", ") || "Small models";
  const title = production ? `${small} vs ${context.name(production.model)}` : `${small} on your article`;
  const views = ["overview", ...set.articles.map((_, index) => `article-${index + 1}`), "prompts", "run"];
  const stylesheets = inlineCss === null
    ? `<link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../frame.css"><link rel="stylesheet" href="../site-bar.css">`
    : `<style>${inlineCss}</style>`;
  return `<!doctype html>
<html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex"><title>${escape(`${reportId} - ${title}`)}</title>
<link rel="icon" href="../../favicon.svg">${stylesheets}<style>${FONT_FACE}${STYLE}</style></head>
<body><div><div class="frame"><div class="frame-content"><div data-surface="operator">
<header class="site-bar bar"><button type="button" class="menu-button" popovertarget="site-menu" aria-label="Menu" title="Menu"><span class="burger" aria-hidden="true"><i></i><i></i><i></i></span></button>
<nav id="site-menu" class="site-menu" popover aria-label="Site menu"><a href="../../curious-chat/">Kurious</a><a href="../../console/">Console</a><a href="../../docs/">Docs</a><a href="./">Labs</a><a href="../../">Today's digest</a></nav>
<a class="wordmark" href="../../">Yen Idhazh</a><span class="bar-rule" aria-hidden="true"></span><span class="bar-label">Labs</span>
<span class="chip code">Report ${escape(reportId)}</span><span class="spacer"></span>
${links ? `<a class="chip" href="${escape(links.run)}">This run</a><a class="chip" href="${escape(links.runForm)}">Run with your article</a>` : ""}</header>
<div class="shell">${rail(context, set, views)}
<main>
${renderOverview(context, { set, totals, production, missing })}
${set.articles.map((article, index) => renderArticle(context, article, index, set.articles.length)).join("\n")}
${promptsView(context, set)}
${runView(context, set)}
</main></div>
</div></div></div></div></body></html>
`;
}
