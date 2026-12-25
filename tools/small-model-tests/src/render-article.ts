/** How does one article read with every model's answers beside production's? */
import type { Answer, ReferenceAnswer, TaskName, TestArticle } from "./declare-test-contracts";
import { articleDifferences, chosenTags, findAnswer, record, seconds } from "./measure-run";
import { cell, escape, headCell, marked, modelClass, paragraphs, table, tabbedView } from "./render-parts";
import type { PageContext } from "./render-parts";
import { fixed } from "./render-summary";

/** The article's opening prose; an image caption or a heading is not an opening. */
export function excerpt(text: string, limit: number): string {
  const prose = text.split("\n").filter(line => line.trim() && !/^\s*(?:!\[|#)/u.test(line)).join(" ");
  if (prose.length <= limit) return prose;
  const cut = prose.lastIndexOf(" ", limit);
  return `${prose.slice(0, cut > 0 ? cut : limit)}...`;
}

/** Stance questions and tag sets that differ from production's, over every model. */
export function differingAnswers(context: PageContext, article: TestArticle): number | null {
  if (!article.reference) return null;
  return context.models.reduce((total, model) => {
    const found = articleDifferences(context.results, article, model, context.labels);
    return total + (found.stance?.filter(entry => entry !== "same").length ?? 0) + (found.tagsSame === false ? 1 : 0);
  }, 0);
}

const card = (className: string, body: string) => `<section class="card ${className}">${body}</section>`;

const time = (big: string, rest: (string | false | null)[]) =>
  `<p class="time"><span class="big">${big}</span><span class="small">${rest.filter(Boolean).join(" &middot; ")}</span></p>`;

const answerTime = (answer: Answer) => time(`${fixed(seconds(answer))} s`, [
  answer.timings && `${fixed(answer.timings.predicted_per_second)} tok/s`,
  answer.timings && `first text ${fixed(answer.timings.prompt_ms / 1000)} s`,
]);

function failureReason(answer: Answer): string {
  if (answer.error) return answer.error;
  return answer.finish_reason === "length" ? "cut off at the reply length limit" : "the reply did not match the schema";
}

const written = (title: string, summary: string) => `<h3>${escape(title)}</h3><div class="prose">${paragraphs(summary)}</div>`;

function summaryCard(context: PageContext, model: string, article: TestArticle): string {
  const className = modelClass(context, model);
  const who = `<p class="who">${marked(context.name(model))}</p>`;
  const answer = findAnswer(context.results, "summarize", model, article.id);
  if (!answer) return card(`${className} failed`, `${who}<p class="warn">No summary result in this run.</p>`);
  if (answer.answer === null) {
    // A runaway reply can end in thousands of blank characters; say how many rather than show them.
    const raw = answer.reply?.replace(/\s{20,}/gu, blank => ` [${blank.length} blank characters] `);
    return card(`${className} failed`, `${who}${answerTime(answer)}<p class="warn">Failed: ${escape(failureReason(answer))}.</p>`
      + (raw ? `<details><summary>Raw reply</summary><pre>${escape(raw)}</pre></details>` : ""));
  }
  return card(className, who + answerTime(answer) + written(String(answer.answer.title), String(answer.answer.summary)));
}

function referenceCard(context: PageContext, reference: ReferenceAnswer): string {
  return card("prod", `<p class="who">${marked(context.name(reference.model_id))} <span class="chip">production</span></p>`
    + time(reference.summary_ms === null ? "-" : `${fixed(reference.summary_ms / 1000)} s`, [
      reference.decode_tokens_per_s !== null && `${fixed(reference.decode_tokens_per_s)} tok/s`,
      "one call with stance and labels",
    ]) + written(reference.title, reference.summary));
}

type Column = { head: string; className: string; values: Record<string, string> | null; blank: string };
type Row = { key: string; label: string; reference: string | null };

/** One row per question; a model's cell that differs from production's says so in words. */
function comparison(context: PageContext, rows: Row[], columns: Column[], reference: ReferenceAnswer | null, heading: string): string {
  const head = [
    headCell(escape(heading)),
    reference ? headCell(marked(context.name(reference.model_id)), "prod") : "",
    ...columns.map(column => headCell(column.head, column.className)),
  ];
  return table(head, rows.map(row => [
    escape(row.label),
    reference ? cell(escape(row.reference ?? "-")) : "",
    ...columns.map(column => {
      const value = column.values?.[row.key];
      if (value === undefined) return cell(column.blank, "failed");
      if (row.reference !== null && value !== row.reference) {
        return cell(`${escape(value)} <span class="chip">differs</span>`, `differs ${column.className}`);
      }
      return cell(escape(value));
    }),
  ]));
}

function columnsFor(context: PageContext, task: TaskName, article: TestArticle, read: (answer: Answer) => Record<string, string>): Column[] {
  return context.models.map(model => {
    const answer = findAnswer(context.results, task, model, article.id);
    const cost = answer ? `${fixed(seconds(answer))} s &middot; ${fixed(answer.timings?.predicted_per_second)} tok/s` : "no result";
    return {
      head: `${marked(context.name(model))}<br><span class="small">${cost}</span>`,
      className: modelClass(context, model),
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
  const answers = context.models.map(model => findAnswer(context.results, "tags", model, article.id));
  const names = [...new Set([...reference ?? [], ...answers.flatMap(answer => answer?.answer ? chosenTags(answer) : [])])].sort();
  const columns = columnsFor(context, "tags", article, answer =>
    Object.fromEntries(names.map(tag => [tag, chosenTags(answer).includes(tag) ? "yes" : "no"])));
  if (names.length === 0 && answers.every(answer => answer?.answer)) {
    const offered = Object.keys(record(answers[0]?.answer?.tags)).length;
    const who = reference ? (context.models.length > 1 ? "Everyone" : "Both") : "The model";
    return `<div class="card empty"><p class="big">No tags</p><p class="muted">${who} chose none of the ${offered} tags.</p>
<p class="small">${columns.map(column => column.head.replace("<br>", " ")).join(" &nbsp; ")}</p></div>`;
  }
  const rows = names.length
    ? names.map(tag => ({ key: tag, label: tag, reference: reference ? (reference.includes(tag) ? "yes" : "no") : null }))
    : [{ key: "none", label: "Any tag", reference: reference ? "none" : null }];
  return comparison(context, rows, columns, article.reference, "Tag");
}

function source(context: PageContext, article: TestArticle): string {
  if (context.fullText) return `<div class="card prose">${paragraphs(article.text)}</div>`;
  const download = context.runLink ? `<a href="${escape(context.runLink)}">this run's</a>` : "this run's";
  return `<blockquote class="prose">${escape(excerpt(article.text, context.excerptChars))}</blockquote>
<p class="small">The full text is in ${download} report download.</p>`;
}

export function renderArticle(context: PageContext, article: TestArticle, index: number, total: number): string {
  const id = `article-${index + 1}`;
  const facts = [`Article ${index + 1} of ${total}`, article.publisher && escape(article.publisher),
    article.published_at && `${escape(article.published_at.slice(0, 10))} UTC`];
  const header = `<header><p class="kicker">${facts.filter(Boolean).join(" &middot; ")}</p>
<h2 id="${id}-title">${escape(article.title)}</h2>
<p class="chips"><span class="chip">${article.text.length.toLocaleString("en")} characters</span>${article.url
    ? `<a class="chip" href="${escape(article.url)}" rel="noopener noreferrer">Read the original</a>` : ""}</p></header>`;
  const differences = article.reference
    ? context.models.map(model => articleDifferences(context.results, article, model, context.labels)) : [];
  const stanceDiffers = differences.reduce((sum, found) => sum + (found.stance?.filter(entry => entry !== "same").length ?? 0), 0);
  const badge = (text: string) => ` <span class="chip">${text}</span>`;
  const tagged = differences.flatMap(found => found.tagsSame === null ? [] : [found.tagsSame]);
  const tagBadge = tagged.includes(false) ? badge("differ") : tagged.length ? badge("same") : "";
  const cards = (article.reference ? referenceCard(context, article.reference) : "")
    + context.models.map(model => summaryCard(context, model, article)).join("");
  return tabbedView(id, header, [
    { key: "summary", title: "Summary", body: `<div class="cards">${cards}</div>` },
    { key: "stance", title: `Stance${stanceDiffers ? badge(`${stanceDiffers} differ`) : ""}`, body: stances(context, article) },
    { key: "tags", title: `Tags${tagBadge}`, body: tags(context, article) },
    { key: "source", title: "Source", body: source(context, article) },
  ]);
}
