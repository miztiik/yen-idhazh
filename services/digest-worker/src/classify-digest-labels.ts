/** Assign one selected shard's digest labels from committed taxonomy evidence. */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { createRootContext } from "@idhazh/common-contracts/create-operation-context";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import {
  DigestLabelBatchInputSchema,
  DigestLabelBatchReplySchema,
} from "../../../packages/common-contracts/src/schemas/digest-label-batch.schema";
import { SEARCH_BINDING_VARIABLE, SearchBindingSchema } from "@idhazh/text-encoder/search-contracts";
import type { SearchBinding } from "@idhazh/text-encoder/search-contracts";
import { SearchVectorsUnavailable } from "@idhazh/text-encoder/search-vectors";
import { z } from "zod";
import { requestDigestSearch } from "./request-digest-search";
import { measureDigestOperations } from "./measure-digest-operations";
import { createDigestTrace } from "./record-digest-trace";

type ArticleText = { item_id: string; title: string | null; text: string };
type Target = { id: string; text: string; keywords: string[] };
type Group = {
  ids: string[];
  targets: Target[];
  floor: number;
  floors: Record<string, number>;
  margin: number | null;
};
type LabelInput = z.infer<typeof DigestLabelBatchInputSchema>;
type LabelDecision = z.infer<typeof DigestLabelBatchReplySchema>[number];

export type DigestLabelSettings = {
  max_tokens: number;
  dimensions: number;
  sections: Group;
  tags: Group;
};

const GroupConfigSchema = z.looseObject({
  id: z.string().min(1),
  destination: z.string().min(1),
  source: z.string().min(1),
  entries_key: z.string().min(1),
  id_field: z.string().min(1),
  text_fields: z.array(z.string().min(1)).min(1),
  match: z.record(z.string(), z.string()),
  minimum_similarity: z.number().finite().min(-1).max(1).nullable(),
  minimum_similarity_by_id: z.record(z.string(), z.number().finite().min(-1).max(1)).nullable(),
  ambiguity_margin: z.number().finite().min(0).max(2).nullable(),
});

const AppConfigSchema = z.looseObject({
  classification_encoding: z.looseObject({
    max_tokens: z.int().positive(),
    dimensions: z.int().positive(),
    comparison_groups: z.array(GroupConfigSchema).min(1),
  }),
});

const TaxonomyEntriesSchema = z.looseObject({
  tags: z.array(z.record(z.string(), z.unknown())),
});

const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

