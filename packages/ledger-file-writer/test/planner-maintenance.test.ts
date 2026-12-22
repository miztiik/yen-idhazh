/** Does planner maintenance replace only validated local files without Git? */
import { execFileSync } from "node:child_process";
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { delimiter, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  PLANNER_FILE_VALIDATION_VERSION,
  PLANNER_MAINTENANCE_VERSION, PlannerMaintenanceRequestSchema, PlannerMaintenanceResultSchema,
  deriveUrlKey,
} from "@idhazh/common-contracts";
import type { PlannerMaintenanceResult } from "@idhazh/common-contracts";
import { maintainPlannerPeriod, PERIOD_REFUSALS, persistLedger, readPlannerParquet } from "../src";
import { readMaintenanceSource } from "../src/planner-maintenance";
import { validatePlannerFiles } from "../src/validate-planner-files";
import { plannerRecordings } from "./planner-recordings";

setDefaultTimeout(60_000);

const registration = {
  name: "discovered-articles" as const,
  family: "feed-ingest-plan",
  grain: "raw-and-compact" as const,
  lifecycle_status: "active" as const,
  prefix: ["feed-ingest-plan", "discovered-articles"],
};
const ledgerSettings = {
  format: "parquet" as const,
  compression_raw: "snappy" as const,
  compression_compact: "zstd" as const,
};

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
    ledgerSettings,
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
        const registry_entry = { ...registration, name: ledger, prefix: ["feed-ingest-plan", ledger] };
        const expected = [];
        const inputs = [];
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
            outputRoot: join(root, "state"), registryEntry: registry_entry, ledgerSettings,
            period: { tier: "raw", covers: day }, rows: [row],
          });
          expect(written.status).toBe("written");
          expected.push(row);
          inputs.push(`state/${written.files[0]!.path}`);
        }
        const sortRows = (rows: Record<string, unknown>[]) =>
          [...rows].sort((a, b) => String(a.url_key).localeCompare(String(b.url_key)));
        for (const [period, covers] of [
          ["daily", day], ["monthly", "2026-10"], ["yearly", "2026"],
        ] as const) {
          const requested = await request(root, period, covers);
          const result = await maintainPlannerPeriod(root, {
            ...requested, ledger, registry_entry,
          });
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
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 180_000);

  async function request(
  root: string,
  period: "daily" | "monthly" | "yearly",
  covers: string,
  maxRawFiles = 100,
) {
  const stagingRoot = `.planner-maintenance-${randomUUID().replaceAll("-", "")}`;
  await mkdir(join(root, stagingRoot));
  return PlannerMaintenanceRequestSchema.parse({
    version: PLANNER_MAINTENANCE_VERSION,
    staging_root: stagingRoot,
    ledger: "discovered-articles",
    period,
    covers,
    max_raw_files_per_period: maxRawFiles,
    registry_entry: registration,
    ledger_settings: ledgerSettings,
  });
}

