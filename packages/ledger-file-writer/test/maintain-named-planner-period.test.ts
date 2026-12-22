/** Does naming a planner period's files give the receipt the planner scheduler's CLI gives for listing them? */
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PLANNER_MAINTENANCE_VERSION, PlannerMaintenanceRequestSchema } from "@idhazh/common-contracts";
import { compactTargetPath, LEDGER_DECLARATIONS, maintainLedgerPeriod, maintainPlannerPeriod } from "../src";
import { COMPACTION, exists, registryOf, scratchRepository, SETTINGS, writeRaw, writerOf } from "./maintain-period-fixtures";
import type { Scratch } from "./maintain-period-fixtures";
import { plannerRecordings } from "./planner-recordings";

setDefaultTimeout(120_000);

const LEDGER = "discovered-articles";
const REGISTRY = registryOf(LEDGER, ["feed-ingest-plan", LEDGER]);
const DECLARATION = LEDGER_DECLARATIONS[LEDGER];
const DAYS = ["2026-10-20", "2026-10-21", "2026-10-22"] as const;

const scratches: Scratch[] = [];
afterEach(async () => { await Promise.all(scratches.splice(0).map(scratch => scratch.dispose())); });

/** One raw file a day, written the way the planner files its rows, and the paths they landed at. */
async function stagedRepository() {
  const made = await scratchRepository();
  scratches.push(made);
  const raw: string[] = [];
  for (const day of DAYS) {
    const recording = plannerRecordings(day)[0]!;
    const [path] = await writeRaw({
      root: made.root, ledger: LEDGER, registry: REGISTRY, contract: recording.contract, rows: [recording.row],
      covers: day, writer: writerOf(`${day}-1`),
    });
    raw.push(path!);
  }
  return { made, raw };
}

async function stagingBeside(made: Scratch, name: string): Promise<string> {
  await mkdir(join(made.root, name));
  return name;
}

/** The CLI accepts only the staging folder name its own scheduler makes. */
const cliStaging = (made: Scratch) => stagingBeside(made, `.planner-maintenance-${"a".repeat(32)}`);

function listed(made: Scratch, stagingRoot: string, maxRawFiles: number) {
  return maintainPlannerPeriod(made.root, PlannerMaintenanceRequestSchema.parse({
    version: PLANNER_MAINTENANCE_VERSION, staging_root: stagingRoot, ledger: LEDGER, period: "monthly",
    covers: "2026-10", max_raw_files_per_period: maxRawFiles, registry_entry: REGISTRY, ledger_settings: SETTINGS,
  }));
}

function named(made: Scratch, stagingRoot: string, sources: { raw: readonly string[]; compact: readonly string[] }, maxRawFiles: number) {
  return maintainLedgerPeriod({
    root: made.root, declaration: DECLARATION, registry: REGISTRY, settings: SETTINGS, period: "monthly",
    covers: "2026-10", sources, maxRawFiles, writer: COMPACTION, stagingRoot,
  });
}

test("a period named by the caller writes the file, and names the deletions, the CLI's listing gives", async () => {
  const { made, raw } = await stagedRepository();
  const byListing = await listed(made, await cliStaging(made), 100);
  const byName = await named(made, await stagingBeside(made, ".staging-named"), { raw, compact: [] }, 100);

  expect(byListing.status).toBe("written");
  expect(byName.status).toBe("written");
  if (byListing.status !== "written" || byName.status !== "written") return;
  expect(byName.content_sha256).toBe(byListing.content_sha256);
  expect(byName.row_count).toBe(byListing.row_count);
  expect(byName.target_path).toBe(byListing.target_path);
  expect(byName.input_files).toEqual(byListing.input_files);
  expect([...byName.delete_paths].sort()).toEqual([...raw].sort());
  expect(byName.delete_paths).toEqual(byListing.delete_paths);
  expect(byName.row_groups).toBe(1);

  // Installing the staged file and naming it as the only source is the planner's "already current" answer.
  const target = join(made.root, ...byName.target_path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await readFile(join(made.root, ...byName.output_path.split("/"))));
  const again = await named(made, await stagingBeside(made, ".staging-again"), { raw: [], compact: [byName.target_path] }, 100);
  expect(again).toMatchObject({ status: "unchanged", reason: "already-current" });
});

test("the period's raw files are capped by file name and the rest are carried over, as the CLI caps them", async () => {
  const { made, raw } = await stagedRepository();
  const byListing = await listed(made, await cliStaging(made), 2);
  const byName = await named(made, await stagingBeside(made, ".staging-named"), { raw, compact: [] }, 2);

  expect(byListing.status).toBe("written");
  expect(byName.status).toBe("written");
  if (byListing.status !== "written" || byName.status !== "written") return;
  expect(byName.carried_over).toBe(true);
  expect(byName.carried_over).toBe(byListing.carried_over);
  expect(byName.input_files).toHaveLength(2);
  expect(byName.input_files.map(file => file.path)).toEqual(byListing.input_files.map(file => file.path));
  expect(byName.delete_paths).toEqual(byListing.delete_paths);
  expect(byName.content_sha256).toBe(byListing.content_sha256);
  // The file that was not taken is not read, so it is neither an input nor something to delete.
  const left = raw.filter(path => !byName.delete_paths.includes(path));
  expect(left).toHaveLength(1);
  expect(await exists(join(made.root, ...left[0]!.split("/")))).toBe(true);
});

test("a JSON sibling named among the compact files is refused as unsupported, as the CLI refuses a listed one", async () => {
  const { made, raw } = await stagedRepository();
  const json = compactTargetPath(REGISTRY.prefix, "monthly", "2026-10").replace(/\.parquet$/, ".json");

  const refused = await named(made, await stagingBeside(made, ".staging-named"), { raw, compact: [json] }, 100);

  expect(refused).toMatchObject({ status: "refused", reason: "unsupported-member", path: json });
  expect(await exists(join(made.root, ".staging-named", "state"))).toBe(false);
});
