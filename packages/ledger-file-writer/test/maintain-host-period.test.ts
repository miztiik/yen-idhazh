/** Does a host day refuse, by the settlement's own word, when a later capture would leave a measured reading behind? */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { HostFingerprintRowSchema, HostHardwareRowSchema } from "@idhazh/common-contracts";
import { appendIdentityColumns, LEDGER_DECLARATIONS, maintainLedgerPeriod } from "../src";
import { columnsOfLayout, stampOfLayout } from "../src/host-layout";
import type { HostLayout } from "../src/host-layout";
import { COMPACTION, exists, registryOf, scratchRepository, SETTINGS } from "./maintain-period-fixtures";
import type { Scratch } from "./maintain-period-fixtures";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

setDefaultTimeout(120_000);

const DAY = "2026-12-01";
const TASK = { job: null, pipeline_name: "digest", task_name: "work", shard: 0 } as const;
const measured = HostFingerprintRowSchema.parse({
  version: "2026-10-26", date: DAY, run_id: `${DAY}-1`, ...TASK, model_load_ms: 123.5, server_prompt_tokens: 321,
  server_prompt_seconds: 1.25,
});
const recaptured = HostHardwareRowSchema.parse({
  version: "2026-11-26", date: DAY, run_id: `${DAY}-1`, ...TASK, cpu_logical_processors: 4,
});

const scratches: Scratch[] = [];
afterEach(async () => { await Promise.all(scratches.splice(0).map(scratch => scratch.dispose())); });

/** One raw host file for the day's task: a retry of the same unit has the same identity and the next attempt. */
async function rawHost(root: string, row: object, layout: HostLayout, attempt: number): Promise<string> {
  const registration = registrationOf("host-fingerprint");
  const writer = { ...WRITER, run_id: `${DAY}-1`, attempt, job: null, pipeline_name: "digest", task_name: "work", shard: 0 };
  const { path } = await writeStoredFile({
    root: join(root, "state"), registration, covers: DAY, rowSchemaVersion: stampOfLayout(layout),
    columns: appendIdentityColumns(columnsOfLayout(layout)), writer,
    rows: [{ ...identityCellsOf(registration, DAY, writer), ...row }],
  });
  return `state/${path}`;
}

test("a retry that would leave a measured reading behind refuses the day by the settlement's word and stages nothing", async () => {
  const made = await scratchRepository();
  scratches.push(made);
  const first = await rawHost(made.root, measured, { historical: true, legacyCpu: false }, 1);
  const second = await rawHost(made.root, recaptured, { historical: false, legacyCpu: false }, 2);
  const day = (raw: readonly string[]) => maintainLedgerPeriod({
    root: made.root, declaration: LEDGER_DECLARATIONS["host-fingerprint"], registry: registryOf("host-fingerprint"),
    settings: SETTINGS, period: "daily", covers: DAY, sources: { raw, compact: [] }, maxRawFiles: 100,
    writer: COMPACTION, stagingRoot: made.staging,
  });

  expect(await day([first, second])).toMatchObject({ status: "refused", reason: "settle-refused", settle: "host-history-discarded" });
  expect(await exists(join(made.root, made.staging, "state"))).toBe(false);
  expect(await exists(join(made.root, ...first.split("/")))).toBe(true);
  // The retry alone loses nothing, so the refusal is the guard's and not a fault of the files.
  expect(await day([second])).toMatchObject({ status: "written", row_count: 1, delete_paths: [second] });
});
