/** What did the assistant claim after the run, and does each number it states match the data? */
import type { PageClaim } from "../declare-report-page";
import { decimal, count, shortCpu } from "../format-values";
import { el } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { sharedCpu } from "./draw-reading-seconds";
import { emptyState } from "./draw-reading-parts";

const value = (number: number) => Number.isInteger(number) ? count(number) : decimal(number);

export function showEvidence(ctx: ReportContext, claim: PageClaim) {
  const { judge, arm, outcome, verdict, bucket, line, line_arm, cpu } = claim.filter;
  const shared = sharedCpu(ctx.page.readings.filter(one => one.arm === (arm ?? ctx.facts().primaryArm)));
  ctx.view.set({
    tab: claim.tab, claim: claim.id, judge: judge === null ? null : ctx.page.judges[judge]!.key, outcome,
    // A wrong merge is a "same" answer; every other outcome starts from the "different" answers.
    arm: arm === null ? null : ctx.page.arms[arm]!.id, mode: verdict ?? (outcome === "wrong_merge" ? "YES" : "NO"),
    bucket, line, by: line_arm ?? "rules",
    // The CPU control only narrows to the shared CPU, so a claim about another CPU shows them all.
    cpu: cpu !== null && shared === shortCpu(cpu) ? "shared" : null,
  });
  // Only the verdict and fold-line views point at pairs themselves; elsewhere the pairs open beside the view.
  if (claim.cases.length > 0 && claim.tab !== "verdict" && claim.tab !== "line") ctx.openPair(claim.cases[0]!, claim.cases);
}

function claimItem(ctx: ReportContext, claim: PageClaim) {
  const n = claim.cases.length;
  return el("li", { class: ctx.view.get().claim === claim.id ? "claim chosen" : "claim" },
    el("p", {}, claim.text),
    el("div", { class: "claim-numbers" }, ...claim.numbers.map(number => el("span", {
      class: number.matches ? "chip number" : "chip number caution",
    }, `${number.label}: ${value(number.value)}`, number.matches ? null
      : el("strong", {}, ` - data says ${number.actual === null ? "nothing" : value(number.actual)}`)))),
    el("button", { type: "button", class: "link", "data-key": `evidence:${claim.id}`, on: { click: () => showEvidence(ctx, claim) } },
      n > 0 ? `Evidence (${n})` : "Evidence"),
    claim.unruled_skipped > 0 ? el("span", { class: "note" }, `${claim.unruled_skipped} unruled pairs left out`) : null);
}

const written = (ctx: ReportContext, rulingsSeen: number) => {
  const later = ctx.facts().ruledPairs - rulingsSeen;
  return el("p", { class: "eyebrow" }, "Written by an AI assistant after the run",
    later > 0 ? el("span", { class: "chip caution" }, `before your last ${later} rulings`) : null);
};

/** The headline and the verdict claims, or why there is none. */
export function analysisCard(ctx: ReportContext) {
  const { analysis } = ctx.page;
  if (analysis.state === "none") {
    return el("section", { class: "card analysis empty" },
      emptyState("note", "The analysis is not written yet. Render again with --analysis once it is."));
  }
  if (analysis.state === "rejected") {
    return el("section", { class: "card analysis error", role: "alert" },
      el("h2", {}, "The analysis file was not used"), el("p", {}, `${analysis.file}: ${analysis.problem}`),
      el("p", { class: "note" }, "Everything measured in this report is unaffected. Fix the file and render again."));
  }
  const own = analysis.claims.filter(claim => claim.tab === "verdict");
  return el("section", { class: "card analysis", "aria-label": "Analysis" },
    written(ctx, analysis.rulings_seen), el("h2", {}, analysis.headline),
    el("ul", { class: "claims" }, ...(own.length ? own : analysis.claims.slice(0, 4)).map(claim => claimItem(ctx, claim))));
}

/** A tab's own claims, above its charts. */
export function tabClaims(ctx: ReportContext, tab: PageClaim["tab"]) {
  const { analysis } = ctx.page;
  if (analysis.state !== "ready") return null;
  const own = analysis.claims.filter(claim => claim.tab === tab);
  return own.length === 0 ? null : el("section", { class: "card analysis", "aria-label": "Analysis" },
    written(ctx, analysis.rulings_seen), el("ul", { class: "claims" }, ...own.map(claim => claimItem(ctx, claim))));
}
