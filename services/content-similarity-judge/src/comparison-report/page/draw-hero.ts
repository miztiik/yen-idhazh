/** Which judge does the pick rule name, why, and are its numbers still provisional? */
import { count } from "../format-values";
import { askedCases, countReadings, pickJudge, readingsOf, summarizeSeconds, tallyCases } from "../score-judges";
import { el } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { judgeSymbol } from "./draw-symbols";

/** What still has to arrive before these numbers settle, or null when nothing does. */
function provisional(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const readings = countReadings(page.readings.filter(one => one.arm === facts.primaryArm));
  if (readings.pending > 0) return { text: "readings in", done: readings.done, total: readings.scheduled };
  const unruled = page.queue.filter(at => facts.truth[at] === null).length;
  const target = Math.min(page.queue_limit, facts.ruledPairs + unruled);
  return facts.ruledPairs < target ? { text: "pairs ruled", done: facts.ruledPairs, total: target } : null;
}

function sentences(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const pick = pickJudge(page, facts);
  const name = (judge: number) => page.judges[judge]!.short;
  const { closest, leader, current } = pick;
  const margin = !closest ? "" : closest.margin === 0 ? "as many ruled pairs right as"
    : `${Math.abs(closest.margin)} ${closest.margin < 0 ? "fewer" : "more"} ruled pairs right than`;
  if (pick.ruled === 0) {
    return { pick, headline: "Rule some pairs first: no judge can be checked against your truth yet.", why: "" };
  }
  if (leader === null) return { pick, headline: "No judge has read every case yet.", why: "" };
  if (current === null) {
    return { pick, headline: `${name(leader)} leads; today's nightly judge was not compared.`, why: "" };
  }
  if (pick.replaces && closest) {
    return {
      pick, headline: `Switch to ${name(leader)}.`,
      why: `It got ${margin} ${name(current)} on the ${closest.shared} both answered, and passed the planted instruction.`,
    };
  }
  const why = !closest ? "No other judge read these pairs."
    : `Closest: ${name(closest.judge)}, ${margin} ${name(current)} on the ${closest.shared} both answered; a switch needs +${pick.needed}. `
      + `Planted instruction: ${closest.planted}${closest.complete ? "" : "; not every case read"}.`;
  return { pick, headline: `Keep ${name(current)}, today's judge.`, why };
}

function kpi(value: string, of: string, label: string, today: string | null) {
  return el("div", { class: "kpi" }, el("div", {}, el("span", { class: "kpi-value" }, value), el("span", { class: "kpi-of" }, of)),
    el("div", { class: "kpi-label" }, label), today ? el("div", { class: "kpi-today" }, today) : null);
}

export function drawHero(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const { pick, headline, why } = sentences(ctx);
  const arm = facts.primaryArm;
  const leader = pick.leader;
  const waiting = provisional(ctx);
  const stats = (judge: number) => {
    const asked = askedCases(page, facts, arm, judge, "pair");
    const tally = tallyCases(page, facts, arm, judge, asked);
    return {
      tally, read: tally.total - tally.unread,
      same: asked.filter(at => facts.truth[at] === "same" && facts.reading(arm, judge, at)?.verdict != null).length,
      seconds: summarizeSeconds(readingsOf(page, arm, judge)),
    };
  };
  const own = leader === null ? null : stats(leader);
  const today = leader !== null && pick.current !== null && leader !== pick.current ? stats(pick.current) : null;
  return el("div", { class: `hero-head${leader === null ? "" : ` j${leader % 5}`}` },
    el("div", { class: "hero-title" },
      leader === null ? null : el("span", { class: "hero-badge" }, judgeSymbol(leader, 56)),
      el("div", {}, el("h2", { class: "verdict" }, headline), why ? el("p", { class: "why" }, why) : null),
      waiting ? el("div", { class: "provisional" },
        el("span", { class: "chip caution" }, "Provisional"),
        el("span", {}, `${count(waiting.done)} of ${count(waiting.total)} ${waiting.text}`),
        el("progress", { max: waiting.total, value: waiting.done, "aria-label": `${waiting.done} of ${waiting.total} ${waiting.text}` }))
        : null),
    own && own.read > 0 ? el("div", { class: "kpis" },
      kpi(count(own.tally.right), ` of ${count(own.read)}`,
        own.tally.unread > 0 ? `ruled pairs right, ${count(own.tally.unread)} not read yet` : "ruled pairs right",
        today ? `today's judge: ${today.tally.right} of ${today.read}` : null),
      kpi(count(own.tally.missed_repeat), ` of ${count(own.same)}`, "missed repeats: said different, was same",
        today ? `today's judge: ${today.tally.missed_repeat} of ${today.same}` : null),
      kpi(own.seconds ? count(own.seconds.median) : "-", " s", "median seconds a reading",
        today?.seconds ? `today's judge: ${count(today.seconds.median)} s` : null)) : null);
}
