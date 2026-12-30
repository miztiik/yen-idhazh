/** What do the Cases, Reasons, Progress and History tabs list, keeping answers to unruled queue pairs hidden? */
import { html } from "hono/html";
import { LINE_REPLAY_ARMS } from "../../cluster-stories/src/declare-line-replay";
import { isDecided, type ReportRun } from "./declare-canary-report";
import { count, nightlyWords, scoreBound, truthBadge, utc, verdictBadge, verdictWord, type Html } from "./render-report-parts";
import type { CaseView, PairView, ReportModel } from "./summarize-canary-report";

const weight = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const queued = (model: ReportModel, id: string) => model.queue.some(entry => entry.key === id);
/** Text a person must not see before ruling; the page swaps it for the veil. */
const secret = (content: Html) => html`<span class="secret">${content}</span><span class="veil">Rule it first</span>`;
const mask = (model: ReportModel, id: string) => queued(model, id)
  ? html` data-mask="${id}" class="${isDecided(model.rulings[id]) ? "" : "blind"}"` : "";

/** "0.82 to 0.85, 0.87": the line values at which a pair folds. */
export function lineSpans(values: readonly number[], folds: readonly boolean[]): string {
  const spans: [number, number][] = [];
  folds.forEach((fold, at) => {
    if (!fold) return;
    const last = spans.at(-1);
    if (last && last[1] === at - 1) last[1] = at;
    else spans.push([at, at]);
  });
  return spans.map(([from, to]) => from === to ? values[from]!.toFixed(2)
    : `${values[from]!.toFixed(2)} to ${values[to]!.toFixed(2)}`).join(", ") || "never";
}

const folds = (model: ReportModel, pair: PairView) => html`<small>rules: ${lineSpans(model.line_values, pair.together.rules)}</small>
  <small>one line: ${lineSpans(model.line_values, pair.together.one_line)}</small>`;

function truthCell(model: ReportModel, pair: PairView): Html {
  const source = pair.source === "ruling" ? "your ruling" : pair.source === "nightly" ? "nightly judge"
    : pair.truth === "unknown" ? "judges split or not all read" : `all ${model.models.length} judges`;
  return html`${truthBadge(pair.truth)}<small>${source}</small><small>nightly: ${nightlyWords(pair.nightly)}</small>`;
}

function caseRow(model: ReportModel, one: CaseView): Html {
  const kind = one.pair ? html`near-line, judged ${one.pair.date}` : html`known answer: ${verdictWord(one.expected!)}`;
  const titles = one.sides.some(side => side.title !== null)
    ? one.sides.map(side => html`<span class="title">${side.title ?? "No title"}</span>`)
    : html`<span class="title">${one.id}</span>`;
  return html`<tr data-row data-cohort="${one.cohort}" data-split="${String(one.split)}" data-queued="${String(one.queue_at !== null)}"${mask(model, one.id)}>
    <td class="case">
      <details><summary>${titles}</summary>
        ${one.sides.map((side, index) => html`<p><b>Story ${index + 1}</b>, ${utc(side.published_at)}. ${side.summary}</p>`)}
      </details>
      <small>${kind}${one.queue_at !== null ? html`, queued ${one.queue_at + 1}` : ""}${one.ruling ? html`, ruled ${one.ruling}` : ""}</small>
    </td>
    <td class="num">${one.pair ? html`${one.pair.rescaled.toFixed(3)}<small>cosine ${one.pair.cosine.toFixed(3)}</small>` : "-"}</td>
    <td>${one.pair ? secret(folds(model, one.pair)) : "-"}</td>
    ${one.answers.map(answer => html`<td>${secret(html`${verdictBadge(answer.verdict, answer.state)}${answer.state === "refused" ? html`<small>answer refused</small>` : ""}
      ${answer.reason ? html`<details><summary>why</summary>${answer.reason}</details>` : ""}
      ${answer.seconds === null ? "" : html`<small>${count(answer.seconds)} s</small>`}`)}</td>`)}
    <td>${secret(one.pair ? truthCell(model, one.pair) : html`${verdictBadge(one.expected, "none")}<small>known answer</small>`)}</td>
    <td class="num">${one.pair ? secret(html`${weight.format(one.pair.weight)}`) : "-"}</td>
  </tr>`;
}

