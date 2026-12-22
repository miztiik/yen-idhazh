/** What does one door ledger period hold once its named files are read, settled and written to staging? */
import { lstat, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DoorLedgerDeclaration } from "../ledger-declaration";
import type { LedgerRegistration, LedgerRowContract, LedgerSettings } from "../ledger-types";
import { MaintenanceRefusal } from "../maintenance-refusal";
import type { WriteLimits } from "../parquet/wasm-write-limits";
import { isMissingLedgerPath } from "../regular-ledger-path";
import { writeCompactLedgerFile } from "../write-compact-ledger-file";
import type { CompactChunk } from "../write-compact-ledger-file";
import { verifyStandingTarget } from "./compare-standing-target";
import { GITHUB_LARGE_FILE_BYTES } from "./github-large-file-bytes";
import { PERIOD_RANK, STATE_DIRECTORY } from "./name-period-sources";
import type { NamedPeriodSources, NamedRawSource } from "./name-period-sources";
import type { CompactPeriodName, MaintainedSource, PeriodNotices, PeriodOutcome } from "./period-maintenance-result";
import type { MaintenanceStage } from "./period-maintenance-failure";
import { SourcePins } from "./pin-maintenance-sources";
import { inspectNamedFile, readNamedFile } from "./read-named-file";
import type { NamedFileReader } from "./read-named-file";
import { openPeriodChunks } from "./stream-period-chunks";
import { validateStagingRoot } from "./validate-staging-root";

export type DoorPeriodInput<Row extends object> = Readonly<{
  /** The repository root: every named path, the target and the staging root hang under it. */
  root: string;
  declaration: DoorLedgerDeclaration<Row>;
  registry: LedgerRegistration;
  settings: LedgerSettings;
  period: CompactPeriodName;
  covers: string;
  named: NamedPeriodSources;
  /** How many raw files one day is built from at most, oldest first. */
  maxRawFiles: number;
  /** The compaction's own identity, which the footer of the file it writes names. */
  writer: WriterIdentity;
  stagingRoot: string;
  nowMs: number | undefined;
  /** Lowers the year file's byte limit below GitHub's; it never raises it. */
  maxYearFileBytes: number | undefined;
  /** Lowers the writer's cell and Arrow-byte limits below the engine's; it never raises them. */
  writeLimits: Partial<WriteLimits> | undefined;
  /** `verify` compares a file at the target that nobody named instead of refusing it. */
  existingTarget: "refuse" | "verify" | undefined;
}>;

const NO_NOTICES = { droppedCells: [], unreadablePreferences: [] } as const;

const byPath = (left: MaintainedSource, right: MaintainedSource) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0;

/** Python orders a day's raw files by the instant each was written, then by its own identifier, both from its footer. */
function oldestFirst(left: { writtenAtMs: number; fileId: string }, right: { writtenAtMs: number; fileId: string }): number {
  return left.writtenAtMs - right.writtenAtMs || (left.fileId < right.fileId ? -1 : left.fileId > right.fileId ? 1 : 0);
}

async function refuseUnrealStateRoot(root: string, namesSources: boolean): Promise<void> {
  try {
    const info = await lstat(resolve(root, STATE_DIRECTORY));
    if (!info.isDirectory() || info.isSymbolicLink()) throw new MaintenanceRefusal("malformed-member", STATE_DIRECTORY);
  } catch (error) {
    if (isMissingLedgerPath(error)) {
      if (namesSources) throw new MaintenanceRefusal("missing-local-member", STATE_DIRECTORY);
      return;
    }
    throw error;
  }
}

