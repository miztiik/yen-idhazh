/** The reasons tab: why each judge answered different or same, and which reasons broke the writing rule. */
import type { PageReading, ReasonChange } from "../declare-report-page";
import { count } from "../format-values";
import { gradeVerdict, OUTCOME_WORDS } from "../grade-reading";
import { el, redraw, segmented } from "./build-elements";
import { chosenClaim, citeClass, citesBar } from "./cite-claim";
import type { ReportContext, View } from "./declare-report-context";
import { tabClaims } from "./draw-claims";
import {
  caseTitles, emptyState, inPromptChip, judgeTag, outcomeChip, reasonNodes,
} from "./draw-reading-parts";
import { verdictIcon } from "./draw-symbols";
import type { ReasonMode } from "./keep-view-state";
import { roveMarks } from "./rove-marks";

const CHANGE_WORDS: Record<ReasonChange, string> = {
  dash: "a long or typographic dash", "quote mark": "a curly quote or apostrophe", accent: "an accented letter",
  "other script": "another writing system", emoji: "an emoji", symbol: "another symbol such as a currency sign",
  spacing: "an unusual or invisible space", length: "cut to the length limit", missing: "no reason at all",
};
const NOT_BUCKETED = "not bucketed";
type Bucket = { id: string; name: string; definition: string };

function chosenArm(ctx: ReportContext) {
  const at = ctx.page.arms.findIndex(arm => arm.id === ctx.view.get().arm);
  return at >= 0 ? at : ctx.facts().primaryArm;
}

/** Refused for its characters, or cleaned: the reason as written did not keep the rule. */
const isChanged = (one: PageReading) => one.changes.length > 0;

const WRONG = new Set(["missed_repeat", "wrong_merge"]);
/** A ruled pair answered wrong, either way; or one verdict; or a reason refused or cleaned. */
function isKind(ctx: ReportContext, one: PageReading, mode: ReasonMode) {
  if (mode === "changed") return isChanged(one);
  if (mode !== "wrong") return one.verdict === mode;
  return ctx.page.cases[one.case]!.kind === "pair" && WRONG.has(gradeVerdict(one.verdict, ctx.facts().truth[one.case]!));
}

/** Each judge's readings of the chosen kind, and each reading's buckets. */
function sortReasons(ctx: ReportContext) {
  const { page, view } = ctx;
  const arm = chosenArm(ctx);
  const { mode } = view.get();
  const assigned = new Map(page.analysis.state === "ready"
    ? page.analysis.assignments.filter(one => one.arm === arm).map(one => [`${one.judge}:${one.case}`, one.bucket]) : []);
  const judges = [...page.arms[arm]!.judges].sort((a, b) => a - b).map(judge => {
    const readings = page.readings.filter(one => one.arm === arm && one.judge === judge && one.state !== "pending"
      && isKind(ctx, one, mode));
    const written = mode === "changed" || readings.some(one => assigned.has(`${judge}:${one.case}`));
    const bucketsOf = (one: PageReading): string[] => mode === "changed" ? one.changes
      : [assigned.get(`${judge}:${one.case}`) ?? NOT_BUCKETED];
    return { judge, readings, written, bucketsOf };
  });
  const declared: Bucket[] = mode === "changed"
    ? (Object.keys(CHANGE_WORDS) as ReasonChange[]).map(id => ({ id, name: id, definition: CHANGE_WORDS[id] }))
    : [...page.analysis.state === "ready" ? page.analysis.buckets : [],
      { id: NOT_BUCKETED, name: NOT_BUCKETED, definition: "A reason the analysis put in no bucket." }];
  const share = (id: string) => judges.reduce((sum, { readings, bucketsOf }) => sum
    + (readings.length ? readings.filter(one => bucketsOf(one).includes(id)).length / readings.length : 0), 0);
  const buckets = declared.filter(bucket => share(bucket.id) > 0).sort((a, b) => share(b.id) - share(a.id));
  return { arm, judges, buckets, declared };
}