function isSafeConfigPath(path: string): boolean {
  return !isAbsolute(path)
    && !path.includes("\\")
    && path.split("/").every(part => part.length > 0 && part !== "." && part !== "..");
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

function readGroup(
  config: z.infer<typeof GroupConfigSchema>,
  source: unknown,
  requireMargin: boolean,
): Group {
  const parsedSource = z.record(z.string(), z.unknown()).safeParse(source);
  if (!parsedSource.success) throw new Error(`Digest label source ${config.source} must be an object`);
  const rawEntries = parsedSource.data[config.entries_key];
  if (!Array.isArray(rawEntries)) {
    throw new Error(`Digest label source ${config.source}.${config.entries_key} must be an array`);
  }
  const targets: Target[] = [];
  const seen = new Set<string>();
  const required = new Set([config.id_field, ...config.text_fields, ...Object.keys(config.match)]);
  for (const [index, rawEntry] of rawEntries.entries()) {
    const parsedEntry = z.record(z.string(), z.unknown()).safeParse(rawEntry);
    if (!parsedEntry.success) {
      throw new Error(`Digest label entry ${config.entries_key}[${index}] must be an object`);
    }
    const entry = parsedEntry.data;
    for (const field of required) {
      if (!Object.hasOwn(entry, field)) {
        throw new Error(`Digest label entry ${config.entries_key}[${index}] is missing ${field}`);
      }
    }
    const id = SlugSchema.parse(entry[config.id_field]);
    if (seen.has(id)) throw new Error(`Digest label group ${config.id} repeats ${id}`);
    seen.add(id);
    for (const field of Object.keys(config.match)) {
      if (typeof entry[field] !== "string") {
        throw new Error(`Digest label match field ${field} must be a string`);
      }
    }
    if (!Object.entries(config.match).every(([field, expected]) => entry[field] === expected)) continue;

    const parts: string[] = [];
    for (const field of config.text_fields) {
      const value = entry[field];
      if (typeof value === "string") parts.push(value);
      else if (Array.isArray(value) && value.every(member => typeof member === "string")) {
        parts.push(...value);
      } else {
        throw new Error(`Digest label text field ${field} must be a string or string array`);
      }
    }
    const text = parts.filter(part => part.trim().length > 0).join(". ");
    if (!text) throw new Error(`Digest label entry ${id} has no configured comparison text`);
    const keywords = entry.keywords === undefined ? [] : z.array(z.string()).parse(entry.keywords);
    targets.push({ id, text, keywords });
  }
  if (targets.length === 0) throw new Error(`Digest label group ${config.id} selects no targets`);
  if (config.minimum_similarity === null) {
    throw new Error(`Digest label group ${config.id} requires a similarity threshold`);
  }
  if (requireMargin && config.ambiguity_margin === null) {
    throw new Error(`Digest label group ${config.id} requires an ambiguity margin`);
  }
  const byId = config.minimum_similarity_by_id ?? {};
  const unknown = Object.keys(byId).filter(id => !seen.has(id));
  if (unknown.length > 0) {
    throw new Error(`Digest label group ${config.id} sets a threshold for unknown ${unknown.join(", ")}`);
  }
  const floor = config.minimum_similarity;
  return {
    ids: targets.map(target => target.id),
    targets,
    floor,
    floors: Object.fromEntries(targets.map(target => [target.id, byId[target.id] ?? floor])),
    margin: config.ambiguity_margin,
  };
}

export async function readDigestLabelSettings(root: string): Promise<DigestLabelSettings> {
  const repositoryRoot = resolve(root);
  const configRoot = join(repositoryRoot, "config");
  const app = AppConfigSchema.parse(await readJson(join(configRoot, "idhazh.json")));
  const encoding = app.classification_encoding;
  const sectionConfigs = encoding.comparison_groups.filter(group => group.destination === "desk");
  const tagConfigs = encoding.comparison_groups.filter(group => group.destination === "lenses");
  if (sectionConfigs.length !== 1 || tagConfigs.length !== 1) {
    throw new Error("Digest labels require exactly one configured desk group and one lens group");
  }
  const sources = new Map<string, unknown>();
  for (const group of [sectionConfigs[0]!, tagConfigs[0]!]) {
    if (!isSafeConfigPath(group.source)) {
      throw new Error(`Digest label source ${group.source} must be a safe repository-relative path`);
    }
    const sourcePath = resolve(repositoryRoot, group.source);
    const relativePath = relative(repositoryRoot, sourcePath);
    if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
      throw new Error(`Digest label source ${group.source} escapes the repository`);
    }
    if (!sources.has(group.source)) sources.set(group.source, await readJson(sourcePath));
  }
  const sections = readGroup(
    sectionConfigs[0]!, sources.get(sectionConfigs[0]!.source), true,
  );
  const tags = readGroup(tagConfigs[0]!, sources.get(tagConfigs[0]!.source), false);
  const taxonomy = TaxonomyEntriesSchema.parse(sources.get(tagConfigs[0]!.source));
  const lensEntries = new Map(
    taxonomy.tags.map(entry => [SlugSchema.parse(entry.id), entry] as const),
  );
  for (const target of tags.targets) {
    const entry = lensEntries.get(target.id);
    if (entry === undefined) throw new Error(`Digest lens ${target.id} is missing from its taxonomy source`);
    if (typeof entry.status !== "string" || typeof entry.weight !== "number"
      || !Number.isFinite(entry.weight)) {
      throw new Error(`Digest lens ${target.id} has invalid phrase-tag settings`);
    }
    if (entry.status === "retired" || entry.weight <= 0) target.keywords = [];
  }
  return {
    max_tokens: encoding.max_tokens,
    dimensions: encoding.dimensions,
    sections,
    tags,
  };
}

function normalizeTerms(text: string): string {
  return ` ${text.toLowerCase().match(/[a-z0-9]+/g)?.join(" ") ?? ""} `;
}

function phraseTags(article: ArticleText, group: Group): string[] {
  const haystack = normalizeTerms(`${article.title ?? ""} ${article.text}`);
  return group.targets
    .filter(target => target.keywords.some(keyword => {
      const phrase = normalizeTerms(keyword);
      return phrase !== " " && haystack.includes(phrase);
    }))
    .map(target => target.id)
    .sort();
}

