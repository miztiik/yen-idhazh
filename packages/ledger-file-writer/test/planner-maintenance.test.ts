/** Does maintaining a planner period replace only validated local files? */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { delimiter, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { PLANNER_FILE_VALIDATION_VERSION, deriveUrlKey } from "@idhazh/common-contracts";
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, maintainLedgerPeriod, persistLedger, readPlannerParquet } from "../src";
import type { CompactPeriodName, MaintainedSource, PlannerLedgerDeclaration } from "../src";
import { packPlannerPeriod, readMaintenanceSource } from "../src/pack-planner-period";
import { compactPeriodFile } from "../src/read-planner-day-files";
import { validatePlannerFiles } from "../src/validate-planner-files";
import { COMPACTION, exists, registryOf, SETTINGS } from "./maintain-period-fixtures";
import { plannerRecordings } from "./planner-recordings";

setDefaultTimeout(60_000);

const LEDGER = "discovered-articles";
const registration = registryOf(LEDGER, ["feed-ingest-plan", LEDGER]);

async function fixtureRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "planner-maintenance-"));
}

async function addRawDay(root: string, day: string): Promise<string> {
  const recording = plannerRecordings(day)[0]!;
  const persisted = await persistLedger({
    ledger: "discovered-articles",
    rowContract: recording.contract,
    outputRoot: join(root, "state"),
    registryEntry: registration,
    ledgerSettings: SETTINGS,
    period: { tier: "raw", covers: day },
    rows: [recording.row],
  });
  expect(persisted.status).toBe("written");
  const path = `state/${persisted.files[0]!.path}`;
  return path;
}

  test("daily, monthly and yearly maintenance retain current article rows verbatim", async () => {
    const root = await fixtureRoot();
    const day = "2026-10-20";
    try {
      for (const recording of plannerRecordings(day).slice(0, 2)) {
        const ledger = recording.name;
        const expected = [];
        const inputs: string[] = [];
        for (const ordinal of [0, 1]) {
          const canonical_url = `https://example.org/article/current-${ordinal}`;
          const row = {
            ...recording.row, url_key: deriveUrlKey(canonical_url),
            ...(ledger === "selected-articles" ? { canonical_url } : {}),
          };
          const written = await persistLedger({
            ledger, rowContract: {
              ...recording.contract,
              schemaVersion: recording.contract.schemaVersion,
            },
            outputRoot: join(root, "state"), registryEntry: registryOf(ledger, ["feed-ingest-plan", ledger]),
            ledgerSettings: SETTINGS, period: { tier: "raw", covers: day }, rows: [row],
          });
          expect(written.status).toBe("written");
          expected.push(row);
          inputs.push(`state/${written.files[0]!.path}`);
        }
        const sortRows = (rows: Record<string, unknown>[]) =>
          [...rows].sort((a, b) => String(a.url_key).localeCompare(String(b.url_key)));
        let sources: { raw?: string[]; compact?: string[] } = { raw: inputs };
        for (const [period, covers] of [
          ["daily", day], ["monthly", "2026-10"], ["yearly", "2026"],
        ] as const) {
          const result = await maintain(root, period, covers, sources, { ledger });
          expect(result.status).toBe("written");
          if (result.status !== "written") throw new Error("mixed article compaction did not write");
          expect(result.row_count).toBe(expected.length);
          if (period === "daily") expect(result.input_files.map(file => file.path).sort()).toEqual(inputs.sort());
          const staged = join(root, ...result.output_path.split("/"));
          const actual = await readPlannerParquet(staged, ledger, recording.contract);
          expect(sortRows(actual.rows)).toEqual(sortRows(expected));
          expect<string>(actual.envelope.row_schema_version).toBe(recording.contract.schemaVersion);
          const target = join(root, ...result.target_path.split("/"));
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, await readFile(staged));
          const validation = await validatePlannerFiles(root, {
            version: PLANNER_FILE_VALIDATION_VERSION,
            files: [{ ledger, path: result.target_path }],
          });
          expect(validation.files[0]?.status).toBe("valid");
          for (const path of result.delete_paths) await rm(join(root, ...path.split("/")));
          await rm(join(root, result.output_path.split("/")[0]!), { recursive: true });
          sources = { compact: [result.target_path] };
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 180_000);

async function maintain(
  root: string,
  period: CompactPeriodName,
  covers: string,
  sources: Readonly<{ raw?: readonly string[]; compact?: readonly string[] }>,
  options: Readonly<{ ledger?: PlannerLedgerName; maxRawFiles?: number; stagingRoot?: string }> = {},
) {
  const ledger = options.ledger ?? "discovered-articles";
  const declaration: PlannerLedgerDeclaration<object> = LEDGER_DECLARATIONS[ledger];
  const stagingRoot = options.stagingRoot ?? `.maintenance-${randomUUID()}`;
  await mkdir(join(root, stagingRoot));
  return maintainLedgerPeriod({
    root, declaration, registry: registryOf(ledger, ["feed-ingest-plan", ledger]), settings: SETTINGS, period, covers,
    sources: { raw: sources.raw ?? [], compact: sources.compact ?? [] }, maxRawFiles: options.maxRawFiles ?? 100,
    writer: COMPACTION, stagingRoot,
  });
}

test("monthly maintenance settles named raw files and deletes only its validated inputs", async () => {
  const root = await fixtureRoot();
  try {
    const raw = [
      await addRawDay(root, "2026-10-20"),
      await addRawDay(root, "2026-10-21"),
    ];
    const result = await maintain(root, "monthly", "2026-10", { raw });
    expect(result.status).toBe("written");
    if (result.status !== "written") return;
    expect(result.input_files.map(file => file.path).sort()).toEqual(raw.sort());
    expect([...result.delete_paths].sort()).toEqual(raw.sort());
    expect(result.expected_target_sha256).toBeNull();
    expect(result.row_count).toBe(1);
    expect(result.row_groups).toBe(1);
    const staged = join(root, ...result.output_path.split("/"));
    const output = await readPlannerParquet(staged, "discovered-articles", plannerRecordings()[0]!.contract);
    expect(output.rows).toHaveLength(1);
    expect(output.rows[0]).toHaveProperty("date", "2026-10-20");

    const target = join(root, ...result.target_path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(staged));
    for (const path of raw) await rm(join(root, ...path.split("/")));
    await rm(join(root, result.output_path.split("/")[0]!), { recursive: true });
    const repeated = await maintain(root, "monthly", "2026-10", { compact: [result.target_path] });
    expect(repeated).toMatchObject({ status: "unchanged", reason: "already-current" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a malformed local member is refused without falling through to a complete result", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    await writeFile(join(root, ...raw.split("/")), "changed");
    const result = await maintain(root, "monthly", "2026-10", { raw: [raw] });
    expect(result).toMatchObject({ status: "refused", reason: "malformed-member", path: null });
    expect(await Bun.file(join(root, ...raw.split("/"))).text()).toBe("changed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("local compact replacement retains its original target digest and deletes only late raw input", async () => {
  const root = await fixtureRoot();
  try {
    const original = await addRawDay(root, "2026-10-20");
    const first = await maintain(root, "monthly", "2026-10", { raw: [original] });
    if (first.status !== "written") throw new Error("The target guard requires one real compact file");
    const target = join(root, first.target_path);
    await mkdir(dirname(target), { recursive: true });
    const before = await readFile(join(root, first.output_path));
    await writeFile(target, before);
    await rm(join(root, original));
    const late = await addRawDay(root, "2026-10-21");
    const replacement = await maintain(root, "monthly", "2026-10", { raw: [late], compact: [first.target_path] });
    expect(replacement.status).toBe("written");
    if (replacement.status !== "written") throw new Error("Late raw input did not produce a compact replacement");
    expect(replacement.expected_target_sha256).toBe(createHash("sha256").update(before).digest("hex"));
    expect(replacement.input_files.map(file => file.path).sort()).toEqual([first.target_path, late].sort());
    expect(replacement.delete_paths).toEqual([late]);
    expect(await readFile(target)).toEqual(before);
    const stored = await readPlannerParquet(join(root, replacement.output_path),
      "discovered-articles", plannerRecordings()[0]!.contract);
    expect(stored.rows).toEqual([plannerRecordings()[0]!.row]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a compact source reused across UTC days retains its first file identity after a real rewrite", async () => {
  const root = await fixtureRoot();
  try {
    const contract = plannerRecordings()[0]!.contract;
    const days = ["2026-10-20", "2026-10-21"];
    const rows = days.map(day => ({
      ...plannerRecordings(day)[0]!.row,
      url_key: deriveUrlKey(`https://example.org/reused-compact/${day}`),
    }));
    async function writeCompact(directory: string, rows: Record<string, unknown>[]) {
      const result = await persistLedger({
        ledger: LEDGER, rowContract: contract, rows,
        outputRoot: join(directory, "state"), registryEntry: registration, ledgerSettings: SETTINGS,
        period: { tier: "compact", period: "monthly", covers: "2026-10", builtFrom: 2 },
      });
      if (result.status !== "written") throw new Error("The source identity check requires real compact bytes");
      return `state/${result.files[0]!.path}`;
    }
    const path = await writeCompact(root, rows);
    const replacementRoot = join(root, "replacement");
    const replacement = await writeCompact(replacementRoot, rows.map((row, index) => ({
      ...row, first_seen_at: `${days[index]}T11:00:00.123Z`,
    })));
    const sources = new Map<string, MaintainedSource>();
    const target = "state/compact/feed-ingest-plan/discovered-articles/yearly/2026/2026.parquet";
    const first = await readMaintenanceSource(root, path, LEDGER, contract, sources, target);
    expect(first.rows.filter(row => row.date === days[0])).toEqual([rows[0]!]);
    const proof = sources.get(path);
    expect(proof?.file_sha256).toBe(first.file_sha256);
    const bytes = await readFile(join(replacementRoot, replacement));
    expect(createHash("sha256").update(bytes).digest("hex")).not.toBe(first.file_sha256);
    await writeFile(join(root, path), bytes);
    await expect(readMaintenanceSource(root, path, LEDGER, contract, sources, target))
      .rejects.toMatchObject({ reason: "changed-member", path });
    expect(sources.get(path)).toBe(proof);
    expect(sources.get(path)?.file_sha256).toBe(first.file_sha256);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("yearly maintenance keeps raw files past the cap for the next pass", async () => {
  const root = await fixtureRoot();
  try {
    const raw = [
      await addRawDay(root, "2024-02-28"),
      await addRawDay(root, "2024-02-29"),
    ];
    const result = await maintain(root, "yearly", "2024", { raw }, { maxRawFiles: 1 });
    expect(result.status).toBe("written");
    if (result.status !== "written") return;
    expect(result.input_files.map(file => file.path)).toEqual([raw[0]!]);
    expect(result.delete_paths).toEqual([raw[0]!]);
    expect(result.carried_over).toBe(true);
    expect(await Bun.file(join(root, ...raw[1]!.split("/"))).exists()).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("daily maintenance refuses a legacy JSON compact member", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    const legacy = "state/compact/feed-ingest-plan/discovered-articles/daily/2026/10/20.json";
    await mkdir(dirname(join(root, legacy)), { recursive: true });
    await writeFile(join(root, legacy), "{}");
    const result = await maintain(root, "daily", "2026-10-20", { raw: [raw], compact: [legacy] },
      { stagingRoot: ".maintenance-refused" });
    expect(result).toMatchObject({ status: "refused", reason: "unsupported-member", path: legacy });
    expect(await exists(join(root, ".maintenance-refused", "state"))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a staged planner file that does not read back as written is refused before any source can go", async () => {
  const root = await fixtureRoot();
  try {
    const day = "2026-10-20";
    const raw = await addRawDay(root, day);
    const recording = plannerRecordings(day)[0]!;
    const other = await persistLedger({
      ledger: LEDGER, rowContract: recording.contract, outputRoot: join(root, "other"), registryEntry: registration,
      ledgerSettings: SETTINGS, period: { tier: "compact", period: "monthly", covers: "2026-10", builtFrom: 1 },
      rows: [{ ...recording.row, first_seen_at: `${day}T09:00:00.123Z` }],
    });
    const swapped = await readFile(join(root, "other", other.files[0]!.path));
    const target = compactPeriodFile(registration, "monthly", "2026-10");
    for (const damaged of [swapped, Buffer.from("not a Parquet file")]) {
      const stagingRoot = `.maintenance-${randomUUID()}`;
      await mkdir(join(root, stagingRoot));
      const packed = packPlannerPeriod(root, {
        ledger: LEDGER, period: "monthly", covers: "2026-10", registration, settings: SETTINGS, maxRawFiles: 100,
        stagingRoot,
      }, LEDGER_DECLARATIONS[LEDGER], { raw: new Map([[day, [raw]]]), compact: new Set() }, stage => {
        if (stage === "verify-output") writeFileSync(join(root, stagingRoot, ...target.split("/")), damaged);
      });
      await expect(packed).rejects.toMatchObject({ reason: "read-back" });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("published planner files use the TypeScript contract and reject malformed rows", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    const request = {
      version: PLANNER_FILE_VALIDATION_VERSION,
      files: [{ ledger: "discovered-articles", path: raw }],
    };
    const valid = await validatePlannerFiles(root, request);
    expect(valid.files).toEqual([{
      ledger: "discovered-articles",
      path: raw,
      status: "valid",
      row_count: 1,
      reason: null,
    }]);

    await writeFile(join(root, ...raw.split("/")), "not a Parquet file");
    const invalid = await validatePlannerFiles(root, request);
    expect(invalid.files).toEqual([{
      ledger: "discovered-articles",
      path: raw,
      status: "invalid",
      row_count: null,
      reason: "invalid",
    }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("publication validation runs from the built site and refuses corrupt planner files", async () => {
  const root = await fixtureRoot();
  const site = join(root, "frontend", "build");
  const projectRoot = resolve(import.meta.dir, "../../..");
  const python = process.env.IDHAZH_PYTHON ?? "python";
  try {
    await mkdir(site, { recursive: true });
    const raw = await addRawDay(site, "2026-10-20");
    const cli = join(projectRoot, "packages", "ledger-file-writer", "src", "planner-file-validation-cli.ts");
    expect(JSON.parse(execFileSync(process.execPath, ["run", cli, "--check-runtime"], {
      cwd: site, encoding: "utf8",
    }))).toEqual({ version: PLANNER_FILE_VALIDATION_VERSION, files: [] });
    const script = [
      "import sys",
      "from pathlib import Path",
      "from idhazh.contracts.ledger_name import LedgerName",
      "from idhazh.ledger.published_columns import check",
      "sys.exit(check(Path.cwd(), [LedgerName('discovered-articles')]))",
    ].join("\n");
    const runCheck = () => Bun.spawnSync([python, "-c", script], {
      cwd: site,
      env: {
        ...process.env,
        PYTHONPATH: [join(projectRoot, "backend"), process.env.PYTHONPATH].filter(Boolean).join(delimiter),
      },
    });
    const valid = runCheck();
    expect(valid.exitCode).toBe(0);
    expect(valid.stdout.toString()).toContain("checked 1 file(s), current 1");
    await writeFile(join(site, ...raw.split("/")), "not a Parquet file");
    const invalid = runCheck();
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stdout.toString()).toContain(`published-columns FAIL F5 ledger=discovered-articles file=${raw}`);
    expect(invalid.stdout.toString()).toContain("column=invalid");
    const invalidRequest = Bun.spawnSync([process.execPath, "run", cli], {
      cwd: site, stdin: new TextEncoder().encode(JSON.stringify({ version: PLANNER_FILE_VALIDATION_VERSION, files: [
        { ledger: "discovered-articles", path: "../outside.parquet" },
      ] })),
    });
    expect(invalidRequest.exitCode).not.toBe(0);
    expect(invalidRequest.stdout.toString()).toBe("");
    expect(invalidRequest.stderr.toString()).toContain("ZodError");
    const invalidStartup = Bun.spawnSync([process.execPath, "run", cli, "--check-runtime", "extra"], {
      cwd: site,
    });
    expect(invalidStartup.exitCode).not.toBe(0);
    expect(invalidStartup.stdout.toString()).toBe("");
    expect(invalidStartup.stderr.toString()).toContain("Expected no arguments or --check-runtime");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
