/** Stage one optional sealed corpus group without changing mandatory candidate inputs. */
import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AccountingDaySchema, FileIdNameSchema, WriterIdentitySchema, corpusReceiptContract } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { PreparedDeliveryBatch } from "@idhazh/data-delivery";
import { admitDigestCorpus } from "@idhazh/digest-publication/corpus-admission";
import { CORPUS_SETTINGS_PATH, CorpusSettingsSchema } from "@idhazh/harvest-corpus/config";
import { CorpusFault } from "@idhazh/harvest-corpus/contracts";
import type { CorpusSnapshot } from "@idhazh/harvest-corpus/contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, hashBytes, readBoundedFile, verifyCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot";
import { persistLedger, readLedgerDay } from "@idhazh/ledger-file-writer";
import { PublisherCorpusDropDiagnosticSchema } from "./declare-publisher-diagnostics";
import type { PublisherCorpusDropCode } from "./declare-publisher-diagnostics";
import { CORPUS_LEDGER, corpusReceiptRow } from "./digest-corpus-receipt-row";
import { checkControl, namedPath, PublisherBaseGit } from "./publisher-base-git";
import type { BaseEntry, PublisherBaseControl } from "./publisher-base-git";
import type { PublisherBaseSnapshot, PublisherPermissions, PublisherWrite } from "./publisher-base-snapshot";
import { bindDigestCorpusHandoff, bindDigestCorpusSeal, CORPUS_HANDOFF_PATH, plainCorpusEvidence } from "./read-digest-corpus-handoff";
import { corpusReceiptDayPath, hasCorpusAttemptReceipt, readCorpusReceiptConfig } from "./read-digest-corpus-receipts";

export type CorpusStage = { batch: PreparedDeliveryBatch; permissions: PublisherPermissions };
type CorpusStageInput = {
  snapshot: PublisherBaseSnapshot; writer: WriterIdentity; date: string;
  control: PublisherBaseControl; source: "current" | "retained" | "handoff";
};
type Refusal = PublisherCorpusDropCode;

function dropped(code: Refusal): null {
  const diagnostic = PublisherCorpusDropDiagnosticSchema.parse({ event: "optional_corpus_group_dropped", code });
  writeEventLine(diagnostic);
  return null;
}

