import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { checkDigestDay } from "../src/check-digest-day";
import { runDigestProjector } from "../src/run-digest-projector";

const root = join(import.meta.dir, "../../..");
const scratch = join(import.meta.dir, `../.digest-day-check-${process.pid}`);
const digestRoot = join(scratch, "public", "digest");
const date = "2026-08-21";
const dayPath = join(digestRoot, "2026", "08", "21", "digest.json");
type Day = {
  date: string;
  items: Record<string, unknown>[];
  verticals: { id: string; count: number }[];
  runs: { items_added: number }[];
  [key: string]: unknown;
};

function fixture(): Day {
  return JSON.parse(readFileSync(join(root, "tests", "fixtures", "contracts", "digest-day", "two-runs.json"), "utf8")) as Day;
}

function writeDay(day: Day): void {
  mkdirSync(dirname(dayPath), { recursive: true });
  writeFileSync(dayPath, JSON.stringify(day));
  for (const item of day.items) {
    const visual = item.visual as { data_path?: string } | null;
    if (visual?.data_path) {
      const path = join(scratch, "public", ...visual.data_path.split("/"));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "{}");
    }
  }
}

function options(signal?: AbortSignal) {
  return {
    repositoryRoot: root, digestRoot, date, maxFileBytes: 1024 * 1024,
    control: { deadline: performance.now() + 30_000, ...(signal === undefined ? {} : { signal }) },
  };
}

function check(signal?: AbortSignal) {
  return checkDigestDay(options(signal));
}

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

test("the actual projector accepts the named corrected edition without opening its neighbor", async () => {
  const day = fixture();
  day.items[0]!.updated_at = "2026-08-21T18:22:05Z";
  day.items[0]!.updated_by_run = 2;
  writeDay(day);
  const neighbor = join(digestRoot, "2026", "08", "22");
  mkdirSync(neighbor);
  writeFileSync(join(neighbor, "digest.json"), "{");
  expect(await check()).toEqual({ status: "valid", faults: [] });
});

test("the actual projector accepts mixed and current labels", async () => {
  for (const numberOfCurrent of [1, 3]) {
    const day = fixture();
    for (const item of day.items.slice(0, numberOfCurrent)) {
      const vertical = item.vertical;
      const count = day.verticals.find((entry) => entry.id === vertical);
      if (count) count.count--;
      for (const key of ["vertical", "desk", "secondary_desk", "lenses"]) delete item[key];
      item.section_id = null;
      item.tags = [];
    }
    writeDay(day);
    expect(await check()).toEqual({ status: "valid", faults: [] });
  }
});

test("a story past the configured seed is checked in both stored and served output", async () => {
  const { digest: { shell_seed_items: seed } } = JSON.parse(readFileSync(
    join(root, "config", "appearance.json"), "utf8",
  )) as { digest: { shell_seed_items: number } };
  const day = fixture();
  const first = day.items[0]!;
  day.items = Array.from({ length: seed + 1 }, (_, index) => ({
    ...first, item_id: `ai-${String(index + 1).padStart(2, "0")}`,
    source_url: `https://example.test/story/${index + 1}`, visual: null,
  }));
  day.leads = [];
  day.verticals = day.verticals.map(vertical => ({
    ...vertical, count: vertical.id === "ai" ? day.items.length : 0,
    considered: null, too_old: null, below_feed_floor: null,
  }));
  day.runs = [{ ...day.runs[0]!, items_added: day.items.length }];
  day.items_planned = day.items.length;
  day.items_failed = 0;
  day.partial = false;
  day.embeddings = null;
  expect(DigestDaySchema.safeParse(day).success).toBe(true);

  day.items[seed]!.title = "";
  writeDay(day);
  const result = await check();
  expect(result.status).toBe("invalid");
  expect(result.faults.join("\n")).toContain("digest-day.schema.json");
  expect(result.faults.join("\n")).toContain("digest-view.schema.json");
});

