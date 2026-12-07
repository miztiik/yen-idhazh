/** Turn verified comparison evidence into one offline, inert HTML review. */
import { collectPairs, hasSamplingOverlap } from "./compare-batch";
import type { BatchResult } from "./compare-batch";
import type { FrozenBatch, ModelId, SlotReceipt, WorkerHost } from "./declare-batch";
import { lastPhase, minutes, outcome, runStats } from "./describe-results";
import { getModel } from "./load-settings";
import type { Settings } from "./load-settings";
import { modelPins } from "./verify-assets";

const stylesheet = await Bun.file(new URL("./report.css", import.meta.url)).text();
const escape = Bun.escapeHTML;
const gib = (bytes: number) => `${(bytes / (1024 ** 3)).toFixed(2)} GiB`;
const time = (ms: number | null) => ms === null ? "Not reported" : `${new Date(ms).toISOString()} UTC`;
const fact = (label: string, value: string) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`;

function renderOutput(slot: SlotReceipt, name: string, satire: boolean): string {
  const modelLabel = escape(name);
  if (slot.state !== "generated") {
    const status = slot.state === "failed" ? "Image request failed." : "No image recorded.";
    return `<section class="no-image"><h3>${modelLabel}</h3><p>${status} ${outcome(slot)}</p>
      <p>${minutes(slot.elapsedMs)} / ${escape(lastPhase(slot))}</p></section>`;
  }
  const { png, width, height } = slot.image;
  const caption = satire ? "Imagined policy cartoon. Not a depiction of an actual event." : "AI-generated illustration. Not documentary evidence.";
  return `<figure><h3>${modelLabel}</h3>
    <img class="art" width="${width}" height="${height}" alt="${escape(`${name}: ${caption}`)}"
      src="data:image/png;base64,${png.toString("base64")}" loading="lazy">
    <figcaption>${caption} ${width} x ${height} px. ${minutes(slot.elapsedMs)}.</figcaption></figure>`;
}

type ReportRun = Pick<BatchResult, "receipts" | "notes"> & {
  host?: WorkerHost;
  workflow?: { revision: string; workers: ReadonlyMap<ModelId, WorkerHost> };
};

function renderHost(host: WorkerHost): string {
  const native = host.runtime;
  const exit = native?.exit;
  return `${fact("CPU", host.cpu)}${fact("Threads per worker", String(host.threads))}
    ${fact("Host memory", gib(host.totalBytes))}${fact("Available when checked", gib(host.initialFreeBytes))}
    ${fact("Minimum observed available", gib(host.minimumFreeBytes))}
    ${native ? `${fact("Server startup", minutes(native.readyMs))}
      ${fact("Native tensor load completions observed", String(native.tensorLoads))}
      ${fact("Native file mappings observed", String(native.mappedFiles))}
      ${fact("Peak server resident memory", native.peakResidentBytes === null ? "Not reported" : gib(native.peakResidentBytes))}
      ${fact("Server exit", exit ? `${exit.expected ? "Requested shutdown" : "Unexpected exit"}; code ${exit.code ?? "unknown"}; signal ${exit.signal ?? "not reported"}` : "Not reported")}` : ""}`;
}

export function renderComicReport(batch: FrozenBatch, run: ReportRun, settings: Settings): string {
  const ids = Object.keys(settings.models);
  const pairs = collectPairs(batch, run.receipts, ids);
  const stats = runStats(batch, run.receipts, settings);
  const included = run.receipts.filter(slot => slot.state === "generated");
  const imageBytes = included.reduce((sum, slot) => sum + (slot.state === "generated" ? slot.image.png.length : 0), 0);
  const overlap = run.workflow ? "Separate worker clocks; sampling overlap not verified by this report"
    : hasSamplingOverlap(pairs, settings.limits.poll_ms)
    ? "Active sampling overlap verified" : "Overlap not verified";
  const workflow = run.workflow;
  const edition = batch.digest?.day ?? "No edition";
  const stories = pairs.map(({ task, slots }) => {
    const paired = slots.every(slot => slot.promptHash !== null) && task.prompt !== null;
    const images = slots.filter(slot => slot.state === "generated").length;
    const modelDetails = slots.map(slot => {
      const model = getModel(settings, slot.model);
      const schedule = model.sampling.sigmas ? `; sigmas ${model.sampling.sigmas.join(", ")}` : "";
      const pins = modelPins(settings, slot.model);
      return `<section><h3>${escape(model.name)}</h3><dl>
        ${fact("Preset", `${model.quantization}; ${model.sampling.method}; ${model.sampling.steps} steps; guidance ${model.sampling.cfg}${schedule}`)}
        ${fact("Weight revisions", pins.map(pin => `${pin.file} ${pin.revision}`).join("; "))}
        ${fact("Started", time(slot.started))}${fact("Finished", time(slot.ended))}
        ${fact("Request elapsed", minutes(slot.elapsedMs))}
        ${fact("Last phase", lastPhase(slot))}
        ${fact("Time in last phase when observed", minutes(slot.progress?.stageMs ?? null))}
        ${fact("Sampling observed", slot.sampling ? `${time(slot.sampling.first)} to ${time(slot.sampling.last)}` : "Not reported")}
        ${fact("Prompt SHA-256", slot.promptHash ?? "Not reported")}
        ${fact("PNG SHA-256", slot.state === "generated" ? slot.image.sha256 : "Not reported")}
      </dl></section>`;
    }).join("");
    return `<article aria-labelledby="story-${task.ordinal}">
      <h2 id="story-${task.ordinal}">${escape(task.title)}</h2>
      <p><small>Image ${task.ordinal} / ${escape(task.itemId)}${task.outlet ? ` / ${escape(task.outlet)}` : ""}${task.publishedAt ? ` / ${escape(task.publishedAt)} UTC` : ""}</small></p>
      <details open><summary>Output: ${images} of ${ids.length} images included</summary>
        <div class="pair">${slots.map(slot => renderOutput(slot, getModel(settings, slot.model).name, task.treatment === "policy-satire")).join("")}</div>
      </details>
      <details><summary>Exact input</summary>
        ${task.excerpt === null ? "<p>Headline-only scene. No article summary was sent.</p>" :
          `<p>Summary excerpt: ${task.excerptWords} of ${task.sourceWords} words${(task.excerptWords ?? 0) < (task.sourceWords ?? 0) ? " (capped)" : ""}.</p>
        <pre>${escape(task.excerpt)}</pre>`}
        ${task.support ? `<p>Supporting detail: ${escape(task.support)}</p>` : ""}
        ${task.prompt ? `<p>${paired ? "All workers accepted this prompt." : "Prepared prompt. Match not verified for every model."}</p>
          <pre>${escape(task.prompt.text)}</pre><dl class="run-facts">
          ${fact("Profile", task.prompt.profile)}${fact("Template SHA-256", task.prompt.templateSha256)}
          ${fact("Prompt SHA-256", task.prompt.sha256)}${fact("Seed", String(task.seed))}</dl>` : "<p>No prompt sent.</p>"}
      </details>
      <details><summary>Model details</summary><div class="details-grid">${modelDetails}</div></details>
    </article>`;
  }).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Digest image review</title><style>:root {--measure:${settings.report.measure_rem}rem;--panel-min:${settings.report.panel_min_rem}rem;--space:${settings.report.space_rem}rem}${stylesheet}</style>
</head><body><main>
<header><h1>Digest image review</h1>
<p>Operator review only. ${included.length} of ${batch.requested * ids.length} requested images included. ${overlap}.</p>
<dl class="run-facts">
${fact("Run", batch.runId)}${fact("Started", `${batch.startedAt} UTC`)}${fact("UTC edition", edition)}
${fact("Job", "Report")}${fact("Task", "Article illustrator")}${fact("Embedded PNG bytes", imageBytes.toLocaleString("en"))}
</dl>
<p>${escape(batch.sourceNote)}${batch.tasks.length < batch.requested ? ` Selected ${batch.tasks.length} of ${batch.requested} requested stories.` : ""}</p>
<dl class="run-facts">${stats.map(row => fact(row.name, `${row.done}/${row.planned} images; ${row.timedOut} timeouts; completed median ${minutes(row.median)}`)).join("")}</dl>
<p>Elapsed time runs from submission to a validated image or failure. Model startup is separate. Only completed images count toward medians.</p>
${run.notes.length ? `<ul>${run.notes.map(note => `<li>${escape(note)}</li>`).join("")}</ul>` : ""}
<details><summary>Run evidence</summary><dl class="run-facts">
${fact("Digest SHA-256", batch.digest?.sha256 ?? "Not reported")}${fact("Digest version", batch.digest?.version ?? "Not reported")}
${batch.digest?.revision ? fact("Digest revision", batch.digest.revision) : ""}
${fact("Runtime revision", settings.runtime.revision)}${workflow ? fact("Source revision", workflow.revision) : ""}
${run.host ? renderHost(run.host) : ""}
</dl>${workflow ? ids.map(id => {
    const worker = workflow.workers.get(id);
    return worker ? `<section><h3>${escape(getModel(settings, id).name)}</h3><dl class="run-facts">${renderHost(worker)}</dl></section>` : "";
  }).join("") : ""}</details></header>
${stories || "<p>No selected stories to illustrate. See the input status above.</p>"}
<footer><h2>Editorial review</h2>
<p>Which detail is supported by the story? Is imagined satire unmistakable, with the joke aimed at the policy? Does the focal idea still read on a phone? Hold the image if it could pass as reportage. A returned image is not approval to publish.</p>
</footer></main></body></html>`;
}
