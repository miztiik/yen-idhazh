/** How do one run's shard results read as one self-contained report page? */
import type { Answer, ModelResult, ShardResult, TaskName, TestSettings } from "./declare-test-contracts";
import { fixed, modelName, speedCells } from "./render-summary";

export type PageLinks = { run: string; runForm: string } | null;

const escape = Bun.escapeHTML;
const TASK_TITLES: Record<TaskName, string> = { summarize: "Summaries", stance: "Stances", tags: "Tags" };

// Every colour, size and space is a site token; the site build stages tokens.css one level above the page.
const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:var(--text-base)/var(--leading-base) system-ui,sans-serif}
main{max-width:var(--frame-reading);margin:0 auto;padding:var(--space-5) var(--space-4) var(--space-7)}
h1{margin:0 0 var(--space-1)}h2{margin:var(--space-7) 0 var(--space-3);border-bottom:1px solid var(--color-rule);padding-bottom:var(--space-1)}
a{color:var(--color-accent)}a:focus-visible,summary:focus-visible{outline:2px solid var(--color-focus);outline-offset:2px}
.muted{color:var(--color-text-secondary)}.warn{color:var(--band-low)}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:var(--text-sm)}
th,td{border-bottom:1px solid var(--color-rule);padding:var(--space-1) var(--space-2);text-align:left;white-space:nowrap}
.models{display:grid;grid-template-columns:repeat(auto-fit,minmax(18rem,1fr));gap:var(--space-3)}
.card{background:var(--color-surface);border:1px solid var(--color-rule);border-radius:var(--radius-md);padding:var(--space-3) var(--space-4);min-width:0}
.card h4{margin:0 0 var(--space-2)}dl{margin:0}dl div{display:flex;justify-content:space-between;gap:var(--space-4)}dd{margin:0;text-align:right}
pre{white-space:pre-wrap;overflow-wrap:anywhere}`;

const table = (caption: string, head: string[], rows: string[][]) => `<div class="scroll"><table>
<caption class="muted">${escape(caption)}</caption>
<thead><tr>${head.map(cell => `<th scope="col">${escape(cell)}</th>`).join("")}</tr></thead>
<tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

function renderValue(task: TaskName, answer: Answer): string {
  if (answer.answer === null) {
    const reason = answer.error ?? "The reply did not match the schema.";
    return `<p class="warn">${escape(reason)}</p>${answer.reply ? `<pre>${escape(answer.reply)}</pre>` : ""}`;
  }
  if (task === "summarize") {
    const paragraphs = String(answer.answer.summary).split(/\n{2,}/u);
    return `<p><strong>${escape(String(answer.answer.title))}</strong></p>${paragraphs.map(text => `<p>${escape(text)}</p>`).join("")}`;
  }
  if (task === "stance") {
    return `<dl>${Object.entries(record(answer.answer.stances)).map(([axis, value]) =>
      `<div><dt>${escape(axis.replace(/^stance-on-/u, ""))}</dt><dd>${escape(String(value))}</dd></div>`).join("")}</dl>`;
  }
  const chosen = Object.entries(record(answer.answer.tags)).filter(([, value]) => value === true).map(([tag]) => tag);
  return `<p>${chosen.length ? escape(chosen.join(", ")) : "No tags"}</p>`;
}

function renderCard(task: TaskName, model: ModelResult, answer: Answer | undefined): string {
  if (answer === undefined) {
    return `<section class="card"><h4>${escape(modelName(model))}</h4><p class="warn">${escape(model.error ?? "No reply")}</p></section>`;
  }
  const meter = [
    answer.timings && `first text ${fixed(answer.timings.prompt_ms / 1000)} s`,
    answer.timings && `${fixed(answer.timings.predicted_per_second)} tokens/s`,
    `${fixed(answer.wall_ms / 1000)} s in all`,
    answer.usage && `${answer.usage.completion_tokens} tokens out`,
    answer.finish_reason === "length" && "cut at the token limit",
  ].filter(Boolean).join(" &middot; ");
  return `<section class="card"><h4>${escape(modelName(model))}</h4>${renderValue(task, answer)}<p class="muted">${meter}</p></section>`;
}

