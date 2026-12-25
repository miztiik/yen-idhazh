/** Seal completed Council files against independent, per-owner raw ledger declarations. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { PUBLICATION_RECEIPT_VERSION, RelPathSchema, SlugSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { CouncilCell, WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger, verifyPrivateRawFile, writeAtomically } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerRowContract } from "@idhazh/ledger-file-writer";
import {
  COUNCIL_DIRECTORY, councilDestination, councilShardSlots, measureBytes, PreparedWorkRefused, readCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { readCouncilJson } from "./council-invocation";
import { placeMachineBytes } from "./retain-council-machine-evidence";

const LedgerRegistry = z.object({
  families: z.array(z.object({
    name: SlugSchema,
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({ name: SlugSchema, grain: z.string(), prefix: z.array(SlugSchema).min(1).nullable() })),
  })),
});
const compression = z.enum(["snappy", "zstd", "none"]);
const LedgerSettings = z.object({ ledger: z.object({
  format: z.literal("parquet"), compression_raw: compression, compression_compact: compression,
}) });
const under = (allowed: readonly string[], path: string) =>
  allowed.some(prefix => path === prefix || path.startsWith(`${prefix}/`));

type Invocation = Pick<CouncilCell, "run_id" | "attempt" | "git_sha">;
const venueProducer = "council.session";
type SealedFile = { source_path: string; target_path: string; sha256: string };
export const councilRunLedger = "council-run-records";

export async function sealCouncilBatch(input: {
  root: string; configRoot: string; invocation: Invocation; permittedPaths: readonly string[]; signal: AbortSignal;
}) {
  const { root, configRoot, invocation, permittedPaths, signal } = input;
  const registry = LedgerRegistry.parse(await readCouncilJson(configRoot, "ledgers.json"));
  const settings = LedgerSettings.parse(await readCouncilJson(configRoot, "idhazh.json")).ledger;
  const identity = WriterIdentitySchema.parse({
    ...invocation, job: "save_council_results", shard: 0, producer: venueProducer,
  });
  const sourceRoot = `${COUNCIL_DIRECTORY}/runs/${identity.run_id}/${identity.attempt}/settlement/state`;
  const completed = new Map<string, SealedFile>();
  // Every owner's receipt-to-be, so that forgetting a file can also correct what the receipts say.
  const holders: { writes: Record<string, string>; receipt?: string }[] = [];
  let receiptCount = 0;

  async function writeReceipt(path: string, writes: Record<string, string>, rewrite = false) {
    await writeAtomically(await councilDestination(root, path, rewrite), Buffer.from(JSON.stringify({
      version: PUBLICATION_RECEIPT_VERSION, identity, writes,
    })));
  }

  function seal(path: string, sha256: string) {
    const target_path = `state/${RelPathSchema.parse(path)}`;
    if (!under(permittedPaths, target_path) || completed.has(target_path)) {
      throw new PreparedWorkRefused("Council target exceeds or overlaps the authorized production batch");
    }
    completed.set(target_path, { source_path: path, target_path, sha256 });
  }

  function registration(ledger: string, allowed: readonly string[], trial: boolean): LedgerRegistration {
    const matches = registry.families.flatMap(family => family.ledgers
      .filter(entry => entry.name === ledger).map(entry => ({ family, entry })));
    const found = matches[0];
    if (matches.length !== 1 || found?.entry.grain !== "raw-and-compact" || found.entry.prefix === null
      || !allowed.includes(`state/raw/${found.entry.prefix.join("/")}`) || found.family.lifecycle_status === "retired"
      || !trial && found.family.lifecycle_status !== "active") {
      throw new PreparedWorkRefused("Council settlement is outside its registered owner");
    }
    return { name: ledger, family: found.family.name, grain: "raw-and-compact",
      prefix: found.entry.prefix, lifecycle_status: found.family.lifecycle_status };
  }

  return {
    sourceRoot, identity,
    get files() { return [...completed.values()]; },
    async addMachine(file: { receipt: { path: string }; bytes: Buffer }) {
      signal.throwIfAborted();
      const path = RelPathSchema.parse(file.receipt.path);
      const sha256 = measureBytes(file.bytes).sha256;
      seal(path, sha256);
      await placeMachineBytes(root, `${sourceRoot}/${path}`, file.bytes);
    },
    /** Forget everything sealed under these paths, and correct the receipts already written for it. */
    async discard(allowed: readonly string[]) {
      for (const target of [...completed.keys()]) if (under(allowed, target)) completed.delete(target);
      for (const holder of holders) {
        const gone = Object.keys(holder.writes).filter(target => under(allowed, target));
        for (const target of gone) delete holder.writes[target];
        if (gone.length > 0 && holder.receipt !== undefined) await writeReceipt(holder.receipt, holder.writes, true);
      }
    },
    owner(cell: CouncilCell, trial: boolean, allowed: readonly string[]) {
      const slots = councilShardSlots(cell, trial);
      const state = trial ? `${COUNCIL_DIRECTORY}/${slots.invocation}/state` : sourceRoot;
      const holder: (typeof holders)[number] = { writes: {} };
      holders.push(holder);
      return {
        async save<T extends object>(ledger: string, contract: LedgerRowContract<T>, rows: readonly T[], producer: string) {
          const entry = registration(ledger, allowed, trial);
          signal.throwIfAborted();
          if (rows.length === 0) return false;
          const writer: WriterIdentity = WriterIdentitySchema.parse({ ...identity, producer });
          const outputRoot = join(root, state);
          const result = await persistLedger({
            ledger, rowContract: contract, period: { tier: "raw", covers: cell.date }, partition_date: cell.date,
            rows, writerContext: writer, registryEntry: entry, ledgerSettings: settings, outputRoot,
            ...(trial ? { councilTrial: { checkout: root, judge_id: cell.judge_id } } : {}),
          });
          if (result.status !== "written") throw new PreparedWorkRefused("Completed Council rows were not filed");
          const [finished] = result.files;
          if (result.files.length !== 1 || finished === undefined || finished.covers !== cell.date
            || finished.row_count !== rows.length) {
            throw new PreparedWorkRefused("Council settlement returned a different write set");
          }
          const expected = `raw/${entry.prefix.join("/")}/${cell.date.replaceAll("-", "/")}/${finished.file_id}.parquet`;
          if (finished.path !== expected) throw new PreparedWorkRefused("Council settlement returned a foreign output path");
          try {
            const local = `${state}/${expected}`;
            const mode = (await lstat(join(root, local))).mode;
            const bytes = await readCouncilFile(root, local);
            const fromDisk = await verifyPrivateRawFile(bytes, finished.file_id, entry, cell.date, contract);
            if ((process.platform !== "win32" && (mode & 0o111) !== 0)
              || fromDisk.envelope.writer !== "idhazh_typescript.ledger.parquet"
              || !isDeepStrictEqual(fromDisk.envelope.identity, writer) || !isDeepStrictEqual(fromDisk.receipt, finished)
              || fromDisk.rows.some(row => "date" in row.row && row.row.date !== cell.date)) {
              throw new PreparedWorkRefused("Council output envelope, writer, or mode changed");
            }
            if (!trial) {
              const { sha256 } = measureBytes(bytes);
              seal(expected, sha256);
              holder.writes[`state/${expected}`] = sha256;
            }
          } catch (cause) {
            throw new PreparedWorkRefused("Council could not verify completed ledger bytes", { cause });
          }
          return true;
        },
        async receipt() {
          if (!trial) {
            holder.receipt = `${COUNCIL_DIRECTORY}/publication/${String(receiptCount++).padStart(4, "0")}.json`;
            await writeReceipt(holder.receipt, holder.writes);
          }
        },
      };
    },
  };
}
