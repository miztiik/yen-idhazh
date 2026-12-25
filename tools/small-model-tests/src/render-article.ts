/** How does one article read with every model's answers beside production's? */
import type { Answer, ReferenceAnswer, ShardResult, TaskName, TestArticle } from "./declare-test-contracts";
import { fixed, modelName } from "./render-summary";

export const escape = Bun.escapeHTML;

export type PageContext = {
  results: readonly ShardResult[];
  models: readonly string[];
  name: (id: string) => string;
  labels: Record<string, string>;
  excerptChars: number;
  fullText: boolean;
  runLink: string | null;
};

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

export const findModel = (results: readonly ShardResult[], task: TaskName, model: string) =>
  results.find(result => result.task === task)?.models.find(entry => modelName(entry) === model);

const findAnswer = (context: PageContext, task: TaskName, model: string, article: string) =>
  findModel(context.results, task, model)?.answers.find(answer => answer.article_id === article);

export const seconds = (answer: Answer) => (answer.elapsed_ms ?? answer.wall_ms) / 1000;

export const chosenTags = (answer: Answer): string[] =>
  Object.entries(record(answer.answer?.tags)).filter(([, value]) => value === true).map(([tag]) => tag);

const paragraphs = (text: string) =>
  text.split(/\n+/u).filter(line => line.trim()).map(line => `<p>${escape(line)}</p>`).join("");

