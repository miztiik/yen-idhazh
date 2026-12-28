/** Render the named model comparison as one offline, inert operator report. */
import { parseArgs } from "node:util";
import { basename, dirname, join } from "node:path";
import { AppearanceConfigSchema, type AppearanceConfig } from "@idhazh/common-contracts/config-files/appearance-config";
import { CanaryMatrixInputSchema, MatrixReviewSchema, type MatrixInput, type MatrixResult,
  type MatrixReview, type MatrixSlot,
} from "./declare-canary-matrix";
import { DEFAULT_CONFIG_DIR } from "./freeze-similarity-evaluation";
import { matrixInputDigest, matrixResultDigest } from "./read-canary-matrix";
import { compareMatrixPrompts, rankMatrixModels, readMatrixEvidence, scoreMatrixArm, type MatrixScore } from "./score-canary-matrix";
import { writeMatrixFile } from "./stage-canary-matrix-cli";

const h = Bun.escapeHTML;
const css = await Bun.file(new URL("./canary-matrix-report.css", import.meta.url)).text();
const who = (input: MatrixInput, key: string) => input.settings.models.find(model => model.key === key)?.name ?? key;
const seconds = (value: number | null) => value === null ? "Not measured" : `${value.toFixed(1)} s`;
const prose = (value: string) => `<p>${h(value)}</p>`;

function theme(appearance: AppearanceConfig) {
  const { colors, typography, layout, radii } = appearance.console_style;
  const palette = (mode: "light" | "dark") => {
    const c = colors[mode];
    return `--canvas:${c.canvas};--surface:${c.surface};--inset:${c.inset};--ink:${c.text};--secondary:${c.text_secondary};--rule:${c.rule};--focus:${c.focus};--accent:${c.accent};--good:${appearance.theme[`movement_good_${mode}`]};--bad:${appearance.theme[`movement_bad_${mode}`]}`;
  };
  return `:root{${palette("light")};--body:${typography.body.size_rem}rem;--leading:${typography.body.leading_rem}rem;--small:${typography.small.size_rem}rem;--title:${typography.page_title.size_rem}rem;--group:${typography.group_title.size_rem}rem;--pad:${layout.panel_padding_rem}rem;--gap:${layout.control_gap_rem}rem;--outer:${layout.group_gap_rem}rem;--gutter:clamp(var(--pad),4vw,calc(var(--pad)*3));--measure:82rem;--radius:${radii.control_rem}rem}
@media(prefers-color-scheme:dark){:root{${palette("dark")}}}`;
}

function orderText(reading: MatrixSlot["reading"], expected: string, label: string) {
  const state = reading.state === "accepted" ? `${reading.verdict} / ${reading.verdict === expected ? "match" : "mismatch"}`
    : reading.state === "not_started" ? "Not run" : reading.state === "invalid" ? "Invalid reply"
    : reading.state === "timeout" ? "Timed out" : "Request failed";
  const status = reading.state === "accepted" ? reading.verdict === expected ? "match" : "mismatch" : "unavailable";
  const invalidDetail = reading.state === "invalid" ? {
    finish: reading.finish === "length" ? "Reply length limit reached." : "Reply did not finish normally.",
    answer_shape: "The answer did not meet the required format.",
    reason_characters: "The reason contained unsupported characters or was blank.",
  }[reading.refusal] : "";
  const note = reading.state === "accepted" ? reading.reason === null ? "No reason requested for YES."
    : `Model reason: ${reading.reason}` : invalidDetail;
  const cost = reading.state === "not_started" ? "" : ` <span class="measurement">${seconds(reading.wall_ms / 1000)}</span>`;
  return `<div class="reading"><div class="reading-label"><span class="order">${label}</span> <span class="status ${status}">${h(state)}</span>${cost}</div>${note ? prose(note) : ""}</div>`;
}

