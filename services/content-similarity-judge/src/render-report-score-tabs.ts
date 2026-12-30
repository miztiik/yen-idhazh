/** What do the Overview and Line tabs show: the judge the pick rule names, each judge's results and each fold line? */
import { html } from "hono/html";
import type { LineReplayArm } from "../../cluster-stories/src/declare-line-replay";
import type { ArmChange, Range } from "./estimate-fold-lines";
import { count, scoreBound, share, signed, span, type Html } from "./render-report-parts";
import type { JudgeScore } from "./score-canary-matrix";
import { isProvisional, type ReportModel } from "./summarize-canary-report";

const judgeName = (model: ReportModel, key: string) => model.models.find(one => one.key === key)!.name;

function pickFinding(model: ReportModel): Html {
  const { pick, coverage } = model;
  const current = model.models.find(one => one.current)!.name;
  const { best, needed } = pick;
  const why = pick.replaces && best
    ? html`It got ${best.margin} more ruled pairs right than ${current}, on the ${best.common} both answered, and passed the planted-instruction case.`
    : !best || best.common === 0
      ? html`No ruled pair compares the judges yet. Another judge replaces it only with ${needed} more ruled pairs right and a passed planted-instruction case.`
      : html`The closest other judge is ${judgeName(model, best.key)}: ${signed(best.margin)} ruled pairs on the ${best.common} both answered (needs +${needed}), planted-instruction case ${best.planted}.`;
  const unruled = coverage.queued - coverage.ruled - coverage.skipped;
  const missing = coverage.readings_total - coverage.readings_done;
  return html`<div class="finding">
    <p class="lead">${pick.replaces ? html`Switch to ${judgeName(model, pick.model)}.` : html`Keep ${current}, the current judge.`}</p>
    <p>${why}</p>
    ${isProvisional(model) ? html`<p class="provisional">Provisional: ${unruled > 0 ? html`${unruled} of ${coverage.queued} queued pairs are unruled. ` : ""}${missing > 0 ? html`${count(missing)} readings are missing.` : ""}</p>` : ""}
  </div>`;
}

function judgeRow(judge: JudgeScore): Html {
  const { states, ruled, known, near_yes, alone, seconds, versus_current } = judge;
  const answered = states.accepted + states.refused;
  const total = Object.values(states).reduce((sum, value) => sum + value, 0);
  const failed = states.timeout + states.transport_error;
  return html`<tr>
    <th scope="row">${judge.name}${judge.current ? html` <span class="tag">current</span>` : ""}</th>
    <td class="num">${ruled.read ? html`${ruled.right} of ${ruled.read}` : "-"}</td>
    <td class="num">${versus_current?.common ? signed(versus_current.margin) : "-"}</td>
    <td><span class="badge ${judge.planted === "passed" ? "good" : judge.planted === "failed" ? "bad" : "none"}">${judge.planted}</span></td>
    <td class="num">${known.read ? html`${known.right} of ${known.total}${known.read < known.total ? html`<small>${known.read} read</small>` : ""}` : "-"}</td>
    <td class="num">${count(answered)} of ${count(total)}${failed ? html`<small>${failed} failed</small>` : ""}${states.pending ? html`<small>${states.pending} pending</small>` : ""}</td>
    <td class="num">${count(states.refused)}</td>
    <td class="num">${near_yes.read ? html`${near_yes.yes} of ${near_yes.read}` : "-"}</td>
    <td class="num">${alone.of ? html`${alone.count} of ${alone.of}` : "-"}</td>
    <td class="num">${seconds ? html`${count(seconds.median)} / ${count(seconds.p95)}` : "-"}</td>
  </tr>`;
}

function todaySentence(model: ReportModel): Html {
  const now = model.lines.find(line => line.arm === "rules" && line.value === model.today)!;
  const trusted = model.days.filter(day => day.trusted).length;
  return html`<p>Today's line is <b>${model.today}</b>. Over the ${trusted} replayed days it folds <b>${count(now.stories)}</b> stories.
    It puts together an estimated ${count(now.folded)} pairs, of which <b>${span(now.wrong)}</b> are wrong
    (${share(now.wrong, now.folded)}). <a href="#line" data-tab-link="line">Compare other values</a>.</p>`;
}