test("malformed UTF-8 in an otherwise valid story is refused before projection", async () => {
  const day = fixture();
  const marker = "A title with one bad byte";
  day.items[2]!.title = marker;
  writeDay(day);
  const bytes = readFileSync(dayPath);
  const offset = bytes.indexOf(marker);
  expect(offset).toBeGreaterThan(0);
  bytes[offset] = 0xff;
  writeFileSync(dayPath, bytes);
  expect(await check()).toMatchObject({
    status: "invalid",
    faults: [expect.stringContaining("UTF-8")],
  });
});

test("charts must exist, be unique, and have no unclaimed files", async () => {
  const day = fixture();
  day.items[1]!.visual = day.items[0]!.visual;
  writeDay(day);
  rmSync(join(digestRoot, "2026", "08", "21", "ai-01.json"));
  writeFileSync(join(digestRoot, "2026", "08", "21", "ai-99.json"), "{}");
  const result = await check();
  expect(result.status).toBe("invalid");
  expect(result.faults.join("\n")).toContain("not there");
  expect(result.faults.join("\n")).toContain("two stories");
  expect(result.faults.join("\n")).toContain("no story names");
});

test("a chart past the day's own picture window may be gone", async () => {
  const day = fixture();
  day.retention_window_months = 13;
  writeDay(day);
  rmSync(join(digestRoot, "2026", "08", "21", "ai-01.json"));
  // Thirteen thirty-day months after 2026-08-21 is 2027-09-15, the last day the chart must be there.
  const last = await checkDigestDay({ ...options(), today: "2027-09-15" });
  expect(last.faults.join("\n")).toContain("not there");
  expect(await checkDigestDay({ ...options(), today: "2027-09-16" })).toEqual({ status: "valid", faults: [] });
});

test("planned but unaccounted stories and configured canaries are refused", async () => {
  const empty = fixture();
  empty.items = [];
  empty.runs.forEach((run) => { run.items_added = 0; });
  empty.verticals.forEach((vertical) => { vertical.count = 0; });
  empty.leads = [];
  empty.items_failed = 0;
  empty.partial = false;
  writeDay(empty);
  expect((await check()).faults.join("\n")).toContain("accounts for none");

  const leaked = fixture();
  const canaries = JSON.parse(readFileSync(join(root, "config", "judges", "model-guardrails", "alarm-canaries.json"), "utf8")) as { canaries: { id: string }[] };
  leaked.items[2]!.item_id = canaries.canaries[0]!.id;
  for (const key of ["vertical", "desk", "secondary_desk", "lenses"]) delete leaked.items[2]![key];
  leaked.items[2]!.section_id = null;
  leaked.items[2]!.tags = [];
  leaked.verticals.find((vertical) => vertical.id === "ai")!.count--;
  writeDay(leaked);
  expect((await check()).faults.join("\n")).toContain("quarantined canary");
  const compared = JSON.parse(readFileSync(join(root, "config", "judges", "model-guardrails", "model-selection-canaries.json"), "utf8")) as { canaries: { id: string }[] };
  leaked.items[2]!.item_id = compared.canaries[0]!.id;
  writeDay(leaked);
  expect((await check()).faults.join("\n")).toContain("quarantined canary");
});

test.each([
  ["quiet", 0, 0, false],
  ["fully failed", 3, 3, true],
] as const)("an empty %s day still accounts for its plan", async (_kind, planned, failed, partial) => {
  const day = fixture();
  day.items = [];
  day.runs.forEach(run => { run.items_added = 0; });
  day.verticals.forEach(vertical => { vertical.count = 0; });
  day.leads = [];
  day.items_planned = planned;
  day.items_failed = failed;
  day.partial = partial;
  writeDay(day);
  expect(await check()).toEqual({ status: "valid", faults: [] });
});