test("monthly maintenance settles captured raw files and deletes only its validated inputs", async () => {
  const root = await fixtureRoot();
  try {
    const raw = [
      await addRawDay(root, "2026-10-20"),
      await addRawDay(root, "2026-10-21"),
    ];
    const result = await maintainPlannerPeriod(
      root, await request(root, "monthly", "2026-10"),
    );
    expect(result.status).toBe("written");
    if (result.status !== "written") return;
    expect(result.input_files.map(file => file.path).sort()).toEqual(raw.sort());
    expect(result.delete_paths.sort()).toEqual(raw.sort());
    expect(result.expected_target_sha256).toBeNull();
    expect(result.row_count).toBe(1);
    const staged = join(root, ...result.output_path.split("/"));
    const output = await readPlannerParquet(staged, "discovered-articles", plannerRecordings()[0]!.contract);
    expect(output.rows).toHaveLength(1);
    expect(output.rows[0]).toHaveProperty("date", "2026-10-20");

    const target = join(root, ...result.target_path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(staged));
    for (const path of raw) await rm(join(root, ...path.split("/")));
    await rm(join(root, result.output_path.split("/")[0]!), { recursive: true });
    const repeated = await maintainPlannerPeriod(
      root, await request(root, "monthly", "2026-10"),
    );
    expect(repeated.status).toBe("unchanged");
    if (repeated.status === "unchanged") expect(repeated.reason).toBe("already-current");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a malformed local member is refused without falling through to a complete result", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    await writeFile(join(root, ...raw.split("/")), "changed");
    const result = await maintainPlannerPeriod(
      root, await request(root, "monthly", "2026-10"),
    );
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.reason).toBe("malformed-member");
      expect(result.path).toBeNull();
    }
    expect(await Bun.file(join(root, ...raw.split("/"))).text()).toBe("changed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("local compact replacement retains its original target digest and deletes only late raw input", async () => {
  const root = await fixtureRoot();
  try {
    const original = await addRawDay(root, "2026-10-20");
    const first = await maintainPlannerPeriod(root, await request(root, "monthly", "2026-10"));
    if (first.status !== "written") throw new Error("The target guard requires one real compact file");
    const target = join(root, first.target_path);
    await mkdir(dirname(target), { recursive: true });
    const before = await readFile(join(root, first.output_path));
    await writeFile(target, before);
    await rm(join(root, original));
    const late = await addRawDay(root, "2026-10-21");
    const replacement = await maintainPlannerPeriod(root, await request(root, "monthly", "2026-10"));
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
        ledger: registration.name, rowContract: contract, rows,
        outputRoot: join(directory, "state"), registryEntry: registration, ledgerSettings,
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
    type Source = Extract<PlannerMaintenanceResult, { status: "written" }>["input_files"][number];
    const sources = new Map<string, Source>();
    const target = "state/compact/feed-ingest-plan/discovered-articles/yearly/2026/2026.parquet";
    const first = await readMaintenanceSource(root, path, registration.name, contract, sources, target);
    expect(first.rows.filter(row => row.date === days[0])).toEqual([rows[0]!]);
    const proof = sources.get(path);
    expect(proof?.file_sha256).toBe(first.file_sha256);
    const bytes = await readFile(join(replacementRoot, replacement));
    expect(createHash("sha256").update(bytes).digest("hex")).not.toBe(first.file_sha256);
    await writeFile(join(root, path), bytes);
    await expect(readMaintenanceSource(root, path, registration.name, contract, sources, target))
      .rejects.toMatchObject({ reason: "changed-member", path });
    expect(sources.get(path)).toBe(proof);
    expect(sources.get(path)?.file_sha256).toBe(first.file_sha256);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("yearly maintenance keeps uncaptured raw files for the next bounded pass", async () => {
  const root = await fixtureRoot();
  try {
    const raw = [
      await addRawDay(root, "2024-02-28"),
      await addRawDay(root, "2024-02-29"),
    ];
    const result = await maintainPlannerPeriod(
      root, await request(root, "yearly", "2024", 1),
    );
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
    const legacy = "state/compact/feed-ingest-plan/discovered-articles/daily/2026/10/20.json";
    await mkdir(dirname(join(root, legacy)), { recursive: true });
    await writeFile(join(root, legacy), "{}");
    const result = await maintainPlannerPeriod(
      root, await request(root, "daily", "2026-10-20"),
    );
    expect(result.status).toBe("refused");
    if (result.status === "refused") {
      expect(result.reason).toBe("unsupported-member");
      expect(result.path).toBe(legacy);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the Python scheduler receives verified compact bytes from the real adapter", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    const projectRoot = resolve(import.meta.dir, "../../..");
    const python = process.env.IDHAZH_PYTHON ?? Bun.which("python");
    if (python === null) throw new Error("The real scheduler check requires the installed Python runtime");
    const script = [
      "import contextlib, io, json, shutil, sys",
      "from pathlib import Path",
      "from idhazh.contracts.ledger_name import LedgerName",
      "from idhazh.ledger.published_columns import check",
      "from idhazh.ledger.planner_maintenance import maintain_period",
      "root = Path(sys.argv[1]).resolve()",
      "assert shutil.which('git') is None",
      "result = maintain_period(root, LedgerName('discovered-articles'), 'monthly', '2026-10', max_raw_files_per_period=100)",
      "result.target_path.parent.mkdir(parents=True, exist_ok=True)",
      "result.target_path.write_bytes(result.data)",
      "output = io.StringIO()",
      "with contextlib.redirect_stdout(output): code = check(root, [LedgerName('discovered-articles')])",
      "print(json.dumps({'status': result.status, 'target': result.target_path.relative_to(root).as_posix(), 'deletes': [path.relative_to(root).as_posix() for path in result.delete_paths], 'bytes': len(result.data), 'check_code': code, 'check_output': output.getvalue()}))",
    ].join("\n");
    const response = execFileSync(python, ["-c", script, root], {
      cwd: projectRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dirname(process.execPath), Path: dirname(process.execPath),
        PYTHONPATH: [
          resolve(projectRoot, "backend"),
          process.env.PYTHONPATH,
        ].filter(Boolean).join(delimiter),
      },
    });
    expect(JSON.parse(response)).toEqual({
      status: "written",
      target: "state/compact/feed-ingest-plan/discovered-articles/monthly/2026/10.parquet",
      deletes: [raw],
      bytes: expect.any(Number),
      check_code: 0,
      check_output: "published-columns discovered-articles: checked 2 file(s), current 2, history none\n",
    });
    expect(
      (await Array.fromAsync(new Bun.Glob(".planner-maintenance-*").scan({ cwd: root }))).length,
    ).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the native maintenance CLI reads actual local Parquet with Git unavailable", async () => {
  const root = await fixtureRoot();
  try {
    const raw = await addRawDay(root, "2026-10-20");
    const requested = await request(root, "monthly", "2026-10");
    const cli = resolve(import.meta.dir, "../src/planner-maintenance-cli.ts");
    const child = Bun.spawn([process.execPath, "run", cli], {
      cwd: root, env: { ...process.env, PATH: "", Path: "" },
      stdin: new Blob([JSON.stringify(requested)]), stdout: "pipe", stderr: "pipe",
    });
    const [output, error, status] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(status, error).toBe(0);
    const result = PlannerMaintenanceResultSchema.parse(JSON.parse(output));
    expect(result.status).toBe("written");
    if (result.status !== "written") throw new Error("The native CLI did not compact its local input");
    expect(result.delete_paths).toEqual([raw]);
    const stored = await readPlannerParquet(join(root, result.output_path),
      "discovered-articles", plannerRecordings()[0]!.contract);
    expect(stored.rows).toEqual([plannerRecordings()[0]!.row]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("obsolete revision controls and refusal results fail the transient maintenance contract", async () => {
  const root = await fixtureRoot();
  try {
    const current = await request(root, "daily", "2026-10-20");
    expect(PlannerMaintenanceRequestSchema.safeParse({
      ...current, revision: "a".repeat(40),
    }).success).toBe(false);
    expect(PlannerMaintenanceRequestSchema.safeParse({
      ...current, version: "2026-10-27",
    }).success).toBe(false);
    const result = { version: PLANNER_MAINTENANCE_VERSION, status: "empty",
      ledger: current.ledger, period: current.period, covers: current.covers };
    expect(PlannerMaintenanceResultSchema.safeParse({ ...result, revision: "a".repeat(40) }).success).toBe(false);
    expect(PlannerMaintenanceResultSchema.safeParse({
      ...result, status: "refused", reason: "revision-changed", path: null,
    }).success).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the planner wire carries five of the maintainer's refusal words and refuses the rest, so no newer word reaches Python", () => {
  const refusal = {
    version: PLANNER_MAINTENANCE_VERSION, status: "refused", ledger: "discovered-articles", period: "daily",
    covers: "2026-10-20", path: null,
  };

  const carried = PERIOD_REFUSALS.filter(reason => PlannerMaintenanceResultSchema.safeParse({ ...refusal, reason }).success);

  expect(carried).toEqual(["missing-local-member", "changed-member", "malformed-member", "unsupported-member", "target-conflict"]);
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
