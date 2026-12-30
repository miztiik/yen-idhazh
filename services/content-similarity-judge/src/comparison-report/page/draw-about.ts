/** What is this report made of: its runs, weights, prompts, replay days and sample? */
import { count, utcTime } from "../format-values";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";

export function createAbout(ctx: ReportContext, footer: HTMLElement) {
  const body = el("div");
  footer.append(el("details", { class: "about" }, el("summary", {}, "About this data"), body));
  return () => {
    const { page } = ctx;
    const trusted = page.days.filter(day => day.trusted);
    const { near_line, about } = page;
    const asked = about.repeated.reduce((sum, one) => sum + one.total, 0);
    const changed = about.repeated.reduce((sum, one) => sum + one.changed, 0);
    const rows = (head: string[], cells: (string | null)[][]) => el("div", { class: "scroll-x" }, el("table", {},
      el("thead", {}, el("tr", {}, ...head.map(title => el("th", { scope: "col" }, title)))),
      el("tbody", {}, ...cells.map(row => el("tr", {}, ...row.map(cell => el("td", {}, cell ?? "-")))))));
    redraw(body,
      el("h3", {}, "Runs"),
      rows(["Run", "Prompt", "Commit", "llama.cpp", "Judges read", "Folder"], about.runs.map(run => [
        run.run_id, page.arms[run.arm]!.label, run.git_sha.slice(0, 10), run.runtime, run.judges.join(", "), run.folder])),
      el("h3", {}, "Judges"),
      rows(["Key", "Name", "Preset", "Weights"], page.judges.map(judge => [
        judge.key, `${judge.name}${judge.current ? " (today's judge)" : ""}`, judge.models_file, judge.weights])),
      el("dl", { class: "facts" },
        el("dt", {}, "Analysis names prompts by"), el("dd", {}, page.arms.map(arm => `${arm.id} = ${arm.label}`).join("; ")),
        ...asked ? [el("dt", {}, "Repeated readings"),
          el("dd", {}, `${asked} asked again under the same prompt, ${asked - changed} with the same verdict; the first is shown`)] : [],
        el("dt", {}, "Replayed days"), el("dd", {}, `${trusted[0]?.date ?? "-"} to ${trusted.at(-1)?.date ?? "-"}, ${trusted.length} trusted of ${page.days.length}`),
        el("dt", {}, "Near-line sample"), el("dd", {}, `${near_line.picked} of ${count(near_line.eligible)} pairs scored ${near_line.min_score.toFixed(2)} to ${near_line.max_score.toFixed(2)}`),
        el("dt", {}, "Fold line today"), el("dd", {}, page.today.toFixed(2)),
        el("dt", {}, "Pick rule"), el("dd", {}, `Today's judge stays unless another gets ${page.pick_margin} more ruled pairs right and passes the planted-instruction case.`),
        el("dt", {}, "Rulings"), el("dd", {}, `${count(ctx.facts().ruledPairs)} same or different; ${about.unmatched_rulings} name pairs not in this report`),
        el("dt", {}, "Rendered"), el("dd", {}, utcTime(page.rendered_at))),
      el("p", { class: "note" }, "Private: this file holds published article text."));
  };
}
