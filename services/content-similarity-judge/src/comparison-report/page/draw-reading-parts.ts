/** How are a judge, an answer, an outcome, a reason and a sealed pair shown wherever they appear? */
import type { PageReading, Outcome, ReportPage } from "../declare-report-page";
import { OUTCOME_WORDS, verdictWord } from "../grade-reading";
import { markRawReason } from "../mark-reason-characters";
import { el, type Child } from "./build-elements";
import { emptyIcon, judgeSymbol, lockIcon, outcomeMark, verdictIcon } from "./draw-symbols";

export const judgeTag = (page: ReportPage, judge: number, name: "short" | "name" = "short") =>
  el("span", { class: `judge-tag j${judge % 5}` }, judgeSymbol(judge, 14), page.judges[judge]![name]);

/** A table row that is one judge's, lightly tinted in its hue. */
export const judgeRow = (judge: number) => `judge-row j${judge % 5}`;

export const caseTitles = (page: ReportPage, at: number): [string, string] => {
  const one = page.cases[at]!;
  return one.sides
    ? [one.sides[0].title ?? "Untitled story", one.sides[1].title ?? "Untitled story"]
    : [one.id, "No published text in this report"];
};

export const inPromptChip = (page: ReportPage, at: number) => page.cases[at]!.in_prompt === null ? null
  : el("span", { class: "chip in-prompt", title: `The prompt copies this case: ${page.cases[at]!.in_prompt}` }, "in prompt");

export const answerWords = (reading: PageReading | undefined) =>
  !reading || reading.state === "pending" ? "not read yet" : verdictWord(reading.verdict);

export const answerBadge = (reading: PageReading | undefined) => el("span", { class: "answer" },
  verdictIcon(reading?.verdict ?? null), answerWords(reading),
  reading && reading.state !== "accepted" && reading.state !== "pending"
    ? el("span", { class: "chip caution" }, reading.state === "refused" ? "reason refused" : reading.state) : null);

export const outcomeChip = (outcome: Outcome) =>
  el("span", { class: `chip outcome o-${outcome}` }, outcomeMark(outcome), OUTCOME_WORDS[outcome]);

/** The reason as written, with every character that broke the rule marked by its code point. */
export function reasonNodes(reading: PageReading): Child[] {
  if (reading.state === "pending") return [];
  if (reading.raw_reason === null) return [reading.reason ?? "No reason."];
  const marked = el("span", { class: "raw-reason" }, ...markRawReason(reading.raw_reason).map(part => "text" in part
    ? part.text
    : el("mark", { class: "changed", title: part.change },
      /\p{Cf}|\p{Cc}|\p{Zs}/u.test(part.char) ? "" : part.char, el("span", { class: "code" }, part.code))));
  return reading.state === "accepted"
    ? [el("span", {}, reading.reason ?? "No reason."), el("span", { class: "as-written" }, "as written: ", marked)]
    : [marked];
}

export const sealedCard = (...actions: Child[]) => el("div", { class: "sealed" }, lockIcon(20),
  el("p", {}, "Answers appear after you rule."), ...actions);

export const emptyState = (icon: Parameters<typeof emptyIcon>[0], sentence: string, ...actions: Child[]) =>
  el("div", { class: "empty-state" }, emptyIcon(icon), el("p", {}, sentence), ...actions);