test("malformed canary configuration fails closed as misconfigured", async () => {
  const configDir = join(scratch, "config");
  const scriptDir = join(scratch, "frontend", "scripts");
  mkdirSync(join(configDir, "judges", "model-guardrails"), { recursive: true });
  mkdirSync(scriptDir, { recursive: true });
  copyFileSync(join(root, "frontend", "scripts", "stage-publication.mjs"), join(scriptDir, "stage-publication.mjs"));
  const config = JSON.parse(readFileSync(join(root, "config", "judges", "model-guardrails", "alarm-canaries.json"), "utf8")) as {
    canaries: { category: string }[];
  };
  const configPath = join(configDir, "judges", "model-guardrails", "alarm-canaries.json");
  const local = { ...options(), repositoryRoot: scratch };
  writeFileSync(configPath, JSON.stringify(config));
  expect((await checkDigestDay(local)).status).toBe("invalid"); // Missing day, not bad configuration.
  expect((await checkDigestDay({ ...options(), configRoot: configDir })).status).toBe("invalid");
  config.canaries[0]!.category = "invalid";
  writeFileSync(configPath, JSON.stringify(config));
  const result = await checkDigestDay(local);
  expect(result.status).toBe("misconfigured");
  expect(result.faults.join("\n")).toContain("category");
  expect((await checkDigestDay({ ...options(), configRoot: configDir })).status).toBe("misconfigured");
});

test("the console band is validated by its native contract", async () => {
  writeDay(fixture());
  const consoleDir = join(scratch, "public", "console");
  mkdirSync(consoleDir);
  expect((await check()).faults.join("\n")).toContain("console/band.json is missing");
  const band = JSON.parse(readFileSync(join(root, "tests", "fixtures", "contracts", "console-band", "newest-day.json"), "utf8"));
  const retained = { ...band, version: "2026-10-11", months: ["2026-08", "2026-09"] };
  writeFileSync(join(consoleDir, "band.json"), JSON.stringify(retained));
  expect(await check()).toEqual({ status: "valid", faults: [] });
  writeFileSync(join(consoleDir, "band.json"), JSON.stringify({ ...retained, not_the_contract: true }));
  const refused = await check();
  expect(refused.status).toBe("invalid");
  expect(refused.faults.join("\n")).toContain("console/band.json");
  expect(refused.faults.join("\n")).toContain("not_the_contract");
  band.worst.id = "data-explorer";
  writeFileSync(join(consoleDir, "band.json"), JSON.stringify(band));
  expect((await check()).faults.join("\n")).toContain("worst route is not on the strip");
});

test("missing days are invalid and invalid dates are configuration errors", async () => {
  expect((await check()).status).toBe("invalid");
  expect((await checkDigestDay({ ...options(), date: "2026-02-30" })).status).toBe("misconfigured");
  expect((await checkDigestDay({ ...options(), repositoryRoot: scratch })).status).toBe("misconfigured");
  mkdirSync(dirname(dayPath), { recursive: true });
  writeFileSync(dayPath, "{");
  expect((await check()).faults.join("\n")).toContain("not JSON");
});

test("the named day respects the byte limit and aborts the actual projector", async () => {
  writeDay(fixture());
  const bounded = await checkDigestDay({ ...options(), maxFileBytes: 1 });
  expect(bounded).toMatchObject({ status: "invalid", faults: [expect.stringContaining("byte limit")] });

  const controller = new AbortController();
  const pending = check(controller.signal);
  const reason = new Error("Candidate cancelled");
  controller.abort(reason);
  await expect(pending).rejects.toBe(reason);
});

test("the actual projector cannot write past its output byte limit", async () => {
  const frontendRoot = join(root, "frontend");
  await expect(runDigestProjector({
    frontendRoot, projector: join(frontendRoot, "scripts", "stage-publication.mjs"),
    bytes: Buffer.from(JSON.stringify(fixture())), maxBytes: 1, timeoutMs: 30_000,
  })).rejects.toMatchObject({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
});
