/** How long did each stage take, on what machine, with which models and settings? */
import { escapeHtml, duration, plural, shortDay } from "./format-report-text";
import { FIT_REASONS, STAGE_NAMES } from "./name-quality-measures";
import type { ReportFacts } from "./read-report-facts";
import type { MachineFacts } from "./read-machine-facts";

function waterfall(view: ReportFacts): string {
  const total = view.taskMs || 1;
  const longest = Math.max(0, ...view.map.stages.map(stage => stage.duration_ms));
  let elapsed = 0;
  return view.map.stages.map(stage => {
    const left = elapsed / total * 100, width = stage.duration_ms / total * 100;
    elapsed += stage.duration_ms;
    const each = stage.items > 1 && stage.duration_ms > 0 ? stage.duration_ms / stage.items : 0;
    const rate = each === 0 ? "" : each >= 1000 ? `, ${duration(each)} each` : `, ${Math.round(1000 / each)}/s`;
    return `<li class="${stage.duration_ms === longest ? "longest" : ""}"><span>${STAGE_NAMES[stage.stage] ?? escapeHtml(stage.stage)}</span>
      <span class="track"><span style="left:${left.toFixed(2)}%;width:${Math.max(0.5, width).toFixed(2)}%"></span></span>
      <span class="figure">${duration(stage.duration_ms)}<span class="small"> - ${plural(stage.items, "item")}${rate}</span></span></li>`;
  }).join("");
}

const facts = (rows: readonly (readonly [string, string])[]) =>
  `<dl class="facts">${rows.map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;

export function renderRun(view: ReportFacts, machine: MachineFacts | null): string {
  const { map } = view;
  const card = machine === null ? `<p class="empty">No machine facts.</p>` : facts([
    ["Processor", machine.cpu], ["Cores", String(machine.cores)], ["Memory", `${machine.memory_gb.toFixed(1)} GB`], ["System", machine.system],
  ]);
  const recipe = facts([
    ["Encoder", map.recipe.encoder_model], ["Text model", map.generation?.model_id ?? "none"],
    ["Run", map.fit_reason === null ? "update: saved topics kept" : `fit: ${FIT_REASONS[map.fit_reason]}`],
    ["Topics fitted on", shortDay(map.fitted_on)], ["Window", `${shortDay(map.window.from)} to ${shortDay(map.window.to)}`],
    ["Settings", map.recipe.settings_version], ["Next fit early", map.refit_due ? "yes: new stories stopped fitting" : "no"],
  ]);
  return `<section class="card"><div class="hero">${duration(view.taskMs)}</div><p class="muted">task time across ${map.stages.length} stages</p>
    <ul class="waterfall">${waterfall(view)}</ul></section>
    <section class="card"><h2>Machine</h2>${card}</section><section class="card"><h2>Recipe</h2>${recipe}</section>`;
}
