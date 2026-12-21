/** Does the complete TS host contract retain the recorded existing hardware row? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  HostFingerprintRowSchema, LegacyHostFingerprintRowSchema,
  normalizeLegacyHostFingerprintRow, projectRetainedHostClockCell,
  RETIRED_HOST_CLOCK, RETIRED_HOST_CLOCK_MAX, fingerprintV2,
} from "../src/index";

const fixtureUrl = new URL("../../../tests/fixtures/host-fingerprints/host-schema.json", import.meta.url);
test("retains every recorded host field without a backend source dependency", async () => {
  const fixture = await Bun.file(fixtureUrl).json();
  const row = HostFingerprintRowSchema.parse(fixture.row);
  expect(row).toEqual(fixture.row);
  expect(Object.keys(row)).toEqual(Object.keys(fixture.columns));
  expect(row.fingerprint).toBe(createHash("sha256").update(fixture.identity_ascii_json, "ascii").digest("hex").slice(0, 16));
});
test("algorithm 2 excludes capacity, microcode, placement and caller context", async () => {
  const { row } = await Bun.file(fixtureUrl).json();
  expect(fingerprintV2(row)).toBe("27f9cc4dc522f48d");
  expect(fingerprintV2({ ...row, cpu_allowed_processors: 1, machine_memory_total_mib: 1, microcode: "changed", cpu_model: row.cpu_model })).toBe(row.fingerprint);
  expect(fingerprintV2({ ...row, cpu_model: "another CPU" })).not.toBe(row.fingerprint);
  expect(() => fingerprintV2({ ...row, flags: "avx2 avx2" })).toThrow();
  expect(() => fingerprintV2({ ...row, cpu_family: -1 })).toThrow();
  expect(fingerprintV2({ cpu_family: null, cpu_model: null, cpu_model_number: null, cpu_stepping: null, cpu_vendor: null, flags: "", l3_cache_bytes: 0 })).toBeNull();
});
test("algorithm 2 uses recorded ASCII escaping for non-ASCII CPU labels", async () => {
  const fixture = await Bun.file(fixtureUrl).json();
  const expected = fixture.unicode_identity;
  expect(fingerprintV2({ ...fixture.row, cpu_model: expected.cpu_model })).toBe(expected.fingerprint);
  expect(createHash("sha256").update(expected.ascii_json, "ascii").digest("hex").slice(0, 16)).toBe(expected.fingerprint);
});
test.each([
  { pipeline_name: null }, { job: "wrong-task" }, { shard: true }, { cpu_physical_cores: 5 },
  { cpu_allowed_processors: 5 }, { cpu_quota_state: "unlimited" },
  { cpu_target_measured_at: null }, { cpu_target_measured_at: "2026-10-21T17:00:00Z" },
  { measured_at: "2026-02-30T00:00:00Z" }, { fingerprint: "0".repeat(16) },
  { cpu_family: "6" }, { boot_seconds: Infinity }, { server_prompt_tokens: 2 ** 63 },
  { machine_memory_total_mib: 0 }, { machine_memory_total_mib: -1 },
  { machine_memory_total_mib: Infinity }, { machine_memory_total_mib: true },
  { machine_memory_total_mib: "16383.75" },
  { extra: 1 }, { version: "1999-01-01" }, { cpu_logical_processors: 0 },
])("refuses inconsistent or lossy host input %j", async (patch) => {
  const fixture = await Bun.file(fixtureUrl).json();
  expect(HostFingerprintRowSchema.safeParse({ ...fixture.row, ...patch }).success).toBe(false);
});
test("accepts supported normalized versions without changing recorded cells", async () => {
  const fixture = await Bun.file(fixtureUrl).json();
  for (const version of ["2026-10-10", "2026-10-12", "2026-10-14", "2026-10-26"] as const) {
    const { machine_memory_total_mib, ...historical } = fixture.row;
    const row = HostFingerprintRowSchema.parse({ ...historical, version });
    expect(row.version).toBe(version);
    expect(row.machine_memory_total_mib).toBeNull();
    expect(row.model_load_ms).toBe(historical.model_load_ms);
    expect(row.server_prompt_tokens).toBe(historical.server_prompt_tokens);
    expect(row.server_prompt_seconds).toBe(historical.server_prompt_seconds);
  }
});
test("normalizes the declared legacy CPU cells into the current read shape", () => {
  const row = normalizeLegacyHostFingerprintRow({
    version: "2026-09-20", date: "2026-09-20", run_id: "2026-09-20-1",
    job: "work", shard: 0, fingerprint: "5301d30a5a74b44c",
    cores: 4, threads: 8, mhz_max: 3400, mhz_at_probe: 2645.014,
    measured_at: "2026-09-20T07:51:31Z", memcpy_probe_mib: 512,
  });
  expect(row).toMatchObject({
    version: "2026-10-26", fingerprint_version: 1, cpu_observed_mhz: 2645.014,
    cpu_physical_cores: null, cpu_logical_processors: null, cpu_reported_max_mhz: null,
  });
  expect(row).not.toHaveProperty("cores");
  expect(row).not.toHaveProperty("threads");
  expect(row).not.toHaveProperty("mhz_max");
  expect(row).not.toHaveProperty("mhz_at_probe");
  const early = normalizeLegacyHostFingerprintRow({
    version: "2026-09-17", date: "2026-09-17", run_id: "2026-09-17-1",
    job: "work", shard: 0, fingerprint: "5301d30a5a74b44c",
    measured_at: "2026-09-17T00:00:00Z",
    model_load_ms: null, server_prompt_tokens: null, server_prompt_seconds: null,
  });
  expect(early.version).toBe("2026-10-26");
  expect(early.model_load_ms).toBeNull();
  expect(early.server_prompt_tokens).toBeNull();
  expect(LegacyHostFingerprintRowSchema.safeParse({
    version: "2026-09-16", date: "2026-09-16", run_id: "2026-09-16-1",
    job: "plan", shard: 0, fingerprint: "5301d30a5a74b44c",
    measured_at: "2026-09-16T00:00:00Z",
  }).success).toBe(false);
  expect(LegacyHostFingerprintRowSchema.safeParse({
    version: "2026-09-18", date: "2026-09-18", run_id: "2026-09-18-1",
    shard: 0, server_prompt_tokens: 1,
  }).success).toBe(false);
});
test("validates and removes only declared retired host clock cells", () => {
  const project = (version: string, value: unknown, rowSchemaVersion = "2026-10-26", tier: "raw" | "compact" = "compact") =>
    projectRetainedHostClockCell({ version, [RETIRED_HOST_CLOCK]: value }, { rowSchemaVersion, tier });
  expect(project("2026-10-26", 8470)).toEqual({ version: "2026-10-26" });
  expect(project("2026-10-26", Number.MAX_SAFE_INTEGER + 1)).toEqual({ version: "2026-10-26" });
  expect(project("2026-10-26", RETIRED_HOST_CLOCK_MAX)).toEqual({ version: "2026-10-26" });
  expect(() => project("2026-10-26", RETIRED_HOST_CLOCK_MAX + 1n)).toThrow();
  expect(() => project("2026-09-16", 1)).toThrow();
  expect(() => project("2026-09-17", 1)).toThrow();
  expect(() => project("2026-11-26", null, "2026-11-26", "raw")).toThrow();
  expect(() => project("2026-10-26", null, "2026-11-28")).toThrow();
  expect(() => project("2026-12-19", null)).toThrow();
});
