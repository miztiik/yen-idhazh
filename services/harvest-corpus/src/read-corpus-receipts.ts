/** Can this exact base prove the absence of a receipt for one observed attempt? */
import { join } from "node:path";
import { z } from "zod";
import { CompactIndexSchema, FileIdNameSchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { readLedgerDay } from "@idhazh/ledger-file-writer";
import type { LedgerDay, LedgerRegistration } from "@idhazh/ledger-file-writer";
import { CORPUS_LEDGER, corpusAttemptProjection } from "./corpus-receipt-row";
import type { PublisherBaseGit } from "@idhazh/data-delivery/publication-base-git";
import type { PublisherBaseSnapshot } from "@idhazh/data-delivery/publication-base";

const registryPath = "config/ledgers.json";
const appPath = "config/idhazh.json";
const compression = z.enum(["snappy", "zstd", "none"]);
const settingsShape = z.object({
  ledger: z.object({ format: z.enum(["json", "parquet"]), compression_raw: compression, compression_compact: compression }),
});
const periods = ["yearly", "monthly", "daily"] as const;

export async function readCorpusReceiptConfig(execution: PublisherBaseGit) {
  const entries = await execution.entries([registryPath, appPath]);
  const registry = entries.get(registryPath);
  const app = entries.get(appPath);
  if (!registry || !app) throw new Error("Corpus receipt configuration is absent");
  const bytes = await execution.readMany([registry, app]);
  const json = (oid: string): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.get(oid)!));
  const catalog = parseLedgerCatalog(json(registry.oid));
  const entry = catalog.require(CORPUS_LEDGER);
  const family = catalog.families.find(family => family.ledgers.includes(entry));
  if (entry.grain !== "raw-and-compact" || family === undefined) throw new Error("Invalid corpus receipt registration");
  const registration: LedgerRegistration = {
    name: entry.name, family: family.name, grain: entry.grain,
    lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
  };
  return { registration, settings: settingsShape.parse(json(app.oid)).ledger };
}

export function corpusReceiptDayPath(registration: LedgerRegistration, day: string) {
  return `state/raw/${registration.prefix.join("/")}/${day.replaceAll("-", "/")}`;
}

export async function hasCorpusAttemptReceipt(input: {
  snapshot: PublisherBaseSnapshot; registration: LedgerRegistration; day: string; writer: WriterIdentity;
  signal: AbortSignal;
}): Promise<boolean> {
  const { snapshot, registration, day, writer, signal } = input;
  const raw = corpusReceiptDayPath(registration, day);
  const compact = `state/compact/${registration.prefix.join("/")}`;
  const [year, month, date] = day.split("-");
  const names = {
    yearly: `${compact}/yearly/${year}/${year}`,
    monthly: `${compact}/monthly/${year}/${month}`,
    daily: `${compact}/daily/${year}/${month}/${date}`,
  };
  const covers = { yearly: year, monthly: day.slice(0, 7), daily: day };
  const rawPaths = (await snapshot.listDayEntries(raw)).map(entry => {
    if (entry.mode !== "100644" || entry.type !== "blob"
      || !FileIdNameSchema.safeParse(entry.path.slice(raw.length + 1)).success) {
      throw new Error("Expected named plain raw corpus receipts");
    }
    return entry.path;
  });
  const compactInputs = periods.map(period => ({
    period, index: `${compact}/index/${period}.json`, files: [`${names[period]}.parquet`, `${names[period]}.json`],
  }));
  const files = await snapshot.materializeNamed([...rawPaths, ...compactInputs.flatMap(({ index, files }) => [index, ...files])]);
  const indexCount = compactInputs.filter(({ index }) => files.get(index) !== null).length;
  if (indexCount !== 0 && indexCount !== periods.length) throw new Error("Corpus receipt indexes are incomplete");
  const local = (path: string) => join(snapshot.inputRoot, ...path.split("/"));
  const read = { ledger: CORPUS_LEDGER, day, contract: corpusAttemptProjection } as const;
  let found = false;
  function verify(result: LedgerDay<z.infer<typeof corpusAttemptProjection.schema>>) {
    if (result.status === "lost" || result.status === "missing" && result.tier !== null
      || result.notices.some(notice => notice.startsWith("files-set-aside:"))) {
      throw new Error("Corpus attempt history is incomplete");
    }
    for (const file of result.files) {
      for (const { row, identity } of file.rows) {
        if (row.date !== identity.covers || row.run_id !== identity.run_id || row.attempt !== identity.attempt) {
          throw new Error("Corpus receipt differs from its original attempt");
        }
        if (row.date === day && row.run_id === writer.run_id && row.attempt === writer.attempt) found = true;
      }
    }
  }
  verify(await readLedgerDay({ ...read, rawFiles: rawPaths.map(local) }));
  for (const { period, index, files: periodFiles } of compactInputs) {
    signal.throwIfAborted();
    const held = periodFiles.filter(path => files.get(path) !== null);
    const result = await readLedgerDay({ ...read, indexes: { [period]: local(index) } });
    if (held.length > 1 || held.length !== 0 && result.tier === null) throw new Error("Ambiguous compact corpus receipt history");
    verify(result);
    const indexBytes = files.get(index)?.bytes;
    if (indexBytes !== undefined) {
      const bound = CompactIndexSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(indexBytes)));
      const sha256 = bound.entries.find(entry => entry.covers === covers[period])?.file_sha256;
      if (sha256 && sha256 !== result.files[0]?.file_sha256) throw new Error("Compact corpus receipt differs from its indexed digest");
    }
  }
  signal.throwIfAborted();
  return found;
}
