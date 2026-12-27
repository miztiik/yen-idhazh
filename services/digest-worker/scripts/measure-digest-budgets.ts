/** Retake the definition and truncation budgets, or check them against the serving model. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { CORPUS_SETTINGS_PATH, loadCorpusSettings } from "@idhazh/harvest-corpus/config";
import {
  CORPUS_MANIFEST_NAME, corpusPartPath, readBoundedFile, readCorpusSnapshot, verifyCorpusSnapshot,
} from "@idhazh/harvest-corpus/snapshot";
import { createBoundServingClient, SERVING_BINDING_ENV } from "@idhazh/llama-serving/binding";
import { z } from "zod";

const READINGS_PATH = "backend/idhazh/tokenizer-budget-readings.json";
const BUDGET_COMMAND = "services/digest-worker/scripts/measure-digest-budgets.ts";
// Use the original bounded sample size so corpus growth does not silently change the probe.
const DEFAULT_SAMPLES = 200;
const SavedReading = z.strictObject({
  value: z.number().positive(),
  subject: Sha256Schema,
  taken_on: z.iso.date(),
  measures: z.string().min(1),
  method: z.string().min(1),
  when_it_fires: z.string().min(1),
  why_a_number: z.string().min(1),
});
const SavedBudgets = z.strictObject({
  version: z.literal("2026-12-23"),
  definitions: SavedReading,
  tokens_per_word: SavedReading,
}).meta({
  version: "2026-12-23",
  readCompatibility: "Compare recorded tokenizer measurements, never fresh preset metadata.",
  changelog: [{ version: "2026-12-23", change: "Read original tokenizer budget evidence shared with Python." }],
});

const SITES = [
  { key: "definitions", record: "DEFINITION_SENTENCE_TOKENS", constant: "DefinitionSchema",
    location: "tools/text-analysis-caller/src/contracts/taxonomy-tasks.schema.ts", unit: "tokens" },
  { key: "tokens_per_word", record: "TOKENS_A_WORD_AT_THE_CUT", constant: "TOKENS_PER_WORD_AT_THE_CUT",
    location: "packages/common-contracts/src/words-at-token-cap.ts", unit: "tokens a word" },
] as const;
const Definition = z.object({
  id: SlugSchema,
  display_name: z.string(),
  definition: z.string(),
  status: z.enum(["active", "draft", "retired"]),
}).refine(entry => entry.status !== "active" || entry.definition.trim().length > 0);
const TaxonomyDefinitions = z.object({
  sections: z.array(Definition).optional(),
  verticals: z.array(Definition).optional(),
  tags: z.array(Definition).optional(),
  lenses: z.array(Definition).optional(),
  events: z.array(Definition),
}).refine(taxonomy => (taxonomy.sections === undefined) !== (taxonomy.verticals === undefined)
  && (taxonomy.tags === undefined) !== (taxonomy.lenses === undefined), {
  message: "Taxonomy must name one section list and one tag list",
}).transform(({ sections, verticals, tags, lenses, events }) => ({
  sections: (sections ?? verticals)!,
  tags: (tags ?? lenses)!,
  events,
}));

const ReadingStamp = z.strictObject({
  subject: Sha256Schema,
  runner: z.string().regex(/^[ -~]+$/u),
  taken_on: z.iso.date(),
});
const BudgetReading = ReadingStamp.extend({
  record: z.enum([SITES[0].record, SITES[1].record]),
  measures: z.string().min(1),
  value: z.number().positive(),
  unit: z.enum([SITES[0].unit, SITES[1].unit]),
  spread: z.literal(0),
  probe: z.string().min(1),
  why_that_probe: z.string().min(1),
  probe_size: z.string().min(1),
  working: z.record(z.string(), z.number().nonnegative()),
});
type BudgetReading = z.infer<typeof BudgetReading>;
type Serving = ReturnType<typeof createBoundServingClient>;

async function verifiedDigest(serving: Serving) {
  const { model_observation: observed, llama_cpp_release: release } = serving.binding;
  const ready = await serving.client.readiness();
  if (ready.model_id !== observed.model_id || ready.preset_sha256 !== observed.preset_sha256
    || ready.weights_sha256 !== observed.files[0].content_id.digest || ready.runtime_build !== release.build) {
    throw new Error("Budget tool is not bound to the verified model");
  }
  return ready.weights_sha256;
}

export function checkBudgetReadings(saved: z.infer<typeof SavedBudgets>, subject: string) {
  const stale = SITES.filter(site => saved[site.key].subject !== subject);
  if (!stale.length) {
    return { exitCode: 0, text: `Both tokenizer readings identify the verified weights (${subject}).` };
  }
  const sites = stale.map(site => {
    const reading = saved[site.key];
    return `  ${site.location} ${site.constant}: ${site.record} = ${reading.value} ${site.unit}\n`
      + `    measured on ${reading.taken_on} UTC against ${reading.subject}\n`
      + `    Retake: ${reading.when_it_fires}`;
  });
  return {
    exitCode: 1,
    text: `${stale.length} of ${SITES.length} readings are stale against verified weights ${subject}.\n`
      + sites.join("\n") + `\nRetake with bun ${BUDGET_COMMAND} read --runner <where you ran it>.`,
  };
}

export function renderDefinitionProbe(raw: unknown) {
  const taxonomy = TaxonomyDefinitions.parse(raw);
  const sections = [
    ["Desks", taxonomy.sections], ["Lenses", taxonomy.tags], ["Events", taxonomy.events],
  ] as const;
  let offered = 0;
  const blocks = sections.flatMap(([heading, entries]) => {
    const active = entries.filter(entry => entry.status === "active");
    offered += active.length;
    return active.length ? [[`${heading}:`, ...active.map(({ id, display_name, definition }) =>
      `- ${id} (${display_name}): ${definition}`)].join("\n")] : [];
  });
  if (!offered) throw new Error("Taxonomy offers no active definitions");
  return { text: blocks.join("\n\n"), offered };
}

async function takeReadings(input: {
  root: string;
  configRoot: string;
  serving: Serving;
  stamp: z.infer<typeof ReadingStamp>;
  corpus?: string | undefined;
  samples: number;
  signal: AbortSignal;
}) {
  const { root, configRoot, serving, stamp, signal } = input;
  const settings = await loadCorpusSettings(join(root, CORPUS_SETTINGS_PATH));
  const manifest = input.corpus ?? join(root, settings.dataset_root, CORPUS_MANIFEST_NAME);
  const corpusRoot = dirname(manifest);
  const { parts } = basename(manifest) === CORPUS_MANIFEST_NAME
    ? await readCorpusSnapshot(corpusRoot, settings, signal)
    : await verifyCorpusSnapshot(
      await readBoundedFile(manifest, settings.max_snapshot_bytes, signal, "snapshot_limit"),
      (sha, bytes) => readBoundedFile(join(corpusRoot, corpusPartPath(sha)), bytes, signal, "invalid_snapshot"),
      settings,
      signal,
    );
  const probe = renderDefinitionProbe(JSON.parse(await readFile(join(configRoot, "taxonomy.json"), "utf8")));
  const count = async (content: string) => {
    const { tokens } = await serving.client.tokenize({ content, add_special: false }, signal);
    if (!tokens.length) throw new Error("The tokenizer returned no tokens for the probe");
    return tokens.length;
  };
  const definitionTokens = await count(probe.text);
  const definitionCharacters = Array.from(probe.text).length;
  let words = 0;
  let tokens = 0;
  let articles = 0;
  for (const { rows } of parts) {
    for (const row of rows.slice(0, input.samples - articles)) {
      words += row.text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean).length;
      tokens += await count(row.text);
      articles++;
    }
    if (articles === input.samples) break;
  }
  if (words === 0) throw new Error("The verified corpus sample contains no words");
  return [
    BudgetReading.parse({
      ...stamp,
      record: SITES[0].record,
      measures: `${probe.offered} active taxonomy definition sentences together, in tokens`,
      value: definitionTokens,
      unit: SITES[0].unit,
      spread: 0,
      probe: "The active entries of taxonomy.json in vocabulary order, formatted as the definition block.",
      why_that_probe: "The text needs to match what the definition-length bound sizes.",
      probe_size: `${probe.offered} definition sentences`,
      working: {
        entries_offered: probe.offered, tokens: definitionTokens, characters: definitionCharacters,
        tokens_an_entry: definitionTokens / probe.offered, characters_an_entry: definitionCharacters / probe.offered,
      },
    }),
    BudgetReading.parse({
      ...stamp,
      record: SITES[1].record,
      measures: "tokens a word, used to spend a token cap as a word count at the cut",
      value: Number((tokens / words).toFixed(4)),
      unit: SITES[1].unit,
      spread: 0,
      probe: `The article body of the first ${articles} verified corpus rows.`,
      why_that_probe: "The truncator cuts article prose. The ratio divides the two totals, not the per-article ratios.",
      probe_size: `${articles} articles, ${words} words`,
      working: { articles, words, tokens },
    }),
  ];
}

function renderReadings(readings: readonly BudgetReading[]) {
  return readings.map((reading, index) => {
    const changes = { value: reading.value, taken_on: reading.taken_on, subject: reading.subject };
    return `${reading.record} = ${reading.value} ${reading.unit} (spread ${reading.spread})\n`
      + `  Probe: ${reading.probe} ${reading.probe_size}\n  ${reading.why_that_probe}\n`
      + `  Working: ${Object.entries(reading.working).map(([key, value]) => `${key} ${value}`).join(", ")}\n`
      + `  Measured on ${reading.taken_on} UTC by ${reading.runner} against ${reading.subject}.\n`
      + `  After review, replace these fields of ${SITES[index]!.key} in ${READINGS_PATH}:\n`
      + `${JSON.stringify(changes, null, 2)}\n`;
  }).join("\n");
}

async function saveArtifact(path: string | undefined, text: string) {
  if (path === undefined) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf8");
}

async function main(root: string, args: string[], signal: AbortSignal) {
  const [verb, ...options] = args;
  if (verb !== "check" && verb !== "read") {
    writeLogLine(`Usage: bun ${BUDGET_COMMAND} check|read [options]`);
    return 2;
  }
  if (verb === "check") parseArgs({ args: options });
  const parsed = verb === "read" ? parseArgs({ args: options, options: {
    "config-root": { type: "string", default: "config" },
    "taken-on": { type: "string" },
    runner: { type: "string" },
    corpus: { type: "string" },
    samples: { type: "string", default: String(DEFAULT_SAMPLES) },
    readings: { type: "string" },
    page: { type: "string" },
  } }).values : undefined;
  const serving = createBoundServingClient({ root, signal });
  const subject = await verifiedDigest(serving);
  if (parsed === undefined) {
    const saved = SavedBudgets.parse(JSON.parse(await readFile(join(root, READINGS_PATH), "utf8")));
    const checked = checkBudgetReadings(saved, subject);
    process.stdout.write(`${checked.text}\n`);
    return checked.exitCode;
  }
  const stamp = ReadingStamp.parse({
    subject, runner: parsed.runner, taken_on: parsed["taken-on"] ?? new Date().toISOString().slice(0, 10),
  });
  const samples = z.coerce.number().int().positive().parse(parsed.samples);
  const readings = await takeReadings({
    root, configRoot: resolve(root, parsed["config-root"]),
    serving, stamp, corpus: parsed.corpus, samples, signal,
  });
  const body = renderReadings(readings);
  await saveArtifact(parsed.readings, `${JSON.stringify(readings, null, 2)}\n`);
  await saveArtifact(parsed.page, body);
  process.stdout.write(body);
  return 0;
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    process.exitCode = await main(process.cwd(), process.argv.slice(2), cancellation.signal);
  } catch {
    writeLogLine(process.env[SERVING_BINDING_ENV] === undefined
      ? "No verified model identity is available. Run inside the job-local llama serving task."
      : "Budget check or reading unavailable. Verify the serving model and named inputs.");
    process.exitCode = 2;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
