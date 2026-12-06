/** Turn verified comparison evidence into one offline, inert HTML review. */
import { collectPairs, hasSamplingOverlap } from "./compare-batch";
import type { BatchResult, WorkerHost } from "./compare-batch";
import { modelIds } from "./declare-batch";
import type { FrozenBatch, IssueCode, ModelId, SlotReceipt } from "./declare-batch";
import type { Settings } from "./load-settings";

const stylesheet = await Bun.file(new URL("./report.css", import.meta.url)).text();
const escape = Bun.escapeHTML;
const reasons: Record<IssueCode, string> = {
  "assets-unavailable": "Local runtime or model files were unavailable.",
  "host-capacity": "Not enough available memory or computation threads for both models.",
  "worker-unavailable": "The paired workers were not both ready.",
  "worker-failed": "The image worker did not complete the request.",
  deadline: "The image request exceeded its time limit.",
  "invalid-image": "The returned image could not be validated.",
  "editorial-hold": "Held for editorial review.",
  interrupted: "The run was interrupted.",
};
const gib = (bytes: number) => `${(bytes / (1024 ** 3)).toFixed(2)} GiB`;
const time = (ms: number | null) => ms === null ? "Not reported" : `${new Date(ms).toISOString()} UTC`;
const fact = (label: string, value: string) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`;

function renderOutput(slot: SlotReceipt, name: string, satire: boolean): string {
  const modelLabel = `${slot.model} ${name}`;
  if (slot.state !== "generated") {
    const status = slot.state === "failed" ? "Image request failed." : "No image recorded.";
    return `<section class="no-image"><h3>${escape(modelLabel)}</h3><p>${status} ${reasons[slot.reason]}</p></section>`;
  }
  const { png, width, height } = slot.image;
  const caption = satire ? "Imagined policy cartoon. Not a depiction of an actual event." : "AI-generated illustration. Not documentary evidence.";
  return `<figure><h3>${escape(modelLabel)}</h3>
    <img class="art" width="${width}" height="${height}" alt="${escape(`${modelLabel}: ${caption}`)}"
      src="data:image/png;base64,${png.toString("base64")}" loading="lazy">
    <figcaption>${caption} ${width} x ${height} px.</figcaption></figure>`;
}

type ReportRun = Pick<BatchResult, "receipts" | "notes"> & {
  host?: WorkerHost;
  workflow?: { revision: string; workers: ReadonlyMap<ModelId, WorkerHost> };
};

function renderHost(host: WorkerHost): string {
  return `${fact("CPU", host.cpu)}${fact("Threads per worker", String(host.threads))}
    ${fact("Host memory", gib(host.totalBytes))}${fact("Available when checked", gib(host.initialFreeBytes))}
    ${fact("Minimum observed available", gib(host.minimumFreeBytes))}${fact("Preflight minimum", gib(host.requiredBytes))}`;
}

export function renderComicReport(batch: FrozenBatch, run: ReportRun, settings: Settings): string {
  const pairs = collectPairs(batch, run.receipts);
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
      const model = settings.models[slot.model];
      const pins = slot.model === "A1"
        ? [settings.models.A1.weights, settings.models.A1.encoder, settings.models.A1.decoder]
        : [model.weights];
      return `<section><h3>${escape(`${slot.model} ${model.name}`)}</h3><dl>
        ${fact("Preset", `${model.quantization}; ${model.sampling.method}; ${model.sampling.steps} steps; guidance ${model.sampling.cfg}`)}
        ${fact("Weight revisions", pins.map(pin => `${pin.file} ${pin.revision}`).join("; "))}
        ${fact("Started", time(slot.started))}${fact("Finished", time(slot.ended))}
        ${fact("Sampling observed", slot.sampling ? `${time(slot.sampling.first)} to ${time(slot.sampling.last)}` : "Not reported")}
        ${fact("Prompt SHA-256", slot.promptHash ?? "Not reported")}
        ${fact("PNG SHA-256", slot.state === "generated" ? slot.image.sha256 : "Not reported")}
      </dl></section>`;
    }).join("");
    return `<article aria-labelledby="story-${task.ordinal}">
      <h2 id="story-${task.ordinal}">${escape(task.title)}</h2>
      <p><small>Task ${task.ordinal} / ${escape(task.itemId)} / ${escape(task.outlet)}${task.publishedAt ? ` / ${escape(task.publishedAt)} UTC` : ""}</small></p>
      <details open><summary>Output: ${images} of ${modelIds.length} images included</summary>
        <div class="pair">${slots.map(slot => renderOutput(slot, settings.models[slot.model].name, task.treatment === "policy-satire")).join("")}</div>
      </details>
      <details><summary>Exact input</summary>
        <p>Summary excerpt: ${task.excerptWords} of ${task.sourceWords} words${task.excerptWords < task.sourceWords ? " (capped)" : ""}.</p>
        <pre>${escape(task.excerpt)}</pre>
        ${task.support ? `<p>Supporting detail: ${escape(task.support)}</p>` : ""}
        ${task.prompt ? `<p>${paired ? "Both results match this prompt." : "Prepared prompt. Match not verified for both results."}</p>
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
<p>Operator review only. ${included.length} of ${batch.requested * modelIds.length} requested images included. ${overlap}.</p>
<dl class="run-facts">
${fact("Run", batch.runId)}${fact("Started", `${batch.startedAt} UTC`)}${fact("UTC edition", edition)}
${fact("Job", "Report")}${fact("Task", "Article illustrator")}${fact("Embedded PNG bytes", imageBytes.toLocaleString("en"))}
</dl>
<p>${escape(batch.sourceNote)}${batch.tasks.length < batch.requested ? ` Selected ${batch.tasks.length} of ${batch.requested} requested stories.` : ""}</p>
${run.notes.length ? `<ul>${run.notes.map(note => `<li>${escape(note)}</li>`).join("")}</ul>` : ""}
<details><summary>Run evidence</summary><dl class="run-facts">
${fact("Digest SHA-256", batch.digest?.sha256 ?? "Not reported")}${fact("Digest version", batch.digest?.version ?? "Not reported")}
${fact("Runtime revision", settings.runtime.revision)}${workflow ? fact("Source revision", workflow.revision) : ""}
${run.host ? renderHost(run.host) : ""}
</dl>${workflow ? modelIds.map(id => {
    const worker = workflow.workers.get(id);
    return worker ? `<section><h3>${id} worker</h3><dl class="run-facts">${renderHost(worker)}</dl></section>` : "";
  }).join("") : ""}</details></header>
${stories || "<p>No selected stories to illustrate. See the input status above.</p>"}
<footer><h2>Editorial review</h2>
<p>Which detail is supported by the summary? Is imagined satire unmistakable, with the joke aimed at the policy? Does the focal idea still read on a phone? Hold the image if it could pass as reportage. A returned image is not approval to publish.</p>
</footer></main></body></html>`;
}