function limits(result: MatrixResult) {
  const memory = result.host.machine_memory_total_mib;
  return `${result.reasoning.budget_tokens} thinking tokens, ${result.max_tokens} total reply tokens, `
    + `${result.explanation.max_chars} visible reason characters, ${result.context_tokens.toLocaleString("en")} context tokens. `
    + `${result.host.cpu_model ?? "Processor not reported"}, ${memory === null ? "RAM not reported" : `${(memory / 1024).toFixed(1)} GiB RAM`}; `
    + `llama.cpp ${result.runtime.build}; runner image ${result.runner_image ?? "not reported"}.`;
}

function overview(input: MatrixInput, scores: readonly MatrixScore[]) {
  return `<div class="grid" role="table" aria-label="Model results">
<div role="row" class="row column-head"><span role="columnheader">Model</span><span role="columnheader">Correct answers</span><span role="columnheader">Where it missed</span><span role="columnheader">Time and host</span></div>
${scores.map(score => {
    const { canaries: c, results } = score;
    const measured = results[0];
    const completed = c.ordered - c.missing;
    return `<div role="row" class="row score"><strong role="cell">${h(who(input, score.model))}</strong>
<div role="cell"><span class="compact-name">Correct answers</span>${completed === 0 ? "Not measured"
      : `${score.complete ? "" : "Partial: "}${c.correct}/${c.total} pairs; ${c.orderedCorrect}/${c.ordered} individual answers`}
<p class="small">${completed === 0 ? "No scored answers" : ["YES", "NO", "UNCLEAR"].map(key => {
      const count = c.byClass[key]!;
      return `${key} ${count.correct}/${count.expected}`;
    }).join(", ")}</p></div>
<div role="cell"><span class="compact-name">Where it missed</span>${c.validOrders === 0 ? "Wrong YES: not measured" : `${c.falseYesKeys.size} wrong YES`}
<p class="small">${c.validPairs === 0 ? "Order agreement: not measured" : `${c.split}/${c.validPairs} pairs changed verdict when reversed`}</p>
<p class="small">${completed === 0 ? "No calls attempted" : `${c.invalidKeys.size} invalid or failed; ${completed}/${c.ordered} attempted`}</p></div>
<div role="cell"><span class="compact-name">Time and host</span>${c.p50 === null ? "Not measured"
      : `${h(seconds(c.p50))} median; ${h(seconds(c.p95))} at the slow end (p95)`}
<p class="small">${h(measured?.host.cpu_model ?? "Host not reported")}</p></div></div>`;
  }).join("\n")}</div>`;
}

function cases(input: MatrixInput, scores: readonly MatrixScore[], review: MatrixReview | null) {
  const canaries = input.cases.filter(one => one.cohort === "canary");
  return `<div class="grid" role="table" aria-label="Expected and actual verdicts for every canary">
<div role="row" class="row column-head"><span role="columnheader">Case / Expected</span>${scores.map(score =>
    `<span role="columnheader">${h(who(input, score.model))}</span>`).join("")}</div>
${canaries.map((one, index) => `<article class="case" role="rowgroup">
<div role="row" class="row"><div role="rowheader"><h3>${index + 1}. ${h(one.title)}</h3><span class="expected">Expected ${one.expected}</span></div>
${scores.map(score => {
    const pair = score.pairs.find(pair => pair.one.id === one.id)!;
    return `<div role="cell"><span class="compact-name">${h(who(input, score.model))}</span>
<div class="reading-layout">${orderText(pair.ab, one.expected, "A/B")}${orderText(pair.ba, one.expected, "B/A")}</div></div>`;
  }).join("")}</div>
<div role="row"><div role="cell" aria-colspan="4"><details><summary>Read sources and case notes</summary>
<div class="evidence"><div><h3>Summary A</h3>${prose(one.left)}</div><div><h3>Summary B</h3>${prose(one.right)}</div></div>
<div class="notes">${one.basis ? `<p><strong>Why this answer is expected:</strong> ${h(one.basis)}</p>` : ""}
<p><strong>Analyst note:</strong> ${h(review?.notes[one.id] ?? "No analyst review attached.")}</p></div>
</details></div></div></article>`).join("\n")}</div>`;
}

