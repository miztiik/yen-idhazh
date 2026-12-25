/** What does the first screen of a report say? */
import type { ArticleSet, TaskName } from "./declare-test-contracts";
import type { ModelTotals, ProductionTotals, TaskTotals } from "./measure-run";
import { differingAnswers } from "./render-article";
import { cell, escape, headCell, marked, modelClass, table } from "./render-parts";
import type { PageContext } from "./render-parts";
import { fixed } from "./render-summary";

export type Overview = {
  set: ArticleSet; totals: readonly ModelTotals[]; production: ProductionTotals; missing: readonly TaskName[];
};

const gigabytes = (bytes: number | null) => bytes === null ? "not recorded" : `${fixed(bytes / 1e9)} GB`;
const secondsText = (value: number | null) => value === null ? "-" : `${fixed(value)} s`;

function headline(context: PageContext, input: Overview): string {
  const [first] = input.totals;
  const names = context.models.map(context.name).join(", ");
  const reference = input.production ? context.name(input.production.model) : null;
  const beside = reference ? `Measured beside ${reference}.` : "On your article.";
  if (!first) return `<strong>No model ran.</strong>`;
  if (input.totals.length > 1 || first.summary.seconds === null) return `<strong>${escape(names)}.</strong><span>${escape(beside)}</span>`;
  const stance = first.stanceCounts.total ? ` ${first.stanceCounts.same} of ${first.stanceCounts.total} stances match.` : "";
  return `<strong>${escape(names)}.</strong><span>${fixed(first.summary.seconds)} s a summary.${stance}</span>`;
}

function stanceSentence(counts: ModelTotals["stanceCounts"], model: string, reference: string): string {
  const differences = counts.total - counts.same;
  if (differences === 0) return `Every stance matches ${reference}'s.`;
  const all = differences === 1 ? "The one difference" : `All ${differences} differences`;
  if (counts.picked === differences) return `${all}: ${model} picked a side, ${reference} picked none.`;
  if (counts.dropped === differences) return `${all}: ${reference} picked a side, ${model} picked none.`;
  if (counts.other === differences) return `${all}: the two picked opposite sides.`;
  return `${differences} differences: ${counts.picked} where ${model} alone picked a side, ${counts.dropped} where only ${reference} did, `
    + `${counts.other} opposite sides.`;
}

const tile = (className: string, href: string, label: string, big: string, small: string, base: string) =>
  `<a class="tile ${className}" href="${href}"><span class="kicker">${label}</span><span class="big">${big}</span>`
  + `<span class="small">${small}</span>${base ? `<span class="small base">${base}</span>` : ""}</a>`;

const speedNote = (task: TaskTotals) => [
  task.tps === null ? "" : `${fixed(task.tps)} tok/s`, task.failed ? `${task.failed} of ${task.total} failed` : "",
].filter(Boolean).join(" &middot; ");

function tiles(context: PageContext, input: Overview, totals: ModelTotals): string {
  const className = modelClass(context, totals.model);
  const model = escape(context.name(totals.model));
  const production = input.production;
  const reference = production ? escape(context.name(production.model)) : "";
  const { stanceCounts, tagCounts } = totals;
  const marks = `<span class="marks" aria-hidden="true">${"<i></i>".repeat(stanceCounts.same)}`
    + `${`<i class="off"></i>`.repeat(stanceCounts.total - stanceCounts.same)}</span>`;
  return [
    tile(className, "#article-1-summary", "Summary time", secondsText(totals.summary.seconds), speedNote(totals.summary),
      production ? `${reference}: ${secondsText(production.seconds)} at ${fixed(production.tps)} tok/s, one call with stance and labels` : ""),
    stanceCounts.total
      ? tile(className, "#article-1-stance", `Stances like ${reference}`, `${stanceCounts.same} of ${stanceCounts.total}`,
        `${secondsText(totals.stance.seconds)} a reply ${marks}`, stanceSentence(stanceCounts, model, reference))
      : tile(className, "#article-1-stance", "Stance time", secondsText(totals.stance.seconds), speedNote(totals.stance), ""),
    tagCounts.total
      ? tile(className, "#article-1-tags", `Tags like ${reference}`, `${tagCounts.same} of ${tagCounts.total}`,
        `${secondsText(totals.tags.seconds)} a reply`,
        totals.noTagsAnywhere ? "Both chose no tags on these articles." : `${reference}'s tags come from a matcher, not a prompt.`)
      : tile(className, "#article-1-tags", "Tags time", secondsText(totals.tags.seconds), speedNote(totals.tags), ""),
    tile(className, "#run", "Peak memory", gigabytes(totals.peakBytes),
      totals.loadSeconds === null ? "load not recorded" : `load ${fixed(totals.loadSeconds)} s`,
      production ? `${reference}: ${gigabytes(production.peakBytes)}` : ""),
  ].join("");
}

