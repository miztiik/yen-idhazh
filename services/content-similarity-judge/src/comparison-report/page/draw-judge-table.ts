/** Which weights, answer counts, tokens, speeds and CPUs does each judge have under each prompt? */
import { quantile } from "d3-array";
import type { PageReading } from "../declare-report-page";
import { count, decimal, shortCpu } from "../format-values";
import { countReadings, readingsOf, summarizeSeconds } from "../score-judges";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { judgeTag } from "./draw-reading-parts";

const median = (values: number[]) => values.length ? quantile(values.sort((a, b) => a - b), 0.5)! : null;
const tokens = (readings: PageReading[], key: "prompt_tokens" | "completion_tokens") =>
  median(readings.flatMap(one => one[key] === null ? [] : [one[key]!]));
const rate = (readings: PageReading[], stage: "prompt" | "predicted") => median(readings.flatMap(one => {
  const [n, ms] = [one.timings?.[`${stage}_n`], one.timings?.[`${stage}_ms`]];
  return n && ms ? [1000 * n / ms] : [];
}));

export function createJudgeTable(ctx: ReportContext, container: HTMLElement) {
  const body = el("div", { class: "scroll-x" });
  container.append(el("details", { class: "card table-card" }, el("summary", {}, "All counts, tokens, speeds and CPUs"), body));
  return () => {
    const { page } = ctx;
    const rows = [...page.arms.keys()].reverse().flatMap(arm => page.arms[arm]!.judges.map(judge => ({ arm, judge })));
    const head = ["Judge", "Prompt", "Weights", "Answers", "Refused", "Cleaned", "Timed out or failed",
      "Median tokens, prompt + answer", "p95 seconds", "Prompt tokens/s", "Answer tokens/s", "CPUs"];
    redraw(body, el("table", {},
      el("thead", {}, el("tr", {}, ...head.map(title => el("th", { scope: "col" }, title)))),
      el("tbody", {}, ...rows.map(({ arm, judge }) => {
        const readings = readingsOf(page, arm, judge);
        const counts = countReadings(readings);
        const seconds = summarizeSeconds(readings);
        const [prompt, answer] = [tokens(readings, "prompt_tokens"), tokens(readings, "completion_tokens")];
        const [promptRate, answerRate] = [rate(readings, "prompt"), rate(readings, "predicted")];
        const cpus = [...new Set(readings.flatMap(one => one.cpu === null ? [] : [shortCpu(one.cpu)]))].sort();
        const one = page.judges[judge]!;
        return el("tr", {},
          el("th", { scope: "row" }, judgeTag(page, judge, "name")),
          el("td", {}, page.arms[arm]!.label),
          el("td", { title: one.weights }, one.quant ?? "-"),
          el("td", { class: "num" }, `${count(counts.accepted + counts.refused)} of ${count(counts.scheduled)}`),
          el("td", { class: "num" }, count(counts.refused)),
          el("td", { class: "num" }, count(counts.cleaned)),
          el("td", { class: "num" }, count(counts.timeout + counts.failed)),
          el("td", { class: "num" }, prompt === null || answer === null ? "-" : `${count(prompt)} + ${count(answer)}`),
          el("td", { class: "num" }, seconds ? count(seconds.p95) : "-"),
          el("td", { class: "num" }, promptRate === null ? "not recorded" : decimal(promptRate)),
          el("td", { class: "num" }, answerRate === null ? "not recorded" : decimal(answerRate)),
          el("td", {}, cpus.join(", ") || "-"));
      }))));
  };
}
