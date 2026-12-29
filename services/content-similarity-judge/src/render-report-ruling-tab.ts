/** What does the Rulings tab show a person before and after they rule on each queued pair? */
import { html } from "hono/html";
import type { QueueGroup } from "./queue-canary-rulings";
import { nightlyWords, utc, verdictBadge, type Html } from "./render-report-parts";
import type { CaseView, ReportModel } from "./summarize-canary-report";

/** Shown only after a ruling, so the group never steers it. */
function queuedBecause(group: QueueGroup, current: string, dissent: number): string {
  return {
    current_against_rest: `${current} disagreed with at least ${dissent} other judges`,
    other_split: "The judges split",
    unanimous_against_fold: "Every judge agreed and today's line does the opposite",
    unanimous_other: "A random pair every judge agreed on",
  }[group];
}

function card(model: ReportModel, one: CaseView, at: number, group: QueueGroup): Html {
  const pair = one.pair!;
  const current = model.models.find(judge => judge.current)!.name;
  return html`<article class="card" data-card="${one.id}" hidden>
    <h3>Pair ${at + 1} of ${model.queue.length}</h3>
    <div class="sides">${one.sides.map((side, index) => html`<section>
      <h4>Story ${index + 1}</h4>
      <p class="title">${side.title ?? "No title"}</p>
      <p class="meta">Published ${utc(side.published_at)}</p>
      <p class="summary">${side.summary}</p>
    </section>`)}</div>
    <div class="actions" role="group" aria-label="Your ruling on pair ${at + 1}">
      <button type="button" data-rule="same" aria-pressed="false">Same event <kbd>S</kbd></button>
      <button type="button" data-rule="different" aria-pressed="false">Different <kbd>D</kbd></button>
      <button type="button" data-rule="skip" aria-pressed="false">Skip <kbd>K</kbd></button>
      <p class="status" data-status aria-live="polite"></p>
    </div>
    <div class="reveal" data-reveal hidden>
      <h4>What the judges said</h4>
      <div class="scroll"><table><tbody>${model.models.map((judge, index) => {
        const answer = one.answers[index]!;
        return html`<tr><th scope="row">${judge.name}</th><td>${verdictBadge(answer.verdict, answer.state)}${answer.state === "refused" ? html`<small>reason refused</small>` : ""}</td>
          <td class="reason">${answer.reason ?? ""}</td></tr>`;
      })}</tbody></table></div>
      <dl class="facts">
        <dt>Nightly judge, both orders</dt><dd>${nightlyWords(pair.nightly)}</dd>
        <dt>Today's line</dt><dd>${pair.together.rules[model.line_values.indexOf(model.today)]
          ? "folds these into one story" : "keeps these apart"}</dd>
        <dt>Publishing score</dt><dd>${pair.rescaled.toFixed(3)}, plain similarity ${pair.cosine.toFixed(3)}, judged ${pair.date}</dd>
        <dt>Why it was queued</dt><dd>${queuedBecause(group, current, model.queue_caps.dissent_min)}</dd>
      </dl>
    </div>
  </article>`;
}

export function renderRulings(model: ReportModel): Html {
  const byId = new Map(model.cases.map(one => [one.id, one]));
  const definition = html`<div class="definition">
    <p><b>Same event.</b> ${model.definition.yes}</p>
    <p><b>Different.</b> ${model.definition.no}</p>
  </div>`;
  if (model.queue.length === 0) {
    return html`<h2>Same event or different?</h2>${definition}
      <p class="empty">No near-line pair has an answer from every judge yet, so nothing is queued. Add the missing
      result files and render again.</p>`;
  }
  return html`<h2>Same event or different?</h2>
    ${definition}
    <p class="note">The judges' answers stay hidden until you rule. Rulings stay in this browser until you export them and
      render again. Keys: S same, D different, K skip, arrows to move.</p>
    <div class="ruling-bar">
      <p data-ruled aria-live="polite">${model.coverage.ruled} of ${model.queue.length} ruled</p>
      <progress data-meter max="${model.queue.length}" value="${model.coverage.ruled}"></progress>
      <button type="button" class="export" data-export>Export rulings.json</button>
    </div>
    ${model.queue.map((entry, at) => card(model, byId.get(entry.key)!, at, entry.group))}
    <div class="pager">
      <button type="button" data-step="-1">Previous</button>
      <button type="button" data-step="1">Next</button>
      <button type="button" data-next-open>Next unruled</button>
    </div>`;
}