function scoreTargets(
  targets: Target[],
  vectors: number[][],
  articleVector: number[],
  dimensions: number,
): Record<string, number> {
  if (vectors.length !== targets.length) throw new Error("Digest label target vectors are incomplete");
  if (articleVector.length !== dimensions || articleVector.some(value => !Number.isFinite(value))) {
    throw new Error("Digest label article vector has an invalid width or value");
  }
  const articleNorm = Math.sqrt(articleVector.reduce((sum, value) => sum + value * value, 0));
  if (articleNorm === 0) throw new Error("Digest label article vector cannot be zero");
  return Object.fromEntries(targets.map((target, index) => {
    const vector = vectors[index]!;
    if (vector.length !== dimensions || vector.some(value => !Number.isFinite(value))) {
      throw new Error("Digest label target vector has an invalid width or value");
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (norm === 0) throw new Error("Digest label target vector cannot be zero");
    const dot = vector.reduce((sum, value, position) => sum + value * articleVector[position]!, 0);
    return [target.id, dot / (norm * articleNorm)];
  }));
}

export function buildDigestLabelInput(
  settings: DigestLabelSettings,
  articles: ArticleText[],
  vectors?: number[][],
): LabelInput {
  const targetCount = settings.sections.targets.length + settings.tags.targets.length;
  const expectedVectorCount = targetCount + articles.length;
  if (vectors !== undefined && vectors.length !== expectedVectorCount) {
    throw new Error("Digest label search response does not cover targets and selected articles");
  }
  const sectionVectors = vectors?.slice(0, settings.sections.targets.length);
  const tagVectors = vectors?.slice(
    settings.sections.targets.length,
    targetCount,
  );
  const items = articles.map((article, index) => {
    if (vectors === undefined) {
      return {
        item_id: article.item_id,
        kind: "phrases" as const,
        matched_tags: phraseTags(article, settings.tags),
      };
    }
    const articleVector = vectors[targetCount + index]!;
    return {
      item_id: article.item_id,
      kind: "semantic" as const,
      sections: scoreTargets(settings.sections.targets, sectionVectors!, articleVector, settings.dimensions),
      tags: scoreTargets(settings.tags.targets, tagVectors!, articleVector, settings.dimensions),
    };
  });
  return DigestLabelBatchInputSchema.parse({
    max_items: Math.max(1, articles.length),
    sections: {
      ids: settings.sections.ids,
      floor: settings.sections.floor,
      margin: settings.sections.margin,
    },
    tags: { ids: settings.tags.ids, floors: settings.tags.floors },
    items,
  });
}

async function readBounded(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > limit) throw new Error("Digest label command exceeded its reply size bound");
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function decideDigestLabels(
  root: string,
  batch: LabelInput,
  signal: AbortSignal,
): Promise<LabelDecision[]> {
  if (batch.items.length === 0) return [];
  const sections: (string | null)[] = [null, ...batch.sections.ids];
  const largestSection = sections.reduce((largest, current) =>
    Buffer.byteLength(JSON.stringify(current)) > Buffer.byteLength(JSON.stringify(largest))
      ? current
      : largest,
  );
  const largestReply = batch.items.map(item => ({
    item_id: item.item_id,
    section_id: largestSection,
    tags: batch.tags.ids,
  }));
  const replyLimit = Buffer.byteLength(JSON.stringify(largestReply)) + 1;
  const child = Bun.spawn([
    process.execPath,
    "run",
    "--no-install",
    "--no-env-file",
    join(root, "services", "feed-ingest-plan", "scripts", "decide-digest-labels.ts"),
  ], {
    cwd: root,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const abort = () => {
    if (child.exitCode === null) child.kill();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const replyPromise = readBounded(child.stdout, replyLimit);
    child.stdin.write(JSON.stringify(batch));
    child.stdin.end();
    const [replyBytes, exitCode] = await Promise.all([replyPromise, child.exited]);
    signal.throwIfAborted();
    if (exitCode !== 0) throw new Error(`Digest label command exited with status ${exitCode}`);
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(replyBytes));
    } catch {
      throw new Error("Digest label command returned invalid JSON");
    }
    const parsed = DigestLabelBatchReplySchema.parse(raw);
    if (parsed.length !== batch.items.length
      || parsed.some((row, index) => row.item_id !== batch.items[index]?.item_id)) {
      throw new Error("Digest label reply does not preserve the selected article order");
    }
    return parsed;
  } finally {
    signal.removeEventListener("abort", abort);
    if (child.exitCode === null) child.kill();
  }
}

export async function labelDigestArticles(input: {
  root: string;
  articles: ArticleText[];
  signal: AbortSignal;
  bindingValue?: string | null;
  operation?: OperationMetadata;
  observations?: ReturnType<typeof measureDigestOperations>;
  trace?: ReturnType<typeof createDigestTrace>;
}): Promise<{ decisions: LabelDecision[]; evidence: "semantic" | "phrases" }> {
  if (input.articles.length === 0) return { decisions: [], evidence: "phrases" };
  const settings = await readDigestLabelSettings(input.root);
  let vectors: number[][] | undefined;
  const bindingValue = input.bindingValue === undefined
    ? process.env[SEARCH_BINDING_VARIABLE]
    : input.bindingValue;
  if (bindingValue !== undefined && bindingValue !== null) {
    let rawBinding: unknown;
    try {
      rawBinding = JSON.parse(bindingValue);
    } catch {
      throw new Error(`${SEARCH_BINDING_VARIABLE} is not valid JSON`);
    }
    const binding: SearchBinding = SearchBindingSchema.parse(rawBinding);
    const texts = [
      ...settings.sections.targets.map(target => target.text),
      ...settings.tags.targets.map(target => target.text),
      ...input.articles.map(article => `${article.title ?? ""}. ${article.text}`),
    ];
    try {
      vectors = await requestDigestSearch({
        root: input.root,
        binding,
        texts,
        maxTokens: settings.max_tokens,
        operation: input.operation ?? createRootContext(),
        signal: input.signal,
        observations: input.observations,
        trace: input.trace,
        traceName: "analyze",
      });
    } catch (error) {
      input.signal.throwIfAborted();
      if (!(error instanceof SearchVectorsUnavailable)) throw error;
      writeEventLine({ event: "digest_label_evidence_degraded", evidence: "phrases", reason: error.message });
    }
  }
  const batch = buildDigestLabelInput(settings, input.articles, vectors);
  const decisions = await decideDigestLabels(input.root, batch, input.signal);
  return { decisions, evidence: vectors === undefined ? "phrases" : "semantic" };
}
