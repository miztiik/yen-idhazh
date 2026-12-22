/** Present Council observations without deriving a settlement or publication decision. */
import type { TaskPerformanceRow } from "@idhazh/common-contracts";
import { renderMachineServerEvidence } from "@idhazh/host-probes/render-server-evidence";
import { councilExit, unsuccessfulUnit } from "./read-council-report-events";
import type { Program, Unit } from "./read-council-report-events";
import type { CouncilReport, DateReport, JudgingReport } from "./read-council-report";
import type { MachineReport } from "./read-council-report-machine";

const elapsed = (ms: number) => `${ms.toFixed(0)} ms`;
const safe = (text: string) => text.slice(0, 256).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
  .replace(/[&<>"'\\`*_{}[\]()#+.!|]/g, char => `&#${char.charCodeAt(0)};`);
const commandData = (value: string) => value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const commandProperty = (value: string) => commandData(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
const describeExit = (program: Program) => `exit ${program.code} \`${councilExit[program.code].label}\``;
const words = (outcome: string) => outcome.replaceAll("_", " ");
const describeRefusedLedger = (event: Unit) => event.refused_ledger == null ? "" : `; refused ledger: ${event.refused_ledger}`;
const unitText = (event: Unit) => (unsuccessfulUnit(event) ? `**${words(event.outcome)}**` : words(event.outcome))
  + describeRefusedLedger(event);
const successful = (unit: Unit | undefined) => unit !== undefined && !unsuccessfulUnit(unit);

function tableId(index: number): string {
  let letter = "";
  for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) letter = String.fromCharCode(65 + (i - 1) % 26) + letter;
  return letter;
}

function describeCell({ report }: JudgingReport) {
  if (report.state === "not_dispatched") return { complete: false, text: "**not dispatched**" };
  if (report.state === "invalid") return { complete: false, text: "**invalid report**" };
  if (report.state !== "recorded") return { complete: false, text: "**no report**" };
  const { unit, program, verification } = report.value;
  if (verification !== undefined && verification.code !== 0) {
    return { complete: false, text: `not attempted; verification ${describeExit(verification)}` };
  }
  if (program?.code === 2) return { complete: false, text: `not attempted; ${describeExit(program)}` };
  if (unit === undefined || program === undefined) {
    return { complete: false, text: `${unit === undefined ? "" : `${words(unit.outcome)}; `}**no report**${program === undefined ? "" : `; ${describeExit(program)}`}` };
  }
  const complete = successful(unit) && program.code === 0;
  return { complete, text: `${complete ? words(unit.outcome) : `**${words(unit.outcome)}**`}; ${describeExit(program)}` };
}

function judgeBlock(judge: string, trial: boolean, days: readonly DateReport[], id: string, logs: string[]) {
  const rows = [
    `Table ${id} - \`${judge}\` by date (UTC)`, "",
    "| Id | Date (UTC) | Prepare | Judging | Settle |", "| --- | --- | --- | --- | --- |",
  ];
  const details = ["<details>", `<summary>Unit reports for ${safe(judge)}</summary>`, ""];
  const failures: string[] = [];
  const stageLog = (stage: string, event: Unit | undefined) => {
    if (event === undefined) return;
    const message = `${event.date} ${stage}: ${event.outcome}${describeRefusedLedger(event)}`;
    logs.push(commandData(message));
    if (unsuccessfulUnit(event)) failures.push(message);
  };
  let jobs = 0;
  let completedJobs = 0;
  let completedDates = 0;
  let unknown = 0;
  logs.push(`::group::${commandData(judge)}`);
  for (const [index, day] of days.entries()) {
    const prep = day.prepare.state === "recorded" ? day.prepare.value : undefined;
    const prepare = prep !== undefined ? unitText(prep) : day.prepare.state === "invalid" ? "**invalid report**" : "**unknown; no report**";
    const settle = day.settle === undefined ? "**no report**" : unitText(day.settle);
    const cells = day.judging.map(describeCell);
    const complete = cells.filter(cell => cell.complete).length;
    if (day.preparation.state !== "recorded" || prep === undefined) unknown++;
    jobs += cells.length;
    completedJobs += complete;
    if (successful(prep) && successful(day.settle) && complete === cells.length) completedDates++;
    const judging = cells.length !== 0
      ? `${complete}/${cells.length} completed${complete === cells.length ? "" : `; **${cells.length - complete} failed or incomplete**`}`
      : prep === undefined ? prepare : prep.outcome === "nothing_to_do" ? "no judging work" : "not run";
    rows.push(`| ${id}${index + 1} | ${day.day} | ${prepare} | ${judging} | ${settle} |`);
    details.push(`- ${day.day} prepare: ${prepare}`);
    for (const [cellIndex, cell] of cells.entries()) {
      const plan = day.judging[cellIndex]!.cell;
      details.push(`- ${day.day} shard ${plan.shard} of ${plan.shards} (starts at 0): ${cell.text}`);
      const message = `${day.day} shard ${plan.shard}: ${cell.text.replaceAll("**", "").replaceAll("`", "")}`;
      logs.push(commandData(message));
      if (!cell.complete) failures.push(message);
    }
    if (cells.length === 0) details.push(`- ${day.day} judging: ${judging}`);
    details.push(`- ${day.day} settle: ${settle}`);
    stageLog("prepare", prep);
    stageLog("settle", day.settle);
  }
  logs.push("::endgroup::", ...failures.map(message => `::error title=${commandProperty(judge)}::${commandData(message)}`));
  details.push("", "</details>");
  const dateWord = days.length === 1 ? "date" : "dates";
  const jobWord = jobs === 1 ? "job" : "jobs";
  const counts = unknown ? [
    ...(jobs ? [`${completedJobs} of ${jobs} known judging ${jobWord} completed`] : []),
    `judging job count unknown for ${unknown} of ${days.length} ${dateWord}`,
  ].join("; ") : jobs === 0 ? "no judging jobs" : `${completedJobs} of ${jobs} judging ${jobWord} completed`;
  return [
    `#### Judge \`${judge}\`${trial ? " (download-only trial)" : ""}`,
    `${completedDates} of ${days.length} ${dateWord} completed; ${counts}.`, rows.join("\n"), details.join("\n"),
  ].join("\n\n");
}

function taskReading(row: TaskPerformanceRow): string {
  const { elapsed_ms, machine_memory_available_min_kib: minimum, machine_memory_total_kib: total } = row;
  const readings = ["Verified"];
  if (elapsed_ms !== null) readings.push(elapsed(elapsed_ms));
  if (minimum !== null) {
    const capacity = total === null ? "total unavailable" : `${total.toLocaleString("en-US")} KiB total in that sample`;
    readings.push(`lowest sampled available RAM on the runner: ${minimum.toLocaleString("en-US")} KiB (${capacity})`);
  }
  return readings.join("; ");
}

function machineBlocks(machines: MachineReport, offset: number) {
  const id = tableId(offset);
  const receipts = [
    "<details>", "<summary>Verified machine receipts</summary>", "",
    `Table ${id} - Machine receipts`, "",
    "| Id | Runner | Date (UTC) | Observation | Saved reading |",
    "| --- | --- | --- | --- | --- |",
  ];
  let i = 0;
  const add = (runner: string, date: string, name: string, value: string) =>
    receipts.push(`| ${id}${++i} | ${safe(runner)} | ${date} | ${safe(name)} | ${value} |`);
  for (const scope of machines) {
    const host = scope.host;
    const logical = host.state === "recorded" ? host.value.row.cpu_logical_processors : null;
    add(scope.runner, scope.date, "Opening hardware", host.state !== "recorded"
      ? (host.state === "missing" ? "Unavailable" : "Rejected") : `Verified${logical === null ? "" : `; ${logical} logical processors`}`);
    for (const { task, evidence } of scope.measurements) {
      const value = evidence.state !== "recorded" ? evidence.state === "missing" ? "Unavailable" : "Rejected"
        : taskReading(evidence.value.row);
      add(scope.runner, task.date, task.name, value);
    }
  }
  receipts.push("", "A verified reading measures a runner or task; it does not establish a judging or publication outcome.", "", "</details>");
  const serverBlocks = renderMachineServerEvidence(machines.flatMap(scope => scope.server.state === "recorded"
    ? [{ runner: scope.runner, server: scope.server.value }] : []), {
    serverTable: tableId(offset + 1), profileTable: tableId(offset + 2),
    formatDuration: elapsed, escapeMarkdown: safe, retainLogs: false,
  });
  const absent = machines.filter(scope => scope.server.state === "missing").map(scope => safe(scope.runner));
  const invalid = machines.filter(scope => scope.server.state === "invalid").map(scope => safe(scope.runner));
  return [
    receipts.join("\n"), serverBlocks,
    ...(absent.length ? [`Server observations unavailable: ${absent.join("; ")}.`] : []),
    ...(invalid.length ? [`Server observations rejected: ${invalid.join("; ")}.`] : []),
  ];
}

export function renderCouncilReport(report: CouncilReport, machines?: MachineReport) {
  const logs: string[] = [];
  const observed = report.collector.state === "recorded" ? report.collector.value : undefined;
  const final = observed?.final;
  const exitText = report.collectorResult === "cancelled" ? "cancelled"
    : final ? describeExit(final) : report.collector.state === "invalid" ? "invalid collector report" : "no collector report";
  const blocks = [`### Council night: ${exitText}`];
  const units = report.dates.flatMap(day => day.judging);
  const incomplete = units.filter(unit => !describeCell(unit).complete).length;
  const unknown = report.dates.filter(day => day.prepare.state !== "recorded").length;
  if (final) {
    const { sentence } = councilExit[final.code];
    blocks.push(final.code === 0 && (report.invalidPlan || report.planning.state !== "recorded" || unknown || incomplete)
      ? "The collector reported success, but some work evidence was unavailable or rejected."
      : `${sentence[0]!.toUpperCase()}${sentence.slice(1)}.`);
  } else if (report.exit !== undefined) {
    blocks.push(`Collection command exit: ${report.exit}; no matching terminal report was confirmed.`);
  }
  if (report.planningResult === "cancelled" || report.judgingResult === "cancelled") {
    blocks.push(`Upstream cancellation: ${[
      ...(report.planningResult === "cancelled" ? ["planning"] : []),
      ...(report.judgingResult === "cancelled" ? ["judging"] : []),
    ].join(" and ")}. Cancellation does not establish any individual shard's outcome.`);
  }
  const publication = observed?.publication;
  if (publication) {
    const dates = publication.dates.length ? `Dates (UTC): ${publication.dates.join(", ")}.` : "No UTC dates selected.";
    const pushes = publication.event === "night-published"
      ? `${publication.pushes} ${publication.pushes === 1 ? "push" : "pushes"}` : "push count unavailable";
    blocks.push(`Publication: \`${publication.landing}\`; ${publication.writes} ${publication.writes === 1 ? "write" : "writes"}; ${pushes}. ${dates}`);
  }
  if (report.invalidPlan) {
    blocks.push("**Invalid planning report.** Its events or scope were rejected.");
    logs.push("::error title=council::Invalid planning report; events rejected.");
  } else if (report.planning.state !== "recorded") {
    blocks.push("Planning events: **no report**.");
  }
  if (report.selected.state !== "recorded" || (report.planning.state !== "recorded" && report.dates.length === 0)) {
    blocks.push("Judging scope is unavailable.");
  } else {
    blocks.push(`${units.length} ${unknown ? "known " : ""}planned judging jobs; ${incomplete} failed or incomplete reports.${unknown
      ? ` Judging work is unknown for ${unknown} ${unknown === 1 ? "judge/date" : "judge/dates"}.` : ""}`);
  }
  const judges = report.selected.state === "recorded" ? report.selected.value.judges : [];
  if (judges.length === 0) blocks.push("No unit report was received.");
  for (const [index, judge] of judges.entries()) {
    blocks.push(judgeBlock(judge.tenant, judge.status === "paused", report.dates.filter(day => day.tenant === judge.tenant),
      tableId(index), logs));
  }
  blocks.push("**No report** means no complete validated unit and exit report was received. It does not mean success, and does not prove why the job stopped. **Invalid report** means its evidence was rejected. Stopped on deadline means the unit reached its time limit. A shard is one part of a judge's work; its numbering starts at 0.");
  if (report.collector.state === "invalid") logs.push("::error title=council::Invalid collector report; events rejected.");
  if (machines !== undefined) blocks.push(...machineBlocks(machines, judges.length));
  return { markdown: `${blocks.join("\n\n")}\n`, logs };
}