export function renderCases(model: ReportModel): Html {
  const judges = model.models.map(judge => html`<th scope="col" title="${judge.name}">${judge.key}</th>`);
  const values = model.line_values.map(value => html`<th scope="col" class="num">${value.toFixed(2)}</th>`);
  return html`
    <label class="filter">Show <select data-case-filter>
      <option value="all">all ${model.cases.length} cases</option>
      <option value="split">judges split</option>
      <option value="queued">in the ruling queue</option>
      <option value="known">known answers</option>
    </select></label>
    <p class="note">Answers for queued pairs stay hidden until you rule them. A weight is the number of pairs one row stands for.</p>
    <div class="scroll tall"><table class="cases">
      <thead><tr><th scope="col">Pair</th><th scope="col" class="num">Publishing score</th><th scope="col">Folds at</th>${judges}
        <th scope="col">Truth</th><th scope="col" class="num">Weight</th></tr></thead>
      <tbody>${model.cases.map(one => caseRow(model, one))}</tbody>
    </table></div>
    <h2>Folding pairs outside the read range</h2>
    <p class="note">${model.outside.length} judged pairs scored outside ${scoreBound(model.picked.min_score)} to
      ${scoreBound(model.picked.max_score)} fold at some line. No judge read them.</p>
    <div class="scroll"><table class="cases">
      <thead><tr><th scope="col">Judged</th><th scope="col" class="num">Publishing score</th><th scope="col">Folds at</th>
        <th scope="col">Truth</th><th scope="col" class="num">Weight</th></tr></thead>
      <tbody>${model.outside.map(pair => html`<tr${mask(model, pair.key)}>
        <td>${pair.date}<small>${pair.key.slice(0, 12)}</small></td>
        <td class="num">${pair.rescaled.toFixed(3)}<small>cosine ${pair.cosine.toFixed(3)}</small></td>
        <td>${secret(folds(model, pair))}</td><td>${secret(truthCell(model, pair))}</td>
        <td class="num">${secret(html`${weight.format(pair.weight)}`)}</td></tr>`)}</tbody>
    </table></div>
    <h2>Stories folded on each replayed day</h2>
    <div class="scroll"><table class="days">
      <thead><tr><th scope="col" rowspan="2">Day</th><th scope="colgroup" colspan="${model.line_values.length}">today's rules</th>
        <th scope="colgroup" colspan="${model.line_values.length}">one line</th></tr><tr>${values}${values}</tr></thead>
      <tbody>${model.days.map(day => html`<tr><th scope="row">${day.date}${day.trusted ? "" : html`<small>untrusted</small>`}</th>
        ${LINE_REPLAY_ARMS.flatMap(arm => day.folded_items[arm].map(items => html`<td class="num">${count(items)}</td>`))}</tr>`)}</tbody>
    </table></div>`;
}

export function renderReasons(model: ReportModel): Html {
  const { groups, items } = model.reasons;
  if (items.length === 0) return html`<p class="empty">No judge has answered Different with a reason yet.</p>`;
  const byId = new Map(model.cases.map(one => [one.id, one]));
  return html`
    <p class="note">Why each judge answered Different, grouped by the keyword rules in config; the first matching group wins.
      Most reasons name two different events, which no keyword group catches. A queued pair's reasons are listed once you
      rule it.</p>
    <div class="scroll"><table>
      <thead><tr><th scope="col">Group</th>${model.models.map(judge => html`<th scope="col" class="num" title="${judge.name}">${judge.key}</th>`)}
        <th scope="col" class="num">All</th></tr></thead>
      <tbody>${groups.map(group => {
        const own = items.filter(item => item.group === group);
        return html`<tr><th scope="row">${group}</th>${model.models.map((_, index) =>
          html`<td class="num">${own.filter(item => item.model === index).length}</td>`)}<td class="num">${own.length}</td></tr>`;
      })}</tbody>
    </table></div>
    ${groups.map(group => {
      const own = items.filter(item => item.group === group);
      return own.length === 0 ? "" : html`<details class="reasons"><summary>${group} (${own.length})</summary>
        <ul>${own.map(item => html`<li${mask(model, item.case_id)}>
          <b>${model.models[item.model]!.key}</b>${item.refused ? html` <span class="tag">refused</span>` : ""}
          ${item.reason}
          <small>${byId.get(item.case_id)!.sides[0].title ?? item.case_id}</small></li>`)}</ul>
      </details>`;
    })}`;
}

export function renderProgress(model: ReportModel): Html {
  return html`
    <p class="note">Built from whatever result files exist. Done answers were accepted; refused ones were not a finished answer in the asked shape, or, in older results, broke the reason rule.</p>
    <div class="scroll"><table>
      <thead><tr><th scope="col">Judge</th><th scope="col" class="num">Slice</th><th scope="col" class="num">Done</th><th scope="col" class="num">Refused</th>
        <th scope="col" class="num">Failed</th><th scope="col" class="num">Pending</th><th scope="col" class="num">Cases</th>
        <th scope="col">Proof</th><th scope="col">CPU</th><th scope="col">Run</th></tr></thead>
      <tbody>${model.progress.map(cell => html`<tr class="${cell.pending ? "waiting" : ""}">
        <th scope="row">${cell.model}</th><td class="num">${cell.slice}</td><td class="num">${cell.done}</td>
        <td class="num">${cell.refused}</td><td class="num">${cell.failed}</td><td class="num">${cell.pending}</td>
        <td class="num">${cell.total}</td><td>${cell.proof ?? "no file"}</td><td>${cell.cpu ?? "-"}</td><td>${cell.run ?? "-"}</td></tr>`)}</tbody>
    </table></div>`;
}

export function renderHistory(model: ReportModel, runs: readonly ReportRun[]): Html {
  return html`
    <p class="note">Renders into this folder, newest first. Each judge column: known answers right, then ruled pairs right.</p>
    <div class="scroll"><table>
      <thead><tr><th scope="col">Rendered</th><th scope="col">Run</th><th scope="col" class="num">Readings</th>
        <th scope="col" class="num">Ruled</th><th scope="col">Pick</th>${model.models.map(judge =>
          html`<th scope="col" class="num" title="${judge.name}">${judge.key}</th>`)}</tr></thead>
      <tbody>${[...runs].reverse().map(run => html`<tr>
        <th scope="row"><a href="${run.report_file}">${utc(run.rendered_at)}</a></th>
        <td>${run.run_ids.join(", ") || "-"}</td>
        <td class="num">${count(run.readings_done)} of ${count(run.readings_total)}</td>
        <td class="num">${run.ruled} of ${run.queued}</td>
        <td>${run.pick}${run.provisional ? html` <small>provisional</small>` : ""}</td>
        ${model.models.map(judge => {
          const own = run.judges.find(one => one.key === judge.key);
          return html`<td class="num">${own ? html`${own.known_right} known<small>${own.ruled_right} of ${own.ruled_read} ruled</small>` : "-"}</td>`;
        })}</tr>`)}</tbody>
    </table></div>`;
}
