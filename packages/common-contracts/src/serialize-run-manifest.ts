/** How is a validated run manifest written with compact short records? */
import { RunManifestSchema } from "./schemas/digest-run-manifest.schema";
import type { DigestDay } from "./schemas/digest-day.schema";
import { readRunManifest } from "./read-run-manifest";
import { serializeRecordsJson } from "./serialize-records-json";
import { pythonFloat } from "./spell-python-float";

const lexeme = Symbol("number lexeme");
interface NumberLexeme {
  [lexeme]: true;
  value: number;
  source: string;
}
interface JsonWithLexemes {
  parse(text: string, reviver: (key: string, value: unknown, context?: { source: string }) => unknown): unknown;
  rawJSON(text: string): unknown;
}
const json = JSON as typeof JSON & JsonWithLexemes;

function isNumberLexeme(value: unknown): value is NumberLexeme {
  return typeof value === "object" && value !== null && lexeme in value;
}

function sourceNumbers(text: string): unknown {
  return json.parse(text, (_key: string, value: unknown, context?: { source: string }) => {
    if (typeof value !== "number") return value;
    if (context?.source === undefined) throw new Error("JSON number source is unavailable");
    return { [lexeme]: true, value, source: context.source };
  });
}

function floatField(path: readonly (string | number)[]): boolean {
  if (path.length === 3 && path[0] === "runs") {
    return path[2] === "evaluation_sample_rate" || path[2] === "same_story_floor_applied";
  }
  return path.length === 4 && path[0] === "runs" && path[2] === "chart_evidence"
    && (path[3] === "derived_value_rate" || path[3] === "trusted_data_ratio");
}

function modelSettings(path: readonly (string | number)[]): boolean {
  return path.length >= 6 && path[0] === "runs" && path[2] === "models" && path[4] === "model_ref"
    && ["inference", "server", "request", "draft"].includes(String(path[5]));
}

function restoreFloatSpellings(value: unknown, source: unknown, path: (string | number)[]): unknown {
  if (typeof value === "number") {
    if (modelSettings(path)) {
      if (!isNumberLexeme(source) || !Object.is(source.value, value)) {
        throw new Error("model settings need their original validated JSON number source");
      }
      return json.rawJSON(/[.eE]/.test(source.source)
        ? pythonFloat(value)
        : BigInt(source.source).toString());
    }
    return floatField(path) ? json.rawJSON(pythonFloat(value)) : value;
  }
  if (Array.isArray(value)) {
    const prior = Array.isArray(source) ? source : [];
    return value.map((child, index) => restoreFloatSpellings(child, prior[index], [...path, index]));
  }
  if (typeof value !== "object" || value === null) return value;
  const prior = typeof source === "object" && source !== null && !isNumberLexeme(source)
    ? source as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(value).map(([key, child]) =>
    [key, restoreFloatSpellings(child, prior[key], [...path, key])]));
}

export function serializeRunManifest(
  value: unknown,
  options: { retainedJson?: string; retainedDay?: DigestDay | null; modelConfigJson?: string } = {},
): string {
  const manifest = RunManifestSchema.parse(value);
  let retained: unknown = undefined;
  if (options.retainedJson !== undefined) {
    readRunManifest(JSON.parse(options.retainedJson), options.retainedDay);
    retained = sourceNumbers(options.retainedJson);
  }
  const config = options.modelConfigJson === undefined ? undefined : sourceNumbers(options.modelConfigJson);
  const summarizer = typeof config === "object" && config !== null && "summarizer" in config
    ? config.summarizer : undefined;
  const retainedRuns = typeof retained === "object" && retained !== null && "runs" in retained
    && Array.isArray(retained.runs) ? retained.runs : [];
  const byRunId = new Map(retainedRuns.flatMap(run =>
    typeof run === "object" && run !== null && "run_id" in run && typeof run.run_id === "string"
      ? [[run.run_id, run] as const] : []));
  const runs = manifest.runs.map((run, index) => {
    const previous = byRunId.get(run.run_id);
    const previousModels = typeof previous === "object" && previous !== null && "models" in previous
      && Array.isArray(previous.models) ? previous.models : [];
    const models = run.models.map(model => {
      const match = previousModels.find((held: unknown) =>
        typeof held === "object" && held !== null && "role" in held && held.role === model.role
        && "model_ref" in held && typeof held.model_ref === "object" && held.model_ref !== null
        && "id" in held.model_ref && held.model_ref.id === model.model_ref.id);
      if (match !== undefined) return match;
      if (model.role === "summarize" && typeof summarizer === "object" && summarizer !== null
        && "id" in summarizer && summarizer.id === model.model_ref.id) return { model_ref: summarizer };
      return undefined;
    });
    const source = { ...(previous ?? {}), models };
    return restoreFloatSpellings(run, source, ["runs", index]);
  });
  return serializeRecordsJson({ ...manifest, runs }, new Set(["config_digests", "verticals"]));
}