/** Bind the first handoff bytes to one command; every retry rereads and verifies them. */
export function createDigestCorpusStager() {
  let original: string | null | undefined;
  return async function stageDigestCorpus(input: CorpusStageInput): Promise<CorpusStage | null> {
    if (input.source !== "current") return null;
    const { snapshot, control } = input;
    let phase: Refusal = "handoff";
    let cutoff: AbortSignal | undefined;
    let optionalDeadline: number | undefined;
    let stageRoot: string | undefined;
    let staged = false;
    try {
      const writer = WriterIdentitySchema.parse(input.writer);
      const date = AccountingDaySchema.parse(input.date);
      const commandSignal = AbortSignal.any([AbortSignal.timeout(checkControl(control)), ...(control.signal ? [control.signal] : [])]);
      const root = snapshot.repositoryRoot;
      const slot = await plainCorpusEvidence(root, CORPUS_HANDOFF_PATH, commandSignal, true);
      if (slot === null) {
        original ??= null;
        return original === null ? null : dropped("handoff");
      }
      if (original === null) return dropped("handoff");

      phase = "settings";
      const checkout = await PublisherBaseGit.fromCheckedOutCommit(root, writer.git_sha, control, snapshot.git.limits);
      const settingEntry = await checkout.entry(CORPUS_SETTINGS_PATH);
      if (settingEntry === null) return dropped("settings");
      const settings = CorpusSettingsSchema.parse(JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(await checkout.read(settingEntry)),
      ));
      const deadline = control.deadline - settings.operation_timeout_ms;
      optionalDeadline = deadline;
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0) return dropped("cutoff");
      cutoff = AbortSignal.timeout(remaining);
      const signal = AbortSignal.any([commandSignal, cutoff]);
      const optionalControl = { deadline, signal };
      const candidate = snapshot.withinBudget(optionalControl);
      const maxManifestBytes = Math.min(settings.max_snapshot_bytes, candidate.git.limits.maxFileBytes);

      phase = "handoff";
      const handoffBytes = await readBoundedFile(slot, maxManifestBytes, signal, "snapshot_limit");
      const fingerprint = hashBytes(handoffBytes);
      original ??= fingerprint;
      if (original !== fingerprint) return dropped("handoff");
      const handoff = bindDigestCorpusHandoff(handoffBytes, writer, date);
      async function readEvidence(path: string, limit: number) {
        const file = await plainCorpusEvidence(root, `${handoff.scratch_root}/${path}`, signal);
        if (file === null) throw new CorpusFault("invalid_input");
        return readBoundedFile(file, limit, signal, "snapshot_limit");
      }

      phase = "seal";
      const seal = bindDigestCorpusSeal(await readEvidence("seal.json", maxManifestBytes), handoff);
      const observedDay = seal.observation.observed_at_utc.slice(0, 10);

      phase = "prior_receipt";
      const ledger = await readCorpusReceiptConfig(checkout.withinBudget(optionalControl));
      if (ledger.settings.format !== "parquet") return dropped("unsupported_ledger_format");
      if (await hasCorpusAttemptReceipt({ snapshot: candidate, registration: ledger.registration, day: observedDay, writer, signal })) {
        return dropped("attempt_already_recorded");
      }

      phase = "snapshot";
      const manifestPath = namedPath(`${settings.dataset_root}/${CORPUS_MANIFEST_NAME}`);
      const partPath = (sha256: string) => namedPath(`${settings.dataset_root}/${corpusPartPath(sha256)}`);
      const pinned = await candidate.git.atPinnedCommit(handoff.source_tip);
      const sourceEntries = new Map<string, BaseEntry>();
      async function readManifest() {
        const entry = await pinned.entry(manifestPath);
        if (entry === null) throw new CorpusFault("invalid_snapshot");
        sourceEntries.set(manifestPath, entry);
        return pinned.read(entry, maxManifestBytes);
      }
      async function readParts(parts: readonly CorpusSnapshot["parts"][number][]) {
        const paths = parts.map(part => partPath(part.sha256));
        const entries = await pinned.entries(paths);
        const sizes = new Map<string, number>();
        const verifiedEntries = paths.map((path, index) => {
          const entry = entries.get(path);
          if (!entry) throw new CorpusFault("invalid_snapshot");
          sourceEntries.set(path, entry);
          sizes.set(entry.oid, parts[index]!.bytes);
          return entry;
        });
        const blobs = await pinned.readMany(verifiedEntries, settings.max_part_bytes, sizes);
        return new Map(parts.map((part, index) => [part.sha256, blobs.get(verifiedEntries[index]!.oid)!]));
      }
      let sourceParts: Promise<Map<string, Buffer>> | undefined;
      const baseline = seal.baseline_manifest_sha256 === null ? null : await verifyCorpusSnapshot(
        await readManifest(),
        async (sha256, _, parts) => (await (sourceParts ??= readParts(parts))).get(sha256)!,
        settings, signal,
      );
      const held = await candidate.git.entries([...sourceEntries.keys()]);
      const unchanged = [...sourceEntries.entries()].every(([path, entry]) => held.get(path)?.oid === entry.oid);
      const admitted = await admitDigestCorpus({
        seal, baseline, unchanged, settings, signal,
        currentMonth: () => new Date().toISOString().slice(0, 7),
        readManifest: () => readEvidence(`corpus/${CORPUS_MANIFEST_NAME}`, maxManifestBytes),
        readPart: (sha256, bytes) => readEvidence(`corpus/${corpusPartPath(sha256)}`, bytes),
      });

      phase = "stage";
      stageRoot = await mkdtemp(join(candidate.outputRoot, "corpus-optional-"));
      const writes: PublisherWrite[] = [];
      const hashes = new Map<string, string>();
      const stagingDirectory = basename(stageRoot);
      async function stage(path: string, bytes: Uint8Array, kind: PublisherWrite["kind"]) {
        const sourcePath = `${stagingDirectory}/${path}`;
        const destination = join(candidate.outputRoot, ...sourcePath.split("/"));
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        await writeFile(destination, bytes, { flag: "wx", mode: 0o600, signal });
        writes.push({ path, kind, sourcePath });
        hashes.set(path, hashBytes(bytes));
      }
      const deletions = admitted.update?.deletions.map(partPath) ?? [];
      if (admitted.update !== null) {
        await stage(manifestPath, admitted.update.manifest, "replace");
        for (const part of admitted.update.additions) await stage(partPath(part.sha256), part.bytes, "add");
      }

      const row = corpusReceiptRow(admitted.observation, admitted.status);
      const persisted = await persistLedger({
        ledger: CORPUS_LEDGER, outputRoot: join(stageRoot, "state"), writerContext: writer,
        rowContract: corpusReceiptContract, registryEntry: ledger.registration, ledgerSettings: ledger.settings,
        period: { tier: "raw", covers: observedDay }, rows: [row],
      });
      if (persisted.status !== "written" || persisted.files.length !== 1) return dropped("stage");
      signal.throwIfAborted();
      const recorded = persisted.files[0]!;
      const filename = FileIdNameSchema.parse(`${recorded.file_id}.parquet`);
      const receipt = namedPath(`${corpusReceiptDayPath(ledger.registration, observedDay)}/${filename}`);
      if (`state/${recorded.path}` !== receipt) return dropped("stage");
      const local = join(stageRoot, ...receipt.split("/"));
      const info = await lstat(local);
      if (!info.isFile() || info.isSymbolicLink() || info.size > candidate.git.limits.maxFileBytes) return dropped("stage");
      const reread = await readLedgerDay({
        ledger: CORPUS_LEDGER, day: observedDay, rawFiles: [local], contract: corpusReceiptContract,
      });
      const written = reread.files[0];
      if (reread.status !== "rows" || written === undefined || reread.rows.length !== 1
        || written.bytes !== info.size || written.envelope.file_id !== recorded.file_id
        || written.envelope.content_sha256 !== recorded.content_sha256
        || !isDeepStrictEqual(written.envelope.identity, writer)
        || !isDeepStrictEqual(reread.rows[0]!.row, row)) return dropped("stage");
      writes.push({ kind: "add", path: receipt, sourcePath: `${stagingDirectory}/${receipt}` });
      hashes.set(receipt, written.file_sha256);

      const permissions = {
        add: writes.filter(write => write.kind === "add").map(write => write.path),
        replace: admitted.update === null ? [] : [manifestPath],
        delete: deletions,
      };
      const batch = await candidate.prepare({ writes, deletions, permissions });
      if (batch.operations.some(operation => operation.kind === "delete"
        ? operation.baseline.oid !== sourceEntries.get(operation.path)?.oid
        : operation.sha256 !== hashes.get(operation.path) || (operation.kind === "replace"
          && operation.baseline?.oid !== sourceEntries.get(operation.path)?.oid))) return dropped("stage");
      checkControl(optionalControl);
      staged = true;
      return { batch, permissions };
    } catch {
      control.signal?.throwIfAborted();
      return dropped(cutoff?.aborted || (optionalDeadline !== undefined && performance.now() >= optionalDeadline)
        ? "cutoff" : phase);
    } finally {
      if (stageRoot !== undefined && !staged) {
        try { await rm(stageRoot, { recursive: true, force: true }); }
        catch { dropped("stage"); }
      }
    }
  };
}
