/** How do shard results read as a Markdown job summary? */
import type { Answer, ModelResult, ShardResult } from "./declare-test-contracts";

// Model output and operator titles are untrusted: nothing in them may become markup or a table cell break.
export const escapeText = (text: string) => Bun.escapeHTML(text).replaceAll("|", "&#124;").replace(/\r?\n/gu, " ");
export const fixed = (value: number | null | undefined, digits = 1) => value === null || value === undefined ? "-" : value.toFixed(digits);

export function median(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === "number").sort((a, b) => a - b);
  if (known.length === 0) return null;
  const middle = Math.floor(known.length / 2);
  return known.length % 2 ? known[middle]! : (known[middle - 1]! + known[middle]!) / 2;
}

export const modelName = (model: ModelResult) => model.readiness?.model_id ?? model.preset;

/** One row of speed and validity per model in one shard. */
export function speedCells(model: ModelResult) {
  const valid = model.answers.filter(answer => answer.answer !== null).length;
  return {
    load_s: fixed(model.readiness ? model.readiness.load_ms / 1000 : null),
    peak_gb: fixed(model.peak_memory_bytes === null ? null : model.peak_memory_bytes / 1e9),
    bench_prefill: fixed(model.engine_speed?.prefill_tokens_per_second),
    bench_decode: fixed(model.engine_speed?.decode_tokens_per_second),
    first_text_s: fixed(median(model.answers.map(answer => answer.timings && answer.timings.prompt_ms / 1000))),
    decode: fixed(median(model.answers.map(answer => answer.timings?.predicted_per_second))),
    valid: `${valid}/${model.answers.length}`,
  };
}

export function renderSpeedTable(results: readonly ShardResult[]): string {
  // The runtime's benchmark columns appear only when one ran.
  const benchmarked = results.some(result => result.models.some(model => model.engine_speed !== null));
  const bench = (cells: string[]) => benchmarked ? cells : [];
  const head = ["Task", "Model", "CPU", "Load s", "Peak GB", ...bench(["Benchmark prefill tok/s", "Benchmark decode tok/s"]),
    "First text s", "Decode tok/s", "Schema-valid"];
  const rows = results.flatMap(result => result.models.map(model => {
    const cell = speedCells(model);
    return [result.task, escapeText(modelName(model)), escapeText(result.host?.cpu_model ?? "-"), cell.load_s, cell.peak_gb,
      ...bench([cell.bench_prefill, cell.bench_decode]), cell.first_text_s, cell.decode, cell.valid];
  }));
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n") + "\n";
}

function renderAnswer(model: ModelResult, answer: Answer): string {
  const outcome = answer.error ?? (answer.answer === null ? "did not match the schema" : "schema-valid");
  return `<details><summary>${escapeText(modelName(model))}: ${escapeText(answer.title)} (${answer.source}, ${escapeText(outcome)})</summary>`
    + `\n\n<pre>${Bun.escapeHTML(answer.reply ?? "")}</pre>\n</details>\n`;
}

export function renderShardSummary(result: ShardResult): string {
  const failures = result.models.filter(model => model.error !== null)
    .map(model => `- ${escapeText(model.preset)}: ${escapeText(model.error!)}`);
  return [
    `### ${result.task}\n\n${renderSpeedTable([result])}`,
    failures.length ? `\nFailed models:\n${failures.join("\n")}\n` : "",
    ...result.models.flatMap(model => model.answers.map(answer => renderAnswer(model, answer))),
  ].join("\n");
}
