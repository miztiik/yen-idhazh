/** Does a year read its month files one at a time, as the writer asks for each chunk, and not all of them up front? */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VisualPruneRowContract } from "@idhazh/common-contracts";
import { appendIdentityColumns, compactTargetPath, describeObjectSchema, LEDGER_DECLARATIONS } from "../src";
import { SourcePins } from "../src/maintenance/pin-maintenance-sources";
import { openPeriodChunks } from "../src/maintenance/stream-period-chunks";
import { identityCellsOf, registrationOf, WRITER, writeStoredFile } from "./write-stored-ledger-file";

setDefaultTimeout(60_000);

const PRUNES = LEDGER_DECLARATIONS["visual-prunes"];
const REGISTRATION = registrationOf("visual-prunes");
const MONTHS = ["2026-10", "2026-11", "2026-12"] as const;
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const prune = (date: string) => VisualPruneRowContract.schema.parse({
  date, run_id: `${date}-1`, policy_months: 3, max_deletes_per_run: 10, dry_run: false, cutoff_date: "2026-09-01",
  window_start: null, window_end: null, candidates_found: 2, deleted: 2, skipped_by_fuse: 0, fuse_tripped: false,
  bytes_reclaimed: 100, oldest_kept: null, payload_bytes_before: 300, payload_bytes_after: 200,
});

test("a year builds each month's chunk when it is asked for, and a month file is read no sooner than that", async () => {
  const root = await mkdtemp(join(tmpdir(), "period-chunks-"));
  roots.push(root);
  const parts = [];
  for (const month of MONTHS) {
    const day = `${month}-15`;
    const row = prune(day);
    const { path } = await writeStoredFile({
      root: join(root, "state"), registration: REGISTRATION, covers: month, period: "monthly",
      rowSchemaVersion: VisualPruneRowContract.schemaVersion,
      columns: appendIdentityColumns(describeObjectSchema(VisualPruneRowContract.schema).fields),
      rows: [{ ...identityCellsOf(REGISTRATION, day, WRITER), ...row }],
    });
    parts.push({ path: `state/${path}`, period: "monthly", covers: month } as const);
  }
  const target = compactTargetPath(REGISTRATION.prefix, "yearly", "2026");
  const chunks = await openPeriodChunks({
    reader: { root, registry: REGISTRATION, admission: PRUNES.admission, pins: new SourcePins(root, target, false) },
    declaration: PRUNES, sources: { period: "yearly", base: undefined, parts, raw: new Map() }, onStep: () => {},
  });
  expect(chunks.keys).toEqual([...MONTHS]);
  expect(chunks.facts()).toHaveLength(0);

  const stream = chunks.stream();
  for (const [index, month] of MONTHS.entries()) {
    const next = await stream.next();
    expect(next.done).toBe(false);
    expect(next.value?.label).toBe(month);
    expect(next.value?.rows.map(({ identity }: { identity: { covers: string } }) => identity.covers)).toEqual([`${month}-15`]);
    expect(chunks.facts()).toHaveLength(index + 1);
  }
  expect((await stream.next()).done).toBe(true);
});