function renderTask(result: ShardResult, settings: TestSettings): string {
  const articles = new Map(result.models.flatMap(model => model.answers.map(answer => [answer.article_id, answer])));
  const examples = new Map(settings.examples.map(example => [example.id, example.text]));
  const blocks = [...articles.values()].map(article => {
    const text = article.source === "example" ? examples.get(article.article_id) : undefined;
    const origin = article.source === "example" ? "Fictional test article" : `Your article, ${article.input_chars} characters`;
    return `<article><h3>${escape(article.title)}</h3><p class="muted">${origin}</p>
${text ? `<details><summary>Article text</summary><p>${escape(text)}</p></details>` : ""}
<div class="models">${result.models.map(model =>
      renderCard(result.task, model, model.answers.find(answer => answer.article_id === article.article_id))).join("")}</div></article>`;
  });
  return `<section aria-labelledby="${result.task}"><h2 id="${result.task}">${TASK_TITLES[result.task]}</h2>${blocks.join("")
    || result.models.map(model => renderCard(result.task, model, undefined)).join("")}</section>`;
}

export function renderReportPage(results: readonly ShardResult[], input: {
  settings: TestSettings; missing: readonly TaskName[]; links: PageLinks;
}): string {
  const { settings, missing, links } = input;
  const first = results[0];
  const speeds = results.flatMap(result => result.models.map(model => {
    const cell = speedCells(model);
    return [result.task, modelName(model), cell.load_s, cell.peak_gb,
      cell.bench_prefill, cell.bench_decode, cell.first_text_s, cell.decode, cell.valid];
  }));
  // Runner processors differ between jobs, so speeds are read per task against the one that ran it.
  const processors = new Map<string, TaskName[]>();
  for (const result of results) {
    const cpu = result.host?.cpu_model ?? "not recorded";
    processors.set(cpu, [...processors.get(cpu) ?? [], result.task]);
  }
  const runners = [...processors].map(([cpu, tasks]) => `${cpu} (${tasks.join(", ")})`).join("; ");
  const models = new Map(results.flatMap(result => result.models.map(model => [modelName(model), model.readiness] as const)));
  const weights = [...models].map(([name, ready]) => ready === null ? [name, "-", "-", "-", "-", "-"] : [
    name, `${ready.runtime} ${ready.runtime_version}`, fixed(ready.weights_bytes / 1e9, 2),
    ready.weights_sha256.slice(0, 12), String(ready.context_tokens), String(ready.cpu_threads),
  ]);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex"><title>Small model tests</title>
<link rel="icon" href="../../favicon.svg"><link rel="stylesheet" href="../tokens.css"><style>${STYLE}</style></head>
<body><main>
<header><h1>Small model tests</h1>
<p>Test results, not news. The replies are model output and can be wrong.</p>
${first ? `<p class="muted">Measured ${escape(first.measured_at.slice(0, 16).replace("T", " "))} UTC at commit ${escape(first.git_sha.slice(0, 7))}.</p>` : ""}
${links ? `<p><a href="${escape(links.run)}">This run</a> &middot; <a href="${escape(links.runForm)}">Run it with your own article</a></p>` : ""}
${missing.length ? `<p class="warn">No result from: ${escape(missing.join(", "))}.</p>` : ""}</header>
<section aria-labelledby="speed"><h2 id="speed">Speed</h2>
${table("One row per task and model", ["Task", "Model", "Load s", "Peak GB", "Bench prefill tok/s", "Bench decode tok/s", "First text s", "Decode tok/s", "Valid"], speeds)}
<p class="muted">First text is the wait for the first reply text (setup and prefill). Decode tok/s counts the tokens after the first. Valid is replies that matched the task's schema. The bench columns are the runtime's own benchmark${settings.engine_benchmark ? `, with ${settings.engine_benchmark.prefill_tokens} tokens in and ${settings.engine_benchmark.decode_tokens} out` : ""}.</p>
<p class="muted">Runner processors: ${escape(runners)}.</p></section>
${results.map(result => renderTask(result, settings)).join("")}
<section aria-labelledby="models"><h2 id="models">Models</h2>
${table("Weights each run loaded", ["Model", "Runtime", "Weights GB", "SHA-256", "Context tokens", "CPU threads"], weights)}</section>
</main></body></html>
`;
}
