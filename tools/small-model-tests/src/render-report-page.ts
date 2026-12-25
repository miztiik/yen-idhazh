/** How does one run read as one self-contained page comparing each model with production? */
import type { Answer, ArticleSet, ShardResult, TaskName, TestSettings } from "./declare-test-contracts";
import { chosenTags, escape, findModel, record, renderArticle, seconds } from "./render-article";
import type { PageContext } from "./render-article";
import { fixed, median, modelName } from "./render-summary";

export type PageLinks = { run: string; runForm: string } | null;

const TASK_TITLES: Record<TaskName, string> = { summarize: "Summary", stance: "Stance", tags: "Tags" };
const TASK_ORDER = Object.keys(TASK_TITLES) as TaskName[];

// Every colour, size and space is a site token; the site build stages tokens.css one level above the page.
const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:var(--text-base)/var(--leading-base) system-ui,sans-serif}
main{max-width:var(--frame-reading);margin:0 auto;padding:var(--space-5) var(--space-4) var(--space-7)}
h1{margin:0 0 var(--space-1);font-size:var(--text-2xl);line-height:var(--leading-2xl)}
h2{margin:var(--space-7) 0 var(--space-2);border-bottom:1px solid var(--color-rule);padding-bottom:var(--space-1);font-size:var(--text-xl);line-height:var(--leading-xl)}
h3{margin:var(--space-5) 0 var(--space-2);font-size:var(--text-lg);line-height:var(--leading-lg)}h4{margin:var(--space-2) 0}
a{color:var(--color-accent)}a:focus-visible,summary:focus-visible{outline:2px solid var(--color-focus);outline-offset:2px}
.muted{color:var(--color-text-secondary);font-size:var(--text-sm)}.warn{color:var(--band-low)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:var(--text-sm)}
th,td{border-bottom:1px solid var(--color-rule);padding:var(--space-1) var(--space-2);text-align:left;vertical-align:top}
th .muted{font-weight:normal}
.differs{background:var(--tint-accent);box-shadow:inset 3px 0 0 var(--color-accent)}
.mark{font-size:var(--text-xs);font-weight:600;color:var(--color-accent-strong)}
.failed{background:var(--tint-bad)}
.models{display:grid;grid-template-columns:repeat(auto-fit,minmax(18rem,1fr));gap:var(--space-3)}
.card{background:var(--color-surface);border:1px solid var(--color-rule);border-radius:var(--radius-md);padding:var(--space-3) var(--space-4);min-width:0}
.card h4{margin-top:0}
.source{background:var(--color-surface-sunken);border-radius:var(--radius-md);margin:var(--space-2) 0;padding:var(--space-2) var(--space-4);max-width:68ch}
details{margin:var(--space-2) 0}summary{cursor:pointer}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:var(--text-sm);background:var(--color-surface-sunken);border-radius:var(--radius-md);padding:var(--space-3)}`;

const table = (head: string[], rows: string[][]) => `<div class="scroll"><table>
<thead><tr>${head.map(cell => `<th scope="col">${escape(cell)}</th>`).join("")}</tr></thead>
<tbody>${rows.map(([first, ...rest]) => `<tr><th scope="row">${escape(first!)}</th>${rest.map(cell => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

const mean = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
const known = (values: (number | null | undefined)[]) => values.filter((value): value is number => typeof value === "number");
const gigabytes = (bytes: (number | null | undefined)[]) =>
  known(bytes).length ? `${fixed(Math.max(...known(bytes)) / 1e9)} GB` : "not recorded";

/** One model's average time and middle speed on one task, over the replies that came out right. */
function speed(context: PageContext, task: TaskName, model: string): string {
  const answers = findModel(context.results, task, model)?.answers ?? [];
  if (answers.length === 0) return "no result";
  const usable = answers.filter(answer => answer.answer !== null);
  const failed = answers.length - usable.length;
  const cost = usable.length
    ? `${fixed(mean(usable.map(seconds)))} s, ${fixed(median(usable.map(answer => answer.timings?.predicted_per_second)))} tok/s`
    : "";
  return [cost, failed ? `${failed} of ${answers.length} failed` : ""].filter(Boolean).join("; ");
}

function speedTable(context: PageContext, set: ArticleSet): string {
  const references = set.articles.flatMap(article => article.reference ? [article.reference] : []);
  const production = references[0];
  const reference = (cell: string) => production ? [cell] : [];
  const summaryMs = mean(known(references.map(answer => answer.summary_ms)));
  const entries = (model: string) => context.results.flatMap(result => result.models.filter(entry => modelName(entry) === model));
  const rows = [
    ["Summary", ...reference(`${fixed(summaryMs === null ? null : summaryMs / 1000)} s, ${
      fixed(median(references.map(answer => answer.decode_tokens_per_s)))} tok/s`),
      ...context.models.map(model => speed(context, "summarize", model))],
    ["Stance", ...reference("in the summary call"), ...context.models.map(model => speed(context, "stance", model))],
    ["Tags", ...reference("embedding matcher, not timed"), ...context.models.map(model => speed(context, "tags", model))],
    ["Model load", ...reference("not recorded"), ...context.models.map(model => {
      const loads = known(entries(model).map(entry => entry.readiness?.load_ms));
      return loads.length ? `${fixed(mean(loads)! / 1000)} s` : "not recorded";
    })],
    ["Peak memory", ...reference(gigabytes(references.map(answer => answer.peak_memory_bytes))),
      ...context.models.map(model => gigabytes(entries(model).map(entry => entry.peak_memory_bytes)))],
  ];
  const head = ["Per article", ...production ? [`${context.name(production.model_id)} (production)`] : [],
    ...context.models.map(context.name)];
  return table(head, rows);
}

/** How often a model gave production's stance and tags on the same articles. */
function agreement(context: PageContext, set: ArticleSet, model: string): string {
  let stanceSame = 0, stanceTotal = 0, tagSame = 0, tagTotal = 0;
  let production = "";
  for (const article of set.articles) {
    const reference = article.reference;
    if (!reference) continue;
    production = context.name(reference.model_id);
    const find = (task: TaskName): Answer | undefined =>
      findModel(context.results, task, model)?.answers.find(answer => answer.article_id === article.id);
    const stance = find("stance")?.answer;
    if (stance && reference.stances) {
      for (const [axis, value] of Object.entries(reference.stances)) {
        stanceTotal += 1;
        if (record(stance.stances)[axis] === value) stanceSame += 1;
      }
    }
    const tagged = find("tags");
    if (tagged?.answer) {
      tagTotal += 1;
      if (chosenTags(tagged).sort().join() === [...reference.tags].sort().join()) tagSame += 1;
    }
  }
  if (!production) return "";
  return `<li>${escape(context.name(model))} gives ${escape(production)}'s stance on ${stanceSame} of ${stanceTotal} questions`
    + ` and its tags on ${tagSame} of ${tagTotal} articles.</li>`;
}

const block = (title: string, body: string) => `<details><summary>${title}</summary>${body}</details>`;

function prompts(context: PageContext, set: ArticleSet): string {
  const captured = set.articles.find(article => article.reference)?.reference;
  const lengths = [...new Set(set.articles.flatMap(article => article.length_line ? [article.length_line] : []))];
  const small = (task: TaskName) => {
    const system = context.results.find(result => result.task === task)?.system_prompt;
    return `<h4>${escape(context.models.map(context.name).join(", "))}: system message</h4><pre>${escape(system ?? "No result in this run.")}</pre>`;
  };
  const production = (body: string) => captured ? `<h4>${escape(context.name(captured.model_id))} (production)</h4>${body}` : "";
  return `<section aria-labelledby="prompts"><h2 id="prompts">Prompts</h2>
<p class="muted">Every model gets the article as the user message, marked as untrusted text.</p>
${block("Summary", production(`<p>The request as the digest captured it, article removed:</p><pre>${escape(captured?.prompt ?? "")}</pre>`)
    + small("summarize") + (lengths.length ? `<p>After the article: ${lengths.map(line => `<em>${escape(line)}</em>`).join(" / ")}</p>` : ""))}
${block("Stance", production("<p>Asked inside the summary request above.</p>") + small("stance"))}
${block("Tags", production("<p>No prompt: an embedding matcher assigns tags.</p>") + small("tags"))}</section>`;
}

function runDetails(context: PageContext, settings: TestSettings): string {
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
  const benchmarks = settings.engine_benchmark ? context.results.flatMap(result => result.models.flatMap(model =>
    model.engine_speed ? [[`${TASK_TITLES[result.task]}: ${context.name(modelName(model))}`,
      fixed(model.engine_speed.prefill_tokens_per_second), fixed(model.engine_speed.decode_tokens_per_second)]] : [])) : [];
  return `<section aria-labelledby="run"><h2 id="run">Run details</h2>
${block("Machines and model files", table(["Task", "Processor", "vCPUs", "Memory GiB"], runners)
    + table(["Model", "Runtime", "Weights", "SHA-256", "Context"], weights)
    + (benchmarks.length ? table(["Runtime benchmark", "Prefill tok/s", "Decode tok/s"], benchmarks) : ""))}</section>`;
}

export function renderReportPage(input: {
  results: readonly ShardResult[]; set: ArticleSet; settings: TestSettings; labels: Record<string, string>;
  missing: readonly TaskName[]; links: PageLinks; fullText: boolean;
}): string {
  const { results, set, settings, labels, missing, links, fullText } = input;
  const context: PageContext = {
    results, labels, fullText, excerptChars: settings.excerpt_chars, runLink: links?.run ?? null,
    models: [...new Set(results.flatMap(result => result.models.map(modelName)))],
    name: id => settings.model_names[id] ?? id,
  };
  const first = results[0];
  const reference = set.articles.find(article => article.reference)?.reference;
  const small = context.models.map(context.name).join(", ") || "Small models";
  const title = reference ? `${small} vs ${context.name(reference.model_id)}` : `${small} on your article`;
  const agreements = context.models.map(model => agreement(context, set, model)).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex"><title>${escape(title)}</title>
<link rel="icon" href="../../favicon.svg"><link rel="stylesheet" href="../tokens.css"><style>${STYLE}</style></head>
<body><main>
<header><h1>${escape(title)}</h1>
<p>Test results, not news. The replies are model output and can be wrong.</p>
${reference ? `<p class="muted">${escape(context.name(reference.model_id))} is the production model. Its answers and times come from digest run ${escape(set.digest_run_id ?? "")}, where it ran beside other work, so compare its speed loosely.</p>` : ""}
${first ? `<p class="muted">Measured ${escape(first.measured_at.slice(0, 16).replace("T", " "))} UTC at commit ${escape(first.git_sha.slice(0, 7))}.</p>` : ""}
${links ? `<p><a href="${escape(links.run)}">This run</a> &middot; <a href="${escape(links.runForm)}">Run it with your own article</a></p>` : ""}
<ol>${set.articles.map((article, index) => `<li><a href="#article-${index + 1}">${escape(article.title)}</a></li>`).join("")}</ol>
${missing.length ? `<p class="warn">No result for: ${escape(missing.map(task => TASK_TITLES[task]).join(", "))}.</p>` : ""}</header>
<section aria-labelledby="speed"><h2 id="speed">Time and speed</h2>
${speedTable(context, set)}
<p class="muted">Time is the average per article and tok/s the middle value, over usable replies.</p>
${agreements ? `<ul>${agreements}</ul>` : ""}</section>
${set.articles.map((article, index) => renderArticle(context, article, index)).join("")}
${prompts(context, set)}
${runDetails(context, settings)}
</main></body></html>
`;
}