/** The raw files of each day the pass takes, oldest first and at most `maxRawFiles` a day, and whether any was left. */
async function takeRawFiles<Row extends object>(
  reader: NamedFileReader<Row>, named: readonly NamedRawSource[], maxRawFiles: number,
): Promise<{ taken: Map<string, NamedRawSource[]>; carriedOver: boolean }> {
  const byDay = new Map<string, { raw: NamedRawSource; writtenAtMs: number; fileId: string; bytes: number; sha: string }[]>();
  for (const raw of named) {
    const inspected = await inspectNamedFile(reader, raw.path);
    const held = byDay.get(raw.day) ?? [];
    byDay.set(raw.day, held);
    held.push({
      raw, writtenAtMs: inspected.envelope.written_at_ms, fileId: inspected.envelope.file_id,
      bytes: inspected.bytes.byteLength, sha: inspected.fileSha256,
    });
  }
  const taken = new Map<string, NamedRawSource[]>();
  let carriedOver = false;
  for (const [day, files] of byDay) {
    files.sort(oldestFirst);
    carriedOver ||= files.length > maxRawFiles;
    for (const file of files.slice(0, maxRawFiles)) {
      reader.pins.record({
        path: file.raw.path, tier: "raw", period: null, covers: day, bytes: file.bytes, file_sha256: file.sha,
      });
    }
    taken.set(day, files.slice(0, maxRawFiles).map(file => file.raw));
  }
  return { taken, carriedOver };
}

