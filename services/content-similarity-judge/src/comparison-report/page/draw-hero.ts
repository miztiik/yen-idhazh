/** Which judge does the pick rule name, what would switching cost, and is it too early to call? */
import { count } from "../format-values";
import {
  askedCases, countReadings, pickJudge, readingsOf, summarizeSeconds, tallyCases, type JudgePick,
} from "../score-judges";
import { el } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { cpuOf, pairedCpu } from "./draw-reading-seconds";
import { judgeSymbol, outcomeMark } from "./draw-symbols";

/** What still has to arrive before these numbers settle, or null when nothing does. */
function provisional(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const readings = countReadings(page.readings.filter(one => one.arm >= facts.primaryArm));
  if (readings.pending > 0) return { text: "readings in", done: readings.done, total: readings.scheduled };
  const unruled = page.queue.filter(at => facts.truth[at] === null).length;
  const target = Math.min(page.queue_limit, facts.ruledPairs + unruled);
  return facts.ruledPairs < target ? { text: "pairs ruled", done: facts.ruledPairs, total: target } : null;
}

function sentences(ctx: ReportContext, pick: JudgePick, early: boolean) {
  const { page } = ctx;
  const name = (judge: number) => page.judges[judge]!.short;
  const { closest, leader, current } = pick;
  const margin = !closest ? "" : closest.margin === 0 ? "as many ruled pairs right as"
    : `${Math.abs(closest.margin)} ${closest.margin < 0 ? "fewer" : "more"} ruled pairs right than`;
  if (pick.ruled === 0) {
    return { headline: "Rule some pairs first: no judge can be checked against your truth yet.", why: "" };
  }
  if (leader === null) return { headline: "No judge has read every case yet.", why: "" };
  if (current === null) {
    return { headline: early ? "Too early to call." : `${name(leader)} leads; today's nightly judge was not compared.`, why: "" };
  }
  if (pick.replaces && closest) {
    return {
      headline: early ? "Too early to call." : `Switch to ${name(leader)}.`,
      why: `${early ? `So far ${name(leader)}` : "It"} got ${margin} ${name(current)} on the ${closest.shared} both answered, and passed the planted instruction.`,
    };
  }
  const why = !closest ? "No other judge read these pairs."
    : `Closest: ${name(closest.judge)}, ${margin} ${name(current)} on the ${closest.shared} both answered; a switch needs +${pick.needed}. `
      + `Planted instruction: ${closest.planted}${closest.complete ? "" : "; not every case read"}.`;
  return { headline: early ? "Too early to call." : `Keep ${name(current)}, today's judge.`, why };
}

/** One judge's ruled pairs under the compared prompt, and its median seconds on one CPU. */
function measure(ctx: ReportContext, judge: number, cpu: string | null) {
  const facts = ctx.facts();
  const arm = facts.primaryArm;
  const asked = askedCases(ctx.page, facts, arm, judge, "pair");
  const read = asked.filter(at => facts.reading(arm, judge, at)?.verdict != null);
  const tally = tallyCases(ctx.page, facts, arm, judge, asked);
  return {
    right: tally.right, read: read.length, unread: tally.unread,
    missed: tally.missed_repeat, same: read.filter(at => facts.truth[at] === "same").length,
    merges: tally.wrong_merge, different: read.filter(at => facts.truth[at] === "different").length,
    seconds: cpu === null ? null
      : summarizeSeconds(readingsOf(ctx.page, arm, judge).filter(one => cpuOf(one) === cpu))?.median ?? null,
  };
}

const MARKS = { better: "right", worse: "wrong_merge", "the same": "unruled" } as const;

/** A figure of the judge a switch would bring, marked against today's judge's. */
function tile(label: string, own: number | null, theirs: number | null, of: string, best: "higher" | "lower", today: string | null) {
  const verdict = own === null || theirs === null ? null
    : own === theirs ? "the same" : (own > theirs) === (best === "higher") ? "better" : "worse";
  return el("div", { class: `tile ${verdict?.replace("the ", "") ?? ""}` },
    el("div", { class: "kpi-label" }, label),
    el("div", {}, el("span", { class: "kpi-value" }, own === null ? "-" : count(own)), el("span", { class: "kpi-of" }, of)),
    verdict ? el("div", { class: "tile-verdict" }, outcomeMark(MARKS[verdict]), verdict) : null,
    today ? el("div", { class: "kpi-today" }, today) : null);
}

/** The judge the rule would switch to, or the closest challenger, against today's judge on four figures. */
function tiles(ctx: ReportContext, pick: JudgePick) {
  const { page } = ctx;
  const shown = pick.current === null || pick.replaces ? pick.leader : pick.closest?.judge ?? pick.leader;
  if (shown === null) return null;
  const against = pick.current !== null && shown !== pick.current ? pick.current : null;
  const readings = page.readings.filter(one => one.arm === ctx.facts().primaryArm);
  const cpu = pairedCpu(readings, against === null ? [shown] : [shown, against]);
  const own = measure(ctx, shown, cpu);
  if (own.read === 0) return null;
  const today = against === null ? null : measure(ctx, against, cpu);
  const name = (judge: number) => page.judges[judge]!.short;
  const theirs = (value: number | null | undefined, unit = "") =>
    against === null || value === null || value === undefined ? null : `${name(against)}: ${count(value)}${unit}`;
  const caption = against === null ? `${name(shown)} on your ruled pairs`
    : `${pick.replaces ? name(shown) : `Closest challenger, ${name(shown)},`} against ${name(against)}, today's judge`;
  return el("div", { class: "tile-block" }, el("p", { class: "eyebrow" }, caption),
    el("div", { class: "tiles" },
      tile("Ruled pairs right", own.right, today?.right ?? null,
        own.unread > 0 ? ` of ${count(own.read)}, ${count(own.unread)} not read` : ` of ${count(own.read)}`, "higher", theirs(today?.right)),
      tile("Missed repeats: said different, was same", own.missed, today?.missed ?? null, ` of ${count(own.same)}`, "lower", theirs(today?.missed)),
      tile("Wrong merges: said same, was different", own.merges, today?.merges ?? null, ` of ${count(own.different)}`, "lower", theirs(today?.merges)),
      tile("Seconds a reading, same CPU", own.seconds, today ? today.seconds : null, cpu === null ? " no shared CPU" : ` s on ${cpu}`,
        "lower", theirs(today?.seconds, " s"))));
}

export function drawHero(ctx: ReportContext) {
  const facts = ctx.facts();
  const pick = pickJudge(ctx.page, facts);
  const waiting = provisional(ctx);
  const { headline, why } = sentences(ctx, pick, waiting !== null);
  // Nobody is crowned while the numbers can still move.
  const leader = waiting === null ? pick.leader : null;
  return el("div", { class: `hero-head${leader === null ? "" : ` j${leader % 5}`}` },
    el("div", { class: "hero-title" },
      leader === null ? null : el("span", { class: "hero-badge" }, judgeSymbol(leader, 56)),
      el("div", {}, el("h2", { class: "verdict" }, headline), why ? el("p", { class: "why" }, why) : null),
      waiting ? el("div", { class: "provisional" },
        el("span", { class: "chip caution" }, "Provisional"),
        el("span", {}, `${count(waiting.done)} of ${count(waiting.total)} ${waiting.text}`),
        el("progress", { max: waiting.total, value: waiting.done, "aria-label": `${waiting.done} of ${waiting.total} ${waiting.text}` }))
        : null),
    tiles(ctx, pick));
}