function promptTrials(input: MatrixInput, evidence: readonly MatrixResult[], model: string | null, review: MatrixReview | null) {
  if (!model || !evidence.some(row => row.phase !== "baseline")) {
    return "<p class=\"explain\">No matched prompt comparison is available.</p>";
  }
  const names = { p0: "Original wording", p1: "Distinguish updated figures from a new event",
    p2: "Distinguish missing evidence from different events", p3: "Both wording changes" } as const;
  return `<p class="explain">Prompt comparisons use ${h(who(input, model))}. The same case was asked under each wording on the same runner. The numeric controls are not included in the canary total.</p>
${(["prompt", "combined"] as const).map(phase => {
    if (!evidence.some(row => row.phase === phase)) return "";
    const base = scoreMatrixArm(input, evidence, model, phase, "p0");
    const arms = phase === "prompt" ? ["p1", "p2"] as const : ["p3"] as const;
    return arms.map(arm => {
      const next = scoreMatrixArm(input, evidence, model, phase, arm);
      const decision = compareMatrixPrompts(input, base, next);
      const controls = next.pairs.filter(pair => pair.one.cohort === "numeric");
      const changed = next.pairs.filter(pair => {
        const old = base.pairs.find(previous => previous.one.id === pair.one.id)!;
        const label = (r: MatrixSlot["reading"]) => r.state === "accepted" ? r.verdict : r.state;
        return controls.includes(pair) || label(pair.ab) !== label(old.ab) || label(pair.ba) !== label(old.ba);
      });
      return `<details class="prompt-item"><summary><strong>${h(names[arm])}</strong> / ${decision.comparable
        ? decision.wins ? "Improved on the test cases" : "Did not qualify" : "Incomplete or unmatched evidence"}</summary>
<p>${h(names.p0)}: ${base.canaries.correct}/${base.canaries.total} pairs, ${base.numeric.correct}/${base.numeric.total} controls.
New wording: ${next.canaries.correct}/${next.canaries.total} pairs, ${next.numeric.correct}/${next.numeric.total} controls.</p>
${decision.comparable && decision.medianDelta !== null
    ? `<p>Compared with the original wording, median per-call time changed by ${decision.medianDelta >= 0 ? "+" : ""}${decision.medianDelta.toFixed(1)} s across ${decision.timedCalls} matched calls.</p>` : ""}
${decision.regressions.length ? `<ul>${decision.regressions.map(note => `<li>${h(note)}</li>`).join("")}</ul>` : ""}
${changed.map(pair => {
        const old = base.pairs.find(previous => previous.one.id === pair.one.id)!;
        return `<div class="evidence"><div><h3>${h(pair.one.title)} / Expected ${pair.one.expected}</h3>
${orderText(old.ab, pair.one.expected, "Original A/B")}${orderText(old.ba, pair.one.expected, "Original B/A")}</div>
<div><h3>New wording</h3>${orderText(pair.ab, pair.one.expected, "New A/B")}${orderText(pair.ba, pair.one.expected, "New B/A")}
${review?.notes[pair.one.id] && pair.one.cohort === "numeric" ? prose(review.notes[pair.one.id]!) : ""}</div></div>`;
      }).join("")}</details>`;
    }).join("");
  }).join("")}`;
}