export function createReasonView(ctx: ReportContext, panel: HTMLElement): View {
  const claims = el("div");
  const controls = el("div", { class: "toolbar" });
  const chart = el("div", { class: "reason-panels", "data-evidence": true });
  const quotes = el("section", { class: "card quotes" });
  panel.append(claims, controls, chart, quotes);
  const refreshers: (() => void)[] = [];

  const outcomeOf = (one: PageReading) => gradeVerdict(one.verdict, ctx.facts().truth[one.case]!);
  const sealed = (one: PageReading) => ctx.facts().sealed[one.case]!;

  function quote(one: PageReading, list: number[]) {
    const truth = ctx.facts().truth[one.case]!;
    return el("li", { class: "quote" },
      el("button", { type: "button", class: "link quote-title", "data-key": `quote:${one.judge}:${one.case}`,
        on: { click: () => ctx.openPair(one.case, list) } }, caseTitles(ctx.page, one.case)[0]),
      el("p", { class: "quote-text" }, ...reasonNodes(one)),
      el("div", { class: "chips" },
        el("span", { class: "answer" }, verdictIcon(one.verdict), one.verdict === "YES" ? "same" : one.verdict === "NO" ? "different" : "no answer"),
        truth === null ? null : outcomeChip(outcomeOf(one)),
        one.state === "refused" ? el("span", { class: "chip caution" }, "reason refused") : null,
        one.state === "accepted" && isChanged(one) ? el("span", { class: "chip caution" }, "reason cleaned") : null,
        inPromptChip(ctx.page, one.case)));
  }

  function quoteList(readings: readonly PageReading[]) {
    const open = readings.filter(one => !sealed(one));
    const hidden = readings.length - open.length;
    const list = open.map(one => one.case);
    return [el("ul", { class: "quote-list" }, ...open.map(one => quote(one, list))),
      hidden ? el("p", { class: "note" }, `${hidden} more are sealed until you rule their pairs.`) : null];
  }

  function judgePanel(
    entry: ReturnType<typeof sortReasons>["judges"][number], buckets: Bucket[], most: number, cited: Set<string>,
  ) {
    const { view, page, tip } = ctx;
    const { judge: chosen, bucket: chosenBucket, mode } = view.get();
    const key = page.judges[entry.judge]!.key;
    const total = entry.readings.length;
    const words = mode === "changed" ? "refused or cleaned" : mode === "wrong" ? "wrong answers" : "reasons";
    const head = el("header", {}, judgeTag(page, entry.judge, "name"), el("span", { class: "note" }, `${total} ${words}`));
    const card = `card reason-panel j${entry.judge % 5}`;
    if (total === 0) return el("section", { class: card }, head, el("p", { class: "note" }, "None."));
    if (!entry.written) {
      return el("section", { class: card }, head,
        el("p", { class: "note" }, "Reason buckets are not written yet; these are the raw reasons."),
        el("div", { class: "quote-scroll", tabindex: "0", "aria-label": `${key} reasons` }, ...quoteList(entry.readings)));
    }
    const bars = el("div", { class: "reason-bars", role: "group", "aria-label": `Reason buckets for ${key}` });
    buckets.forEach((bucket, row) => {
      const own = entry.readings.filter(one => entry.bucketsOf(one).includes(bucket.id));
      const tally = {
        right: own.filter(one => outcomeOf(one) === "right").length,
        missed_repeat: own.filter(one => outcomeOf(one) === "missed_repeat").length,
        wrong_merge: own.filter(one => outcomeOf(one) === "wrong_merge").length,
        unruled: own.filter(one => outcomeOf(one) === "unruled").length,
      };
      const picked = chosen === key && chosenBucket === bucket.id;
      const segments = (Object.entries(tally) as [keyof typeof tally, number][]).filter(([, n]) => n > 0).map(([outcome, n]) => {
        const part = el("span", { class: `bar-part o-${outcome}` });
        part.style.width = `${100 * n / most}%`;
        return part;
      });
      const marked = citeClass(cited.size > 0, cited.has(`${entry.judge}:${bucket.id}`));
      const button = el("button", {
        type: "button", class: `mark reason-row${picked ? " picked" : ""}${marked}`, "data-row": row, "data-x": 0,
        "data-key": `bucket:${key}:${bucket.id}`, "aria-pressed": String(picked),
        on: { click: () => view.set(picked ? { judge: null, bucket: null, claim: null } : { judge: key, bucket: bucket.id, claim: null }) },
      }, el("span", { class: "reason-name" }, bucket.name), el("span", { class: "bar-track" }, ...segments),
      el("span", { class: "reason-value" }, count(own.length)));
      tip.hint(button, () => [el("strong", {}, bucket.name), el("span", {}, bucket.definition),
        el("span", {}, `${own.length} of ${total}: ${tally.right} right, ${tally.missed_repeat + tally.wrong_merge} wrong, ${tally.unruled} not ruled`)]);
      bars.append(button);
    });
    refreshers.push(roveMarks(bars));
    return el("section", { class: card }, head, bars);
  }

  return () => {
    const { page, view } = ctx;
    const { mode, judge, bucket, claim, outcome: filtered } = view.get();
    const { arm, judges, buckets, declared } = sortReasons(ctx);
    redraw(claims, tabClaims(ctx, "reasons"));
    redraw(controls,
      segmented("Answer", [["wrong", "Wrong answers"], ["NO", "Said different"], ["YES", "Said same"], ["changed", "Refused or cleaned"]],
        mode, value => view.set({ mode: value, bucket: null, claim: null })),
      page.arms.length > 1 ? segmented("Prompt", page.arms.map((one, at) => [one.id, one.label] as const), page.arms[arm]!.id,
        value => view.set({ arm: value, bucket: null, claim: null })) : null,
      el("div", { class: "legend" }, outcomeChip("right"), outcomeChip("missed_repeat"), outcomeChip("wrong_merge"), outcomeChip("unruled")),
      el("p", { class: "note" }, mode === "wrong" ? "Ruled pairs answered wrong, either way. Click a bar to read them."
        : mode === "changed" ? "A refused reason still counts its verdict; one reason can be in several groups. Click a bar to read them."
          : "Click a bar to read them."));
    refreshers.length = 0;
    // One scale for every judge, so bar lengths compare across cards.
    const most = Math.max(1, ...judges.flatMap(entry => buckets.map(one =>
      entry.readings.filter(reading => entry.bucketsOf(reading).includes(one.id)).length)));
    const chosenOne = chosenClaim(ctx);
    const cited = new Set(chosenOne?.tab !== "reasons" ? [] : judges.flatMap(entry => buckets
      .filter(one => citesBar(chosenOne, entry.judge, one.id, outcome => entry.readings
        .some(reading => entry.bucketsOf(reading).includes(one.id) && outcomeOf(reading) === outcome)))
      .map(one => `${entry.judge}:${one.id}`)));
    const panels = judges.map(entry => judgePanel(entry, buckets, most, cited));
    if (judges.every(entry => entry.readings.length === 0)) {
      redraw(chart, emptyState("note", mode === "changed" ? "No reason was refused or cleaned under this prompt."
        : mode === "wrong" ? "No judge answered a ruled pair wrong under this prompt." : "No judge gave this answer under this prompt."));
    } else redraw(chart, ...panels);
    for (const refresh of refreshers) refresh();
    // A picked bar lists one judge's quotes; a claim's bucket or outcome may list every judge's.
    const outcome = claim === null ? null : filtered;
    quotes.hidden = bucket === null && outcome === null;
    if (quotes.hidden) {
      redraw(quotes);
      return;
    }
    const picked = declared.find(one => one.id === bucket);
    const groups = judges.filter(entry => judge === null || page.judges[entry.judge]!.key === judge).map(entry => ({
      judge: entry.judge,
      readings: entry.readings.filter(one => (bucket === null || entry.bucketsOf(one).includes(bucket))
        && (outcome === null || (page.cases[one.case]!.kind === "pair" && outcomeOf(one) === outcome))),
    })).filter(group => group.readings.length > 0);
    const who = judge === null ? "Every judge" : page.judges.find(one => one.key === judge)?.name ?? judge;
    const what = [picked?.name ?? bucket, outcome === null ? null : OUTCOME_WORDS[outcome]].filter(Boolean).join(", ");
    redraw(quotes, el("h2", {}, `${who}: ${what}`), picked ? el("p", { class: "note" }, picked.definition) : null,
      ...groups.length === 0 ? [el("p", { class: "note" }, `No reason under the ${page.arms[arm]!.label} matches.`)]
        : groups.flatMap(group => [judge === null ? el("h3", {}, judgeTag(page, group.judge, "name")) : null,
          ...quoteList(group.readings)]));
  };
}
