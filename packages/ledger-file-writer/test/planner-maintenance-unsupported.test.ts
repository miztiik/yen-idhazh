/** Does maintenance refuse old native formats without changing their saved files? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tableFromIPC } from "apache-arrow";
import initializeParquet, { readMetadata, readParquet } from "parquet-wasm/esm";
import { LEDGER_DECLARATIONS, maintainLedgerPeriod, persistLedger } from "../src";
import type { PlannerLedgerDeclaration } from "../src";
import { serializeParquet } from "../src/parquet/wasm-serializer";
import { COMPACTION, exists, registryOf, SETTINGS } from "./maintain-period-fixtures";
import { plannerRecordings } from "./planner-recordings";

test("old raw and compact formats are refused by name and left as they were", async () => {
  const root = await mkdtemp(join(tmpdir(), "planner-unsupported-"));
  const day = "2026-10-20";
  try {
    await initializeParquet();
    for (const recording of plannerRecordings(day)) {
      const registry = registryOf(recording.name, ["feed-ingest-plan", recording.name]);
      const declaration: PlannerLedgerDeclaration<object> = LEDGER_DECLARATIONS[recording.name];
      for (const tier of ["raw", "compact"] as const) {
        const context = {
          ledger: recording.name, rowContract: recording.contract,
          outputRoot: join(root, "state"), registryEntry: registry, ledgerSettings: SETTINGS,
          rows: [recording.row],
        };
        const written = tier === "raw"
          ? await persistLedger({ ...context, period: { tier, covers: day } })
          : await persistLedger({ ...context, period: { tier, period: "daily", covers: day, builtFrom: 1 } });
        expect(written.status).toBe("written");
        const path = `state/${written.files[0]!.path}`;
        const local = join(root, ...path.split("/"));
        const original = await readFile(local);
        const metadata = readMetadata(original);
        const footer = metadata.fileMetadata();
        const values = new Map(footer.keyValueMetadata());
        footer.free();
        metadata.free();
        const table = tableFromIPC(readParquet(original).intoIPCStream());
        const stagingRoot = `.maintenance-${randomUUID()}`;
        await mkdir(join(root, stagingRoot));
        for (const keys of [
          ["envelope_version"], ["schema_version"], ["envelope_version", "schema_version"],
        ]) {
          const prior = new Map(values);
          for (const key of keys) prior.set(key, "2026-10-29");
          const bytes = (await serializeParquet(table, prior, tier === "raw" ? "snappy" : "zstd")).data;
          await writeFile(local, bytes);
          const result = await maintainLedgerPeriod({
            root, declaration, registry, settings: SETTINGS, period: "daily", covers: day,
            sources: tier === "raw" ? { raw: [path], compact: [] } : { raw: [], compact: [path] },
            maxRawFiles: 100, writer: COMPACTION, stagingRoot,
          });
          expect(result).toEqual({
            ledger: recording.name, period: "daily", covers: day, status: "refused", reason: "unsupported-member", path,
          });
          expect<Uint8Array>(await readFile(local)).toEqual(bytes);
          expect(await exists(join(root, stagingRoot, "state"))).toBe(false);
        }
        await rm(join(root, stagingRoot), { recursive: true });
        await rm(local);
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 180_000);