function timeTable(context: PageContext, input: Overview): string {
  const production = input.production;
  const reference = (html: string) => production ? cell(html) : "";
  const speed = (task: TaskTotals) => task.total === 0 ? "no result"
    : [task.seconds === null ? "" : `${secondsText(task.seconds)}, ${fixed(task.tps)} tok/s`,
      task.failed ? `${task.failed} of ${task.total} failed` : ""].filter(Boolean).join("; ");
  const row = (name: string, production_: string, read: (totals: ModelTotals) => string) =>
    [name, reference(production_), ...input.totals.map(totals => cell(read(totals)))];
  const head = [headCell("Per article"),
    production ? headCell(`${marked(context.name(production.model))} (production)`, "prod") : "",
    ...input.totals.map(totals => headCell(marked(context.name(totals.model)), modelClass(context, totals.model)))];
  return table(head, [
    row("Summary", production ? `${secondsText(production.seconds)}, ${fixed(production.tps)} tok/s` : "", totals => speed(totals.summary)),
    row("Stance", "in the summary call", totals => speed(totals.stance)),
    row("Tags", "embedding matcher, not timed", totals => speed(totals.tags)),
    row("Model load", "not recorded", totals => totals.loadSeconds === null ? "not recorded" : `${fixed(totals.loadSeconds)} s`),
    row("Peak memory", gigabytes(production?.peakBytes ?? null), totals => gigabytes(totals.peakBytes)),
  ]);
}

function strip(context: PageContext, input: Overview): string {
  const production = input.production;
  const small = context.models.map(model => `<span class="${modelClass(context, model)}">${marked(context.name(model))}</span>`).join(" ");
  const column = (className: string, kicker: string, value: string, note: string) =>
    `<div class="${className}"><span class="kicker">${kicker}</span><b>${value}</b><span class="small">${note}</span></div>`;
  return `<div class="strip">${production ? column("prod", "Production", marked(context.name(production.model)),
    `Saved answers from digest run ${escape(input.set.digest_run_id ?? "")}, where it ran beside other work.`) : ""}
${column("m0", "Under test", small, "This run, one runner per task.")}
${column("", "Articles", String(input.set.articles.length),
    input.set.articles.map((_, index) => `<a href="#article-${index + 1}">Article ${index + 1}</a>`).join(" &middot; "))}</div>`;
}

function stories(context: PageContext, set: ArticleSet): string {
  return `<div class="stories">${set.articles.map((article, index) => {
    const differences = differingAnswers(context, article);
    const facts = [article.publisher && escape(article.publisher), `${article.text.length.toLocaleString("en")} characters`,
      differences === null ? "" : differences ? `${differences} differ` : "all same"].filter(Boolean).join(" &middot; ");
    return `<a class="tile story" href="#article-${index + 1}-summary"><span class="num">${index + 1}</span>`
      + `<span><b>${escape(article.title)}</b><span class="small">${facts}</span></span></a>`;
  }).join("")}</div>`;
}

export function renderOverview(context: PageContext, input: Overview): string {
  const reference = input.production ? context.name(input.production.model) : null;
  const lede = reference
    ? `${reference} writes what the site publishes. It is the yardstick, not the answer key. Model output can be wrong.`
    : "Test results, not news. Model output can be wrong.";
  const titles: Record<TaskName, string> = { summarize: "Summary", stance: "Stance", tags: "Tags" };
  return `<section class="view" id="overview" aria-labelledby="overview-title">
<h1 class="hero" id="overview-title">${headline(context, input)}</h1>
<p class="lede">${escape(lede)}</p>
${input.missing.length ? `<p class="warn">No result for: ${escape(input.missing.map(task => titles[task]).join(", "))}.</p>` : ""}
${strip(context, input)}
${input.totals.map(totals => (input.totals.length > 1
    ? `<p class="who ${modelClass(context, totals.model)}">${marked(context.name(totals.model))}</p>` : "")
    + `<div class="tiles">${tiles(context, input, totals)}</div>`).join("")}
${timeTable(context, input)}
<p class="small">Time is the average per article and tok/s the middle value, over usable replies.</p>
${stories(context, input.set)}
</section>`;
}
