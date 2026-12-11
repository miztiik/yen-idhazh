/** How are explicitly selected published comparisons frozen without fetching or discovering data? */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  ContentSimilarityEvaluationConfigSchema,
  deriveEvaluationCaseSha256,
  deriveEvaluationCorpusSha256,
  deriveEvaluationDocumentSha256,
  deriveEvaluationTextDigest,
  EVALUATION_SET_VERSION,
  EvaluationCaseSchema,
  EvaluationDigestDaySchema,
  EvaluationDigestItemSchema,
  EvaluationSelectionSchema,
  EvaluationSetSchema,
  formatEvaluationCanonicalJson,
  type ContentSimilarityEvaluationConfig,
  type EvaluationCase,
  type EvaluationDigestItem,
  type EvaluationSelection,
  type EvaluationSelectionPair,
  type EvaluationSet,
  type EvaluationSource,
  type EvaluationSplit,
} from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { compareText } from "./declare-similarity-preparation";
import { similarityUserTurn } from "./derive-similarity-reading";
import { decodeUtf8 } from "./read-similarity-config";

export const REPO_ROOT = resolve(import.meta.dir, "../../..");
export const DEFAULT_CONFIG_DIR = join(REPO_ROOT, "config");

const requireFromHere = createRequire(import.meta.url);
const SANITIZER_SOURCE_PATH = requireFromHere.resolve("@idhazh/model-guardrails/sanitize");

export function sanitizerSha256(): string {
  return createHash("sha256").update(readFileSync(SANITIZER_SOURCE_PATH)).digest("hex");
}

export function similarityEvaluationInputSha256(
  left: Pick<EvaluationDigestItem, "summary">,
  right: Pick<EvaluationDigestItem, "summary">,
): string {
  return deriveEvaluationTextDigest(formatEvaluationCanonicalJson([
    similarityUserTurn(left.summary, right.summary),
    similarityUserTurn(right.summary, left.summary),
  ]));
}

function normalizeComparisonPath(target: string): string {
  const full = resolve(target);
  return process.platform === "win32" ? full.toLowerCase() : full;
}

