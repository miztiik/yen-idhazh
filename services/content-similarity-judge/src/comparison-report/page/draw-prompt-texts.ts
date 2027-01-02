/** What do the old, new and live prompts say, which lines differ, and which lines copy a test case? */
import { el } from "./build-elements";
import type { ReportContext } from "./declare-report-context";

type Column = { title: string; source: string; parts: readonly (readonly [string | null, string])[] };
const LIVE = "live nightly prompt";

const lines = (column: Column | undefined) => column
  ? new Set(column.parts.flatMap(([, text]) => text.split("\n").map(line => line.trim())).filter(Boolean)) : null;

function columns(ctx: ReportContext): { list: Column[]; proposed: Column | undefined } {
  const { arms, prompts } = ctx.page;
  const asked = (system: string, reask: string) => [[null, system], ["Sent after the two summaries", reask]] as const;
  const list: Column[] = arms.map(arm => ({
    title: arm.label, source: `run ${arm.run_ids.join(", ")}`, parts: asked(arm.system, arm.reask),
  }));
  let proposed = arms.length > 1 ? list.at(-1) : undefined;
  if (prompts.trial) {
    list.push({ title: "new prompt, not run yet", source: prompts.trial.file, parts: asked(prompts.trial.system, prompts.trial.reask) });
    proposed ??= list.at(-1);
  }
  list.push({ title: LIVE, source: prompts.live.file, parts: [[null, prompts.live.system]] });
  return { list, proposed };
}

/** A canary id without its date, or a pair key's first 8 characters. */
const shortCase = (id: string) => /^[0-9a-f]{64}$/u.test(id) ? id.slice(0, 8) : id.replace(/-\d{8}$/u, "");

/** Whether more than half of one prompt's lines are not in the other, so marking them would mark nearly all of it. */
const rewritten = (from: Set<string>, to: Set<string>) => [...to].filter(line => !from.has(line)).length * 2 > to.size;

export function createPromptTexts(ctx: ReportContext, container: HTMLElement) {
  const { list, proposed } = columns(ctx);
  const old = list[0]!;
  const [oldLines, newLines] = [lines(old)!, lines(proposed)];
  const whole = newLines !== null && (rewritten(oldLines, newLines) || rewritten(newLines, oldLines));
  const marked = new Set(list.filter(column => column !== old && !(column === proposed && whole) && !rewritten(oldLines, lines(column)!)));
  const live = list.find(column => column.title === LIVE)!;
  const mirrors = ctx.page.mirrors;
  const line = (column: Column, text: string) => {
    const trimmed = text.trim();
    const removed = column === old && !whole && newLines !== null && !newLines.has(trimmed);
    const added = marked.has(column) && !oldLines.has(trimmed);
    const copied = column === live ? [] : mirrors.filter(mirror => text.includes(mirror.prompt_text));
    const classes = ["line", trimmed && removed ? "removed" : "", trimmed && added ? "added" : "", copied.length ? "in-prompt" : ""];
    return el("p", { class: classes.filter(Boolean).join(" ") }, text || " ",
      copied.length ? el("span", { class: "chip in-prompt", title: copied.map(one => one.id).join(", ") },
        `in prompt: ${copied.map(one => shortCase(one.id)).join(", ")}`) : null);
  };
  const note = whole
    ? `Most lines changed, so the old and new prompts are shown whole, side by side.${marked.has(live) ? " An accent rule marks a line the live prompt adds to the old one." : ""} Dashed lines copy a test case.`
    : proposed ? "An accent rule marks a line the old prompt does not have; struck lines are gone from the new one. Dashed lines copy a test case."
      : "An accent rule marks a line the first prompt does not have. Dashed lines copy a test case.";
  container.append(el("section", { class: "card" }, el("h2", {}, "The prompts, side by side"),
    el("p", { class: "note" }, note),
    el("div", { class: "prompt-columns" }, ...list.map(column => el("div", { class: "prompt-column" },
      el("h3", {}, column.title), el("p", { class: "note mono" }, column.source),
      el("div", { class: "prompt-text" }, ...column.parts.flatMap(([heading, text]) => [
        heading ? el("p", { class: "prompt-part" }, heading) : null, ...text.split("\n").map(one => line(column, one)),
      ])))))));
}
