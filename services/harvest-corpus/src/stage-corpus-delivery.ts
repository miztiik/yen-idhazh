/** Stage the corpus changes and their receipt as one repository transaction. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { corpusReceiptContract, FileIdNameSchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { PublisherBaseSnapshot, PublisherWrite } from "@idhazh/data-delivery/publication-base";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { CORPUS_LEDGER, corpusReceiptRow } from "./corpus-receipt-row";
import type { CorpusSeal } from "./declare-corpus-contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, readBoundedFile } from "./read-corpus-snapshot";
import { corpusReceiptDayPath, readCorpusReceiptConfig } from "./read-corpus-receipts";

export async function stageCorpusDelivery(input: {
  snapshot: PublisherBaseSnapshot;
  datasetRoot: string;
  scratch: string;
  seal: CorpusSeal;
  writer: WriterIdentity;
  receipt: Awaited<ReturnType<typeof readCorpusReceiptConfig>>;
  signal: AbortSignal;
}) {
  const { snapshot, seal, writer, receipt, signal } = input;
  const day = seal.observation.observed_at_utc.slice(0, 10);
  const status = seal.observation.status === "prepared" ? "applied" : seal.observation.status;
  const recorded = await persistLedger({
    ledger: CORPUS_LEDGER, outputRoot: join(snapshot.outputRoot, "state"), writerContext: writer,
    rowContract: corpusReceiptContract, registryEntry: receipt.registration, ledgerSettings: receipt.settings,
    period: { tier: "raw", covers: day }, rows: [corpusReceiptRow(seal.observation, status)],
  });
  if (recorded.status !== "written" || recorded.files.length !== 1) throw new Error("Corpus receipt was not written");
  const file = recorded.files[0]!;
  const receiptPath = `${corpusReceiptDayPath(receipt.registration, day)}/${FileIdNameSchema.parse(`${file.file_id}.parquet`)}`;
  if (receiptPath !== `state/${file.path}`) throw new Error("Corpus receipt path differs from its registration");

  const writes: PublisherWrite[] = [{ kind: "add", path: receiptPath, sourcePath: receiptPath }];
  const deletions = seal.update?.delete_part_sha256s.map(hash => `${input.datasetRoot}/${corpusPartPath(hash)}`) ?? [];
  if (seal.update !== null) {
    const files = [
      { kind: "replace" as const, name: CORPUS_MANIFEST_NAME },
      ...seal.update.write_part_sha256s.map(hash => ({ kind: "add" as const, name: corpusPartPath(hash) })),
    ];
    for (const { kind, name } of files) {
      signal.throwIfAborted();
      const path = `${input.datasetRoot}/${name}`;
      const target = join(snapshot.outputRoot, path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const bytes = await readBoundedFile(join(input.scratch, "corpus", name), snapshot.git.limits.maxFileBytes,
        signal, "snapshot_limit");
      await writeFile(target, bytes, { flag: "wx", mode: 0o600, signal });
      writes.push({ kind, path, sourcePath: path });
    }
  }
  const permissions = {
    add: writes.filter(write => write.kind === "add").map(write => write.path),
    replace: writes.filter(write => write.kind === "replace").map(write => write.path),
    delete: deletions,
  };
  return { batch: await snapshot.prepare({ writes, deletions, permissions }),
    paths: [...permissions.add, ...permissions.replace, ...permissions.delete] };
}