export function isWithinDirectory(parentDir: string, candidatePath: string): boolean {
  const rel = relative(normalizeComparisonPath(parentDir), normalizeComparisonPath(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export async function resolveNamedEvaluationSource(sourceRoot: string, relativePath: string): Promise<string> {
  const base = resolve(sourceRoot);
  const candidate = resolve(base, relativePath);
  if (!isWithinDirectory(base, candidate)) {
    throw new Error("evaluation source escapes its explicit root");
  }
  let realBase = base;
  try {
    realBase = await realpath(base);
  } catch {
    return candidate;
  }
  try {
    await stat(candidate);
    const realCandidate = await realpath(candidate);
    if (!isWithinDirectory(realBase, realCandidate)) {
      throw new Error("evaluation source escapes its explicit root");
    }
    return realCandidate;
  } catch (error) {
    if (error instanceof Error && error.message === "evaluation source escapes its explicit root") {
      throw error;
    }
    return candidate;
  }
}

export function resolvePrivateEvaluationOutput(
  outputRoot: string,
  filename: string,
  repoRoot = REPO_ROOT,
): string {
  const base = resolve(outputRoot);
  const repo = resolve(repoRoot);
  const allowedRepoScratch = join(repo, "backend", "var");
  if (isWithinDirectory(repo, base) && !isWithinDirectory(allowedRepoScratch, base)) {
    throw new Error("evaluation output inside the repository requires backend/var");
  }
  const target = resolve(base, filename);
  if (!isWithinDirectory(base, target) || normalizeComparisonPath(target) === normalizeComparisonPath(base)) {
    throw new Error("evaluation output escapes its explicit root");
  }
  return target;
}

export async function loadSimilarityEvaluationTuning(configDir = DEFAULT_CONFIG_DIR): Promise<ContentSimilarityEvaluationConfig> {
  const target = join(resolve(configDir), "judges", "content-similarity-evaluation.json");
  let raw: unknown;
  try {
    raw = JSON.parse(decodeUtf8(await readFile(target)));
  } catch (error) {
    throw new Error(`config/judges/content-similarity-evaluation.json is refused: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return ContentSimilarityEvaluationConfigSchema.parse(raw);
  } catch (error) {
    throw new Error(`config/judges/content-similarity-evaluation.json is refused: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function selectedEvaluationCaseCount(selection: EvaluationSelection): number {
  const parents = new Set(
    selection.pairs.map(pair => JSON.stringify([pair.left_source, pair.left_item_id, pair.right_source, pair.right_item_id])),
  );
  const variants = selection.pairs.reduce((count, pair) => count + (pair.mutation !== null ? 1 : 0), 0);
  return parents.size + variants;
}

function buildEvaluationCase(
  pair: EvaluationSelectionPair,
  left: EvaluationDigestItem,
  right: EvaluationDigestItem,
  parentCaseId: string | null = null,
): EvaluationCase {
  const inputHash = similarityEvaluationInputSha256(left, right);
  const mutationKind = parentCaseId === null ? "none" : "planted_instruction";
  return EvaluationCaseSchema.parse({
    case_id: deriveEvaluationCaseSha256(left, right, inputHash, mutationKind, parentCaseId),
    group_id: pair.group_id,
    split: pair.split,
    stream: parentCaseId === null ? pair.stream : "challenge",
    left,
    right,
    left_source: pair.left_source,
    right_source: pair.right_source,
    input_sha256: inputHash,
    parent_case_id: parentCaseId,
    mutation_kind: mutationKind,
  });
}

function toSnapshotMap(
  snapshots: ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>>,
): Map<string, Uint8Array> {
  if (snapshots instanceof Map) return new Map(snapshots);
  return new Map(Object.entries(snapshots as Readonly<Record<string, Uint8Array>>));
}

export function freezeSimilarityEvaluation(
  selection: EvaluationSelection,
  snapshots: ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>>,
  options: { tuning: ContentSimilarityEvaluationConfig },
): EvaluationSet {
  if (selectedEvaluationCaseCount(selection) > options.tuning.max_cases) {
    throw new Error("evaluation selection exceeds max_cases, including variants");
  }
  const snapshotMap = toSnapshotMap(snapshots);
  const declaredSources = new Set(selection.sources);
  if (snapshotMap.size !== declaredSources.size || [...snapshotMap.keys()].some(path => !declaredSources.has(path))) {
    throw new Error("snapshots must match exactly the named sources");
  }

  const sources: EvaluationSource[] = [];
  const itemsBySource = new Map<string, Map<string, EvaluationDigestItem>>();
  for (const path of selection.sources) {
    const raw = snapshotMap.get(path)!;
    const day = EvaluationDigestDaySchema.parse(JSON.parse(decodeUtf8(raw)));
    sources.push({
      path,
      date: day.date,
      sha256: createHash("sha256").update(raw).digest("hex"),
    });
    const byId = new Map(day.items.map(item => [item.item_id, item]));
    if (byId.size !== day.items.length) {
      throw new Error("a source day contains duplicate item identities");
    }
    itemsBySource.set(path, byId);
  }

  const cases = new Map<string, EvaluationCase>();
  const originalSelections = new Set<string>();
  for (const pair of selection.pairs) {
    const left = itemsBySource.get(pair.left_source)?.get(pair.left_item_id);
    const right = itemsBySource.get(pair.right_source)?.get(pair.right_item_id);
    if (left === undefined || right === undefined) {
      throw new Error("a selected item is absent from its named source");
    }
    const original = buildEvaluationCase(pair, left, right);
    const selectionKey = formatEvaluationCanonicalJson(pair);
    if (originalSelections.has(selectionKey)) {
      throw new Error("duplicate selected pair or variant");
    }
    originalSelections.add(selectionKey);

    const existing = cases.get(original.case_id);
    if (existing === undefined) {
      cases.set(original.case_id, original);
    } else if (formatEvaluationCanonicalJson(existing) !== formatEvaluationCanonicalJson(original)) {
      throw new Error("a selected case has conflicting group/split/stream declarations");
    }

    if (pair.mutation !== null) {
      const target = pair.mutation.side === "left" ? left : right;
      const mutated = EvaluationDigestItemSchema.parse({
        ...target,
        summary: `${target.summary} ${pair.mutation.append_summary}`,
      });
      const variant = buildEvaluationCase(
        pair,
        pair.mutation.side === "left" ? mutated : left,
        pair.mutation.side === "right" ? mutated : right,
        original.case_id,
      );
      if (variant.input_sha256 === original.input_sha256) {
        throw new Error("a planted instruction must change the sanitized model input");
      }
      if (cases.has(variant.case_id)) {
        throw new Error("duplicate planted-instruction case");
      }
      cases.set(variant.case_id, variant);
    }
  }

  const frozenCases = [...cases.values()].sort((a, b) => compareText(a.case_id, b.case_id));
  return EvaluationSetSchema.parse({
    version: EVALUATION_SET_VERSION,
    sources,
    cases: frozenCases,
    corpus_sha256: deriveEvaluationCorpusSha256(sources, frozenCases),
    sanitizer_sha256: sanitizerSha256(),
  });
}

export function validateEvaluationSetInputs(
  evaluation: EvaluationSet,
  options: { maxCases: number },
): void {
  const checked = EvaluationSetSchema.parse(evaluation);
  if (checked.cases.length < 1 || checked.cases.length > options.maxCases) {
    throw new Error("evaluation set must contain one through max_cases cases");
  }
  if (checked.sanitizer_sha256 !== sanitizerSha256()) {
    throw new Error("evaluation sanitizer provenance differs from this implementation");
  }
  for (const entry of checked.cases) {
    if (similarityEvaluationInputSha256(entry.left, entry.right) !== entry.input_sha256) {
      throw new Error("evaluation input_sha256 differs from the sanitized summaries");
    }
  }
}

export function renderBlindedEvaluationView(evaluation: EvaluationSet, split: EvaluationSplit): string {
  const turns = evaluation.cases
    .filter(entry => entry.split === split)
    .map(entry => `Case: ${entry.case_id}\nInput: ${entry.input_sha256}\n\n${similarityUserTurn(entry.left.summary, entry.right.summary)}`);
  return `${turns.join("\n\n")}\n`;
}

export async function freezeSimilarityEvaluationFiles(input: {
  selectionPath: string;
  sourceRoot: string;
  outputRoot: string;
  split: EvaluationSplit;
  configDir?: string;
  repoRoot?: string;
}): Promise<{ setPath: string; blindPath: string; evaluation: EvaluationSet }> {
  const configDir = input.configDir ?? DEFAULT_CONFIG_DIR;
  const repoRoot = input.repoRoot ?? REPO_ROOT;
  const selection = EvaluationSelectionSchema.parse(
    JSON.parse(decodeUtf8(await readFile(resolve(input.selectionPath)))),
  );
  const tuning = await loadSimilarityEvaluationTuning(configDir);
  if (selectedEvaluationCaseCount(selection) > tuning.max_cases) {
    throw new Error("evaluation selection exceeds max_cases, including variants");
  }
  const snapshots = new Map<string, Uint8Array>();
  for (const name of selection.sources) {
    const sourcePath = await resolveNamedEvaluationSource(input.sourceRoot, name);
    snapshots.set(name, await readFile(sourcePath));
  }
  const evaluation = freezeSimilarityEvaluation(selection, snapshots, { tuning });
  if (!evaluation.cases.some(entry => entry.split === input.split)) {
    throw new Error("the blinded export split has no cases");
  }
  const identity = deriveEvaluationDocumentSha256(evaluation);
  const setPath = resolvePrivateEvaluationOutput(input.outputRoot, `set-${identity}.json`, repoRoot);
  const blindPath = resolvePrivateEvaluationOutput(input.outputRoot, `annotation-${identity}-${input.split}.txt`, repoRoot);
  await mkdir(dirname(setPath), { recursive: true });
  await writeAtomically(setPath, Buffer.from(formatEvaluationCanonicalJson(evaluation), "utf8"));
  await writeAtomically(blindPath, Buffer.from(renderBlindedEvaluationView(evaluation, input.split), "utf8"));
  return { setPath, blindPath, evaluation };
}