/** The article's opening prose; an image caption or a heading is not an opening. */
export function excerpt(text: string, limit: number): string {
  const prose = text.split("\n").filter(line => line.trim() && !/^\s*(?:!\[|#)/u.test(line)).join(" ");
  if (prose.length <= limit) return prose;
  const cut = prose.lastIndexOf(" ", limit);
  return `${prose.slice(0, cut > 0 ? cut : limit)}...`;
}

const meter = (parts: (string | false | null | undefined)[]) => `<p class="muted">${parts.filter(Boolean).join(" &middot; ")}</p>`;

const answerMeter = (answer: Answer) => meter([
  `<strong>${fixed(seconds(answer))} s</strong>`,
  answer.timings && `${fixed(answer.timings.predicted_per_second)} tok/s`,
  answer.timings && `first text ${fixed(answer.timings.prompt_ms / 1000)} s`,
]);

const card = (title: string, body: string, state = "") =>
  `<section class="card${state ? ` ${state}` : ""}"><h4>${escape(title)}</h4>${body}</section>`;

function failureReason(answer: Answer): string {
  if (answer.error) return answer.error;
  return answer.finish_reason === "length" ? "cut off at the reply length limit" : "the reply did not match the schema";
}

function summaryCard(context: PageContext, model: string, article: TestArticle): string {
  const answer = findAnswer(context, "summarize", model, article.id);
  if (!answer) return card(context.name(model), `<p class="warn">No summary result in this run.</p>`, "failed");
  if (answer.answer === null) {
    // A runaway reply can end in thousands of blank characters; say how many rather than show them.
    const raw = answer.reply?.replace(/\s{20,}/gu, blank => ` [${blank.length} blank characters] `);
    return card(context.name(model), `${answerMeter(answer)}<p class="warn">Failed: ${escape(failureReason(answer))}.</p>`
      + (raw ? `<details><summary>Raw reply</summary><pre>${escape(raw)}</pre></details>` : ""), "failed");
  }
  return card(context.name(model), `${answerMeter(answer)}<p><strong>${escape(String(answer.answer.title))}</strong></p>`
    + paragraphs(String(answer.answer.summary)));
}

function referenceCard(context: PageContext, reference: ReferenceAnswer): string {
  return card(`${context.name(reference.model_id)} (production)`, meter([
    reference.summary_ms !== null && `<strong>${fixed(reference.summary_ms / 1000)} s</strong>`,
    reference.decode_tokens_per_s !== null && `${fixed(reference.decode_tokens_per_s)} tok/s`,
    "one call with stance and labels",
  ]) + `<p><strong>${escape(reference.title)}</strong></p>${paragraphs(reference.summary)}`);
}

type Column = { title: string; meter: string; values: Record<string, string> | null; blank: string };
type Row = { key: string; label: string; reference: string | null };

/** One row per question; a model's cell that differs from production's says so in words. */
function comparison(context: PageContext, rows: Row[], columns: Column[], reference: ReferenceAnswer | null, heading: string): string {
  const head = [`<th scope="col">${escape(heading)}</th>`,
    reference ? `<th scope="col">${escape(context.name(reference.model_id))}</th>` : "",
    ...columns.map(column => `<th scope="col">${escape(column.title)}<br><span class="muted">${column.meter}</span></th>`),
  ].join("");
  const body = rows.map(row => {
    const cells = columns.map(column => {
      const value = column.values?.[row.key];
      if (value === undefined) return `<td class="failed">${column.blank}</td>`;
      if (row.reference !== null && value !== row.reference) {
        return `<td class="differs">${escape(value)} <span class="mark">differs</span></td>`;
      }
      return `<td>${escape(value)}</td>`;
    });
    return `<tr><th scope="row">${escape(row.label)}</th>${reference ? `<td>${escape(row.reference ?? "-")}</td>` : ""}${cells.join("")}</tr>`;
  });
  return `<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

function columnsFor(context: PageContext, task: TaskName, article: TestArticle, read: (answer: Answer) => Record<string, string>): Column[] {
  return context.models.map(model => {
    const answer = findAnswer(context, task, model, article.id);
    return {
      title: context.name(model),
      meter: answer ? `${fixed(seconds(answer))} s &middot; ${fixed(answer.timings?.predicted_per_second)} tok/s` : "no result",
      values: answer?.answer ? read(answer) : null,
      blank: answer ? "failed" : "not run",
    };
  });
}

function stances(context: PageContext, article: TestArticle): string {
  const label = (id: string) => context.labels[id] ?? id;
  const columns = columnsFor(context, "stance", article, answer =>
    Object.fromEntries(Object.entries(record(answer.answer?.stances)).map(([axis, value]) => [axis, label(String(value))])));
  const reference = article.reference?.stances ?? null;
  const axes = [...new Set([...Object.keys(reference ?? {}), ...columns.flatMap(column => Object.keys(column.values ?? {}))])];
  if (axes.length === 0) return `<p class="warn">No stance answer in this run.</p>`;
  return comparison(context, axes.map(axis => ({
    key: axis, label: label(axis), reference: reference?.[axis] === undefined ? null : label(reference[axis]),
  })), columns, article.reference, "Question");
}

function tags(context: PageContext, article: TestArticle): string {
  const reference = article.reference?.tags ?? null;
  const chosen = context.models.map(model => {
    const answer = findAnswer(context, "tags", model, article.id);
    return answer?.answer ? chosenTags(answer) : [];
  });
  const names = [...new Set([...reference ?? [], ...chosen.flat()])].sort();
  const columns = columnsFor(context, "tags", article, answer => names.length
    ? Object.fromEntries(names.map(tag => [tag, chosenTags(answer).includes(tag) ? "yes" : "no"]))
    : { none: "none" });
  const rows = names.length
    ? names.map(tag => ({ key: tag, label: tag, reference: reference ? (reference.includes(tag) ? "yes" : "no") : null }))
    : [{ key: "none", label: "Any tag", reference: reference ? "none" : null }];
  return comparison(context, rows, columns, article.reference, "Tag");
}

function source(context: PageContext, article: TestArticle): string {
  const facts = [
    article.publisher && escape(article.publisher),
    article.published_at && `${escape(article.published_at.slice(0, 10))} UTC`,
    `${article.text.length.toLocaleString("en")} characters`,
    article.url && `<a href="${escape(article.url)}" rel="noopener noreferrer">Read the original</a>`,
  ];
  if (context.fullText) {
    return `${meter(facts)}<details><summary>Full article, as the models read it</summary><div class="source">${paragraphs(article.text)}</div></details>`;
  }
  const download = context.runLink ? `<a href="${escape(context.runLink)}">this run's</a>` : "this run's";
  return `${meter(facts)}<blockquote class="source">${escape(excerpt(article.text, context.excerptChars))}</blockquote>
<p class="muted">The full text is in ${download} report download.</p>`;
}

export function renderArticle(context: PageContext, article: TestArticle, index: number): string {
  const id = `article-${index + 1}`;
  return `<article id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title">${index + 1}. ${escape(article.title)}</h2>
${source(context, article)}
<h3>Summary</h3><div class="models">${article.reference ? referenceCard(context, article.reference) : ""}${context.models.map(model => summaryCard(context, model, article)).join("")}</div>
<h3>Stance</h3>${stances(context, article)}
<h3>Tags</h3>${tags(context, article)}</article>`;
}
