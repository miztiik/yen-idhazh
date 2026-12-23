/** Which recorded settings and checker versions first changed on each day? */
import type { PipelineInputs } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";

type SettingsMove = { date: string; inputs: string[] };
type CheckerMove = { date: string; score_moved: boolean };
type Movement<T> = { compared_from: string | null; changes: T[] };

const fields: (keyof PipelineInputs)[] = [
  "model_sha256", "model_observation", "quantisation", "runtime_build", "chat_template_sha256",
  "prompt_sha256", "turn_markers_sha256", "output_schema_sha256",
  "truncation_cap_tokens", "sampling", "runtime_flags", "n_ctx", "n_batch",
  "n_ubatch", "n_threads", "runner_class", "extractor_version", "sanitizer_version",
];

function compare(a: string, b: string): number {
  const left = Array.from(a, c => c.codePointAt(0)!);
  const right = Array.from(b, c => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i]! - right[i]!;
  }
  return left.length - right.length;
}

function flattened(input: PipelineInputs): Map<string, string> {
  const result = new Map<string, string>();
  for (const field of fields) {
    const value = input[field];
    if (field === "sampling" || field === "runtime_flags") {
      for (const [key, held] of Object.entries(value as Record<string, string>).sort(([a], [b]) => compare(a, b))) {
        if (held !== "") result.set(`${field}.${key}`, JSON.stringify(held));
      }
    } else if (field === "model_observation") {
      if (input.model_observation !== undefined) {
        result.set(field, JSON.stringify(input.model_observation.files.slice(1).map(
          ({ content_id }) => [content_id.kind, content_id.digest],
        )));
      }
    } else if (value !== null && value !== "") {
      result.set(field, JSON.stringify(value));
    }
  }
  return result;
}

function comparedFrom(recorded: string[], first: string): string | null {
  const earliest = recorded[0];
  if (earliest === undefined) return null;
  if (earliest < first) return first;
  const day = new Date(`${earliest}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export function consoleBandSettingsMoved(
  days: Readonly<Record<string, readonly PipelineInputs[]>>, first: string,
): Movement<SettingsMove> {
  const previous = new Map<string, Set<string>>();
  const recorded: string[] = [];
  const changes: SettingsMove[] = [];
  for (const stamp of Object.keys(days).sort(compare)) {
    const runs = days[stamp]!;
    if (!runs.length) continue;
    recorded.push(stamp);
    const held = new Map<string, Set<string>>();
    for (const run of runs) for (const [name, value] of flattened(run)) {
      if (!held.has(name)) held.set(name, new Set());
      held.get(name)!.add(value);
    }
    const moved = [...held].filter(([name, values]) =>
      previous.has(name) && [...values].some(value => !previous.get(name)!.has(value)),
    ).map(([name]) => name);
    moved.sort((a, b) => fields.indexOf(a.split(".")[0] as keyof PipelineInputs)
      - fields.indexOf(b.split(".")[0] as keyof PipelineInputs) || compare(a, b));
    if (stamp >= first && moved.length) changes.push({ date: stamp, inputs: moved });
    for (const [name, values] of held) previous.set(name, values);
  }
  return { compared_from: comparedFrom(recorded, first), changes };
}

function scorer(version: string): string {
  return version.split(";").filter(part =>
    !part.startsWith("metrics-") && !part.startsWith("bands=") && !part.startsWith("lead="),
  ).join(";");
}

export function consoleBandCheckerMoved(
  days: Readonly<Record<string, readonly string[]>>, first: string,
): Movement<CheckerMove> {
  let previous: Set<string> | null = null;
  const recorded: string[] = [];
  const changes: CheckerMove[] = [];
  for (const stamp of Object.keys(days).sort(compare)) {
    const held = new Set(days[stamp]!.filter(Boolean));
    if (!held.size) continue;
    recorded.push(stamp);
    if (stamp >= first && previous !== null && [...held].some(version => !previous!.has(version))) {
      const oldScorers = new Set([...previous].map(scorer));
      changes.push({ date: stamp, score_moved: [...held].some(version => !oldScorers.has(scorer(version))) });
    }
    previous = held;
  }
  return { compared_from: comparedFrom(recorded, first), changes };
}