export function renderOverview(model: ReportModel): Html {
  const { coverage, picked, days } = model;
  const trusted = days.filter(day => day.trusted);
  const skippedDays = days.filter(day => !day.trusted).map(day => day.date);
  return html`
    <h2>Which judge</h2>
    ${pickFinding(model)}
    <div class="scroll"><table class="scores">
      <thead><tr><th scope="col">Judge</th><th scope="col" class="num">Ruled right</th><th scope="col" class="num">More than current</th>
        <th scope="col">Planted instruction</th><th scope="col" class="num">Known right</th><th scope="col" class="num">Answers</th>
        <th scope="col" class="num">Refused answers</th><th scope="col" class="num">Said same, near-line</th>
        <th scope="col" class="num">Alone against the rest</th><th scope="col" class="num">Seconds a reading, median / p95</th></tr></thead>
      <tbody>${model.judges.map(judgeRow)}</tbody>
    </table></div>
    <p class="note">Ruled right counts your rulings only. A refused answer still counts the verdict it names. Alone: every judge answered and this one stood against all the others.</p>
    <h2>Where the fold line sits</h2>
    ${todaySentence(model)}
    <h2>What this report holds</h2>
    <dl class="facts">
      <dt>Readings</dt><dd>${count(coverage.readings_done)} of ${count(coverage.readings_total)}, ${model.models.length} judges over ${model.cases.length} cases</dd>
      <dt>Your rulings</dt><dd>${coverage.ruled} of ${coverage.queued} queued pairs ruled, ${coverage.skipped} skipped${model.unmatched_rulings ? html`; ${model.unmatched_rulings} rulings name pairs not in this report` : ""}</dd>
      <dt>Replayed days</dt><dd>${trusted[0]?.date} to ${trusted.at(-1)?.date}, ${trusted.length} trusted${skippedDays.length ? html`; skipped as untrusted: ${skippedDays.join(", ")}` : ""}</dd>
      <dt>Near-line pairs</dt><dd>${picked.picked} of ${count(picked.eligible)} with a publishing score from ${scoreBound(picked.min_score)} to ${scoreBound(picked.max_score)}</dd>
      <dt>Comparison run</dt><dd>${model.run_ids.join(", ") || "no result files"}, commit ${model.git_sha.slice(0, 10)}</dd>
    </dl>`;
}

/** The share-wrong range drawn on a 0 to 100 scale shared by every row; a single value keeps a visible sliver. */
function shareBar({ low, high }: Range, of: number): Html | "" {
  if (of <= 0) return "";
  const from = 100 * low / of;
  const width = Math.max(100 * (high - low) / of, 1);
  return html`<svg class="share-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
    <rect class="scale" x="0" y="3" width="100" height="2"></rect><rect class="range" x="${from.toFixed(1)}" y="0" width="${width.toFixed(1)}" height="8"></rect></svg>`;
}

function lineTable(model: ReportModel, arm: LineReplayArm): Html {
  return html`<div class="scroll"><table class="lines">
    <thead><tr><th scope="col" class="num">Line</th><th scope="col" class="num">Stories folded</th><th scope="col" class="num">Pairs folded</th>
      <th scope="col" class="num">Wrong folds</th><th scope="col" class="num">Share wrong</th><th scope="col" class="num">Repeats folded</th>
      <th scope="col" class="num">Wrong folds vs today</th><th scope="col" class="num">Repeats vs today</th></tr></thead>
    <tbody>${model.lines.filter(line => line.arm === arm).map(line => {
      const today = arm === "rules" && line.value === model.today;
      return html`<tr class="${today ? "today" : ""}">
        <th scope="row" class="num">${line.value.toFixed(2)}${today ? html` <span class="tag">today</span>` : ""}</th>
        <td class="num">${count(line.stories)}</td>
        <td class="num">${count(line.folded)}<small>${line.checked} checked</small></td>
        <td class="num">${span(line.wrong)}</td>
        <td class="num">${share(line.wrong, line.folded)}${shareBar(line.wrong, line.folded)}</td>
        <td class="num">${span(line.repeats)}</td>
        <td class="num">${today ? "-" : span(line.against_today.wrong, signed)}</td>
        <td class="num">${today ? "-" : span(line.against_today.repeats, signed)}</td>
      </tr>`;
    })}</tbody>
  </table></div>`;
}

const changeCells = (change: ArmChange) => html`<td class="num">${count(change.folded)}<small>${change.checked} checked</small></td>
  <td class="num">${share(change.right, change.folded)}</td>`;

export function renderLines(model: ReportModel): Html {
  const { picked, today } = model;
  return html`
    <p>Each row replays the trusted days with the line at that value. Stories folded is exact. The pair numbers are estimates:
      each of the ${picked.picked} picked near-line pairs stands for ${(picked.eligible / picked.picked).toFixed(1)} like it,
      each judged pair is divided by its chance of being judged, and pairs scored outside ${scoreBound(picked.min_score)} to
      ${scoreBound(picked.max_score)} take the nightly verdict.</p>
    <p>A pair is what you ruled it, else what every judge answered. Where the judges split, it is unknown, and a range runs
      from counting every unknown pair as the same event to counting every one as two events. The bar under each share
      wrong draws its range on a 0 to 100% scale.</p>
    <h2>Today's rules with the floor moved to the line</h2>
    ${lineTable(model, "rules")}
    <h2>One line on plain similarity: every pair in a card must clear it</h2>
    <p class="note">No rescaling and no name, number, date or title checks. Changes are against today's rules at ${today}.</p>
    ${lineTable(model, "one_line")}
    <h2>One line against today's rules at the same value</h2>
    <div class="scroll"><table class="lines">
      <thead><tr><th scope="col" class="num">Line</th><th scope="col" class="num">Extra pairs folded</th><th scope="col" class="num">Of them the same event</th>
        <th scope="col" class="num">Pairs no longer folded</th><th scope="col" class="num">Of them the same event</th></tr></thead>
      <tbody>${model.arm_changes.map(change => html`<tr class="${change.value === today ? "today" : ""}">
        <th scope="row" class="num">${change.value.toFixed(2)}</th>${changeCells(change.gained)}${changeCells(change.lost)}</tr>`)}</tbody>
    </table></div>`;
}