export async function packDoorPeriod<Row extends object>(
  input: DoorPeriodInput<Row>, onStage: (stage: MaintenanceStage) => void,
): Promise<PeriodOutcome> {
  const { root, declaration, registry, named, period, covers } = input;
  if (declaration.yearlyLayout !== "month-groups") {
    throw new TypeError("a door ledger's year file has one row group per month");
  }
  if (!Number.isSafeInteger(input.maxRawFiles) || input.maxRawFiles < 1) {
    throw new RangeError("maxRawFiles must be a positive safe integer");
  }
  const outputRoot = await validateStagingRoot(root, input.stagingRoot);
  await refuseUnrealStateRoot(root, named.raw.length + named.compact.length > 0);
  const base = named.compact.find(source => source.path === named.targetPath);
  const parts = named.compact.filter(source => PERIOD_RANK[source.period] < PERIOD_RANK[period]);
  const coarser = named.compact.filter(source => PERIOD_RANK[source.period] > PERIOD_RANK[period]);
  const pins = new SourcePins(root, named.targetPath, base !== undefined);
  const reader: NamedFileReader<Row> = { root, registry, admission: declaration.admission, pins };

  onStage("inspect-sources");
  const comparesTarget = input.existingTarget === "verify" && base === undefined && await pins.nameStandingTarget();
  await pins.refuseUnnamedTarget();
  if (coarser.length > 0) {
    // A coarser file already holds the period. Its footer is proof enough that it is a file of this ledger at that place.
    for (const source of coarser) await inspectNamedFile(reader, source.path);
    return { status: "unchanged", reason: "higher-precedence-compact" };
  }
  const { taken, carriedOver } = await takeRawFiles(reader, named.raw, input.maxRawFiles);
  const rawTaken = [...taken.values()].reduce((count, files) => count + files.length, 0);
  if (base !== undefined && parts.length === 0 && rawTaken === 0) {
    onStage("read-sources");
    await readNamedFile(reader, base.path);
    return { status: "unchanged", reason: "already-current" };
  }
  const absorbed = () => ({
    expected_target_sha256: pins.get(named.targetPath)?.file_sha256 ?? null,
    carried_over: carriedOver,
    input_files: pins.all().sort(byPath),
  });
  const sourcePaths = () => pins.all().map(pin => pin.path).filter(path => path !== named.targetPath).sort();
  // No row means no file, so the sources go, a target among them; they go only once they are proved unchanged. A target
  // that is only compared is never deleted: it must hold no row either.
  const emptyOutcome = async (notices: PeriodNotices): Promise<PeriodOutcome> => {
    if (comparesTarget) {
      onStage("verify-output");
      await verifyStandingTarget(reader, named.targetPath, null);
    }
    onStage("verify-sources-after-write");
    await pins.verifyAll();
    return comparesTarget
      ? { status: "verified", ...absorbed(), delete_paths: sourcePaths(), notices }
      : { status: "empty", ...absorbed(), delete_paths: pins.all().map(pin => pin.path).sort(), notices };
  };
  if (base === undefined && parts.length === 0 && rawTaken === 0) return emptyOutcome(NO_NOTICES);

  onStage("read-sources");
  const chunks = await openPeriodChunks({
    reader, declaration, sources: { period, base, parts, raw: taken }, onStep: onStage,
  });

  let rowContract: LedgerRowContract<object>;
  let source: AsyncIterable<CompactChunk<Row>> | Iterable<CompactChunk<Row>>;
  if (declaration.unionLayout !== undefined) {
    // The layout comes from everything the file holds, so a ledger that has one is read whole first.
    const held: CompactChunk<Row>[] = [];
    for await (const chunk of chunks.stream()) held.push(chunk);
    if (held.every(chunk => chunk.rows.length === 0)) return emptyOutcome(chunks.notices());
    rowContract = declaration.unionLayout.choose({ period, rows: held.flatMap(chunk => chunk.rows), files: chunks.facts() });
    source = held;
  } else {
    rowContract = declaration.admission.contracts[0];
    const iterator = chunks.stream();
    const pending: CompactChunk<Row>[] = [];
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) break;
      if (next.value.rows.length > 0) { pending.push(next.value); break; }
    }
    if (pending.length === 0) return emptyOutcome(chunks.notices());
    source = (async function* () {
      for (let chunk = pending.shift(); chunk !== undefined; chunk = pending.shift()) yield chunk;
      for (;;) {
        const next = await iterator.next();
        if (next.done === true) return;
        yield next.value;
      }
    })();
  }

  onStage("write-compact");
  const builtFrom = (base === undefined ? 0 : 1) + parts.length + rawTaken;
  const compactPeriod = { tier: "compact", period, covers, builtFrom } as const;
  const written = await writeCompactLedgerFile<object>({
    ledger: declaration.ledger, registryEntry: registry, ledgerSettings: input.settings, outputRoot,
    period: compactPeriod, writerContext: input.writer, rowContract, chunks: source,
    ...(input.nowMs === undefined ? {} : { nowMs: input.nowMs }),
    ...(input.writeLimits === undefined ? {} : { limits: input.writeLimits }),
    ...(period === "yearly" ? { maxFileBytes: Math.min(GITHUB_LARGE_FILE_BYTES, input.maxYearFileBytes ?? GITHUB_LARGE_FILE_BYTES) } : {}),
  });
  if (written.file.path !== named.targetPath.slice(STATE_DIRECTORY.length + 1)) {
    throw new Error("the compact writer returned an unexpected target path");
  }
  const staged = resolve(outputRoot, ...written.file.path.split("/"));
  try {
    if (comparesTarget) {
      onStage("verify-output");
      await verifyStandingTarget(reader, named.targetPath, {
        contentSha256: written.file.content_sha256, rowContract, ledger: declaration.ledger, period: compactPeriod,
      });
    }
    onStage("verify-sources-after-write");
    await pins.verifyAll();
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
  if (comparesTarget) {
    // The target already holds these rows, so the staged copy is never placed.
    await rm(staged, { force: true });
    return { status: "verified", ...absorbed(), delete_paths: sourcePaths(), notices: chunks.notices() };
  }
  return {
    status: "written",
    ...absorbed(),
    target_path: named.targetPath,
    output_path: `${input.stagingRoot}/${STATE_DIRECTORY}/${written.file.path}`,
    target_file_sha256: written.file_sha256,
    content_sha256: written.file.content_sha256,
    target_bytes: written.bytes,
    row_count: written.file.row_count,
    row_groups: written.rowGroups,
    built_from: builtFrom,
    delete_paths: sourcePaths(),
    notices: chunks.notices(),
  };
}
