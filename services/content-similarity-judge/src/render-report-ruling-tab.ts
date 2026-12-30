/** What does the Rulings tab show a person before and after they rule on each queued pair? */
import { html } from "hono/html";
import { count, nightlyWords, utc, verdictBadge, type Html } from "./render-report-parts";
import type { QueueEntry, ReportModel } from "./summarize-canary-report";

const definitionLines = ({ definition }: ReportModel) =>
  html`<p><b>Same event.</b> ${definition.yes}</p><p><b>Different.</b> ${definition.no}</p>`;

function judgesSaid(model: ReportModel, entry: QueueEntry): Html {
  if (entry.answers.every(answer => answer.state === "pending")) return html`<p>No judge read this pair.</p>`;
  return html`<h4>What the judges said</h4>
    <div class="scroll"><table><tbody>${model.models.map((judge, index) => {
      const answer = entry.answers[index]!;
      return html`<tr><th scope="row">${judge.name}</th><td>${verdictBadge(answer.verdict, answer.state)}${answer.state === "refused" ? html`<small>answer refused</small>` : ""}</td>
        <td class="reason">${answer.reason ?? ""}</td></tr>`;
    })}</tbody></table></div>`;
}

function card(model: ReportModel, entry: QueueEntry, at: number): Html {
  const { pair } = entry;
  return html`<article class="card" data-card="${entry.key}" hidden>
    <h3>Pair ${at + 1} of ${model.queue.length}</h3>
    <p class="narrows">Ruling up to this pair narrows wrong folds at today's line to a range of ${entry.narrows_to.toFixed(1)} percentage points.</p>
    <div class="sides">${entry.sides.map((side, index) => html`<section>
      <h4>Story ${index + 1}</h4>
      <p class="title">${side.title ?? "No title"}</p>
      <p class="meta">Published ${utc(side.published_at)}</p>
      <p class="summary">${side.summary}</p>
    </section>`)}</div>
    <div class="actions" role="group" aria-label="Your ruling on pair ${at + 1}">
      <button type="button" data-rule="same" aria-pressed="false">Same event <kbd>S</kbd></button>
      <button type="button" data-rule="different" aria-pressed="false">Different <kbd>D</kbd></button>
      <button type="button" data-rule="skip" aria-pressed="false">Skip <kbd>K</kbd></button>
      <span class="status" data-status aria-live="polite"></span>
      <button type="button" data-next-open hidden>Next unruled <kbd>N</kbd></button>
      <span data-all-done hidden>All done <button type="button" data-export>Export rulings.json</button></span>
      <button type="button" data-unlock hidden>Change ruling</button>
      <details class="definition-inline"><summary>Definition</summary>${definitionLines(model)}</details>
    </div>
    <div class="reveal" data-reveal hidden>
      ${judgesSaid(model, entry)}
      <dl class="facts">
        <dt>Nightly judge, both orders</dt><dd>${nightlyWords(pair.nightly)}</dd>
        <dt>Today's line</dt><dd>${pair.together.rules[model.line_values.indexOf(model.today)]
          ? "folds these into one story" : "keeps these apart"}</dd>
        <dt>Publishing score</dt><dd>${pair.rescaled.toFixed(3)}, plain similarity ${pair.cosine.toFixed(3)}, judged ${pair.date}</dd>
        <dt>Stands for</dt><dd>${count(pair.weight)} pairs</dd>
      </dl>
    </div>
  </article>`;
}

export function renderRulings(model: ReportModel): Html {
  const definition = html`<div class="definition">${definitionLines(model)}</div>`;
  if (model.queue.length === 0) {
    return html`<h2>Same event or different?</h2>${definition}
      <p class="empty">Nothing to rule: every judge called every pair that folds at a replayed value the same event.</p>`;
  }
  return html`<h2>Same event or different?</h2>
    ${definition}
    <p class="note">The judges' answers stay hidden until you rule. Rulings stay in this browser until you export them and
      render again. Keys: S same, D different, K skip, N next unruled, arrows to move. A ruled pair changes only after
      Change ruling.</p>
    <div class="ruling-bar">
      <p data-ruled aria-live="polite">${model.coverage.ruled} of ${model.queue.length} ruled</p>
      <progress data-meter max="${model.queue.length}" value="${model.coverage.ruled}"></progress>
      <button type="button" class="export" data-export>Export rulings.json</button>
    </div>
    ${model.queue.map((entry, at) => card(model, entry, at))}
    <div class="pager">
      <button type="button" data-step="-1">Previous</button>
      <button type="button" data-step="1">Next</button>
    </div>`;
}