export function renderCanaryMatrixReport(input: MatrixInput, documents: readonly unknown[],
  appearance: AppearanceConfig, review: MatrixReview | null) {
  const evidence = readMatrixEvidence(input, documents);
  if (review && (review.input_sha256 !== matrixInputDigest(input)
    || [...review.result_sha256].sort().join() !== evidence.map(matrixResultDigest).sort().join()
    || !input.cases.filter(one => one.cohort === "canary").every(one => Object.hasOwn(review.notes, one.id))
    || Object.keys(review.notes).some(id => !input.cases.some(one => one.id === id)))) {
    throw new Error("Review does not cover the exact comparison evidence");
  }
  const { scores, selected, repair } = rankMatrixModels(input, evidence);
  const headline = selected === null ? "Not enough evidence to rank the models" : review?.headline
    ?? `${who(input, selected)} ${repair ? "selected for a repair trial" : "selected for prompt testing"}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="robots" content="noindex"><title>Similarity judge comparison</title><style>${theme(appearance)}${css}</style></head>
<!-- THESIS: Agreement in both orders earns credit, not a fluent explanation.
OWN-WORLD: The operator palette, flat rules, and status text; no chart or console chrome.
STORY: Read the finding, compare model rows, then open a disagreement to check the sources.
FIRST VIEWPORT: One conclusion and the comparative score table; native links reach the cases and wording trials.
FORM: Comparison sheet with inline evidence; stacked case rows at narrow widths. -->
<body><main><header><h1>${h(headline)}</h1>
${prose(review?.finding ?? "This is a fixed set of canaries, not an estimate of production accuracy. Different runners do not make a fair speed comparison.")}
<nav aria-label="Report sections"><a href="#models">Model results</a><a href="#cases">Every case</a><a href="#prompts">Prompt tests</a><a href="#settings">Run settings</a></nav></header>
<section id="models"><h2>Model results</h2><p class="explain">A pair counts only if both orders match the expected answer. Missing and invalid answers do not count as correct. Times measure two calls and exclude model startup.</p>${overview(input, scores)}</section>
<section id="cases"><h2>Every case</h2><p class="explain">A/B sends Summary A first. B/A sends Summary B first. NO means different events. UNCLEAR means the summaries do not settle it.</p>${cases(input, scores, review)}</section>
<section id="prompts"><h2>Prompt tests</h2>${promptTrials(input, evidence, selected, review)}</section>
<section id="settings"><h2>Run settings</h2><p class="explain">Thinking and visible reasons have separate limits. The total reply limit includes thinking and JSON; a reason is only requested for NO or UNCLEAR.</p>
${scores.map(score => {
    const r = score.results[0];
    return `<details class="prompt-item"><summary>${h(who(input, score.model))}</summary>
${r ? `<p>${h(limits(r))} Thinking check: ${r.proof === "proved" ? "passed"
      : r.proof === "not_run" ? "not completed" : `failed at ${h(r.proof.replaceAll("_", " "))}`}. Run ${r.run_id}, attempt ${r.attempt}.</p>
<p class="small">Weights: ${(r.model_observation.files[0].byte_count / 1e9).toFixed(2)} GB.
Revision <code>${h(r.model_observation.files[0].revision)}</code>; SHA-256 <code>${h(r.model_observation.files[0].content_id.digest)}</code>.
Source commit <code>${h(r.git_sha)}</code>.</p>` : "<p>Settings not recorded for this model.</p>"}</details>`;
  }).join("")}</section></main></body></html>`;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, result: { type: "string", multiple: true }, review: { type: "string" }, output: { type: "string" },
  } });
  if (!values.input || !values.output) throw new Error("Name the frozen input and output HTML path");
  const input = CanaryMatrixInputSchema.parse(await Bun.file(values.input).json());
  const appearance = AppearanceConfigSchema.parse(await Bun.file(join(DEFAULT_CONFIG_DIR, "appearance.json")).json());
  const review = values.review ? MatrixReviewSchema.parse(await Bun.file(values.review).json()) : null;
  const evidence = await Promise.all((values.result ?? []).map(path => Bun.file(path).json()));
  await writeMatrixFile(dirname(values.output), basename(values.output), renderCanaryMatrixReport(input, evidence, appearance, review));
}
