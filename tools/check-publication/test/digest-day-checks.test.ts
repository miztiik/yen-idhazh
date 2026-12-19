import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkDigestDay } from "../src/check-digest-day";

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

function check() {
  return checkDigestDay({ repositoryRoot: root, digestRoot, date });
}

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

test("the actual projector accepts the legacy and corrected edition", () => {
  const day = fixture();
  day.items[0]!.updated_at = "2026-08-21T18:22:05Z";
  day.items[0]!.updated_by_run = 2;
  writeDay(day);
  expect(check()).toEqual({ status: "valid", faults: [] });
});

test("the actual projector accepts mixed and current labels", () => {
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
    expect(check()).toEqual({ status: "valid", faults: [] });
  }
});

test("a late story defect is checked in both stored and real served output", () => {
  const day = fixture();
  day.items[2]!.title = "";
  writeDay(day);
  const result = check();
  expect(result.status).toBe("invalid");
  expect(result.faults.join("\n")).toContain("digest-day.schema.json");
  expect(result.faults.join("\n")).toContain("digest-view.schema.json");
});

test("charts must exist, be unique, and have no unclaimed files", () => {
  const day = fixture();
  day.items[1]!.visual = day.items[0]!.visual;
  writeDay(day);
  rmSync(join(digestRoot, "2026", "08", "21", "ai-01.json"));
  writeFileSync(join(digestRoot, "2026", "08", "21", "ai-99.json"), "{}");
  const result = check();
  expect(result.status).toBe("invalid");
  expect(result.faults.join("\n")).toContain("not there");
  expect(result.faults.join("\n")).toContain("two stories");
  expect(result.faults.join("\n")).toContain("no story names");
});

test("planned but unaccounted stories and configured canaries are refused", () => {
  const empty = fixture();
  empty.items = [];
  empty.runs.forEach((run) => { run.items_added = 0; });
  empty.verticals.forEach((vertical) => { vertical.count = 0; });
  empty.leads = [];
  empty.items_failed = 0;
  empty.partial = false;
  writeDay(empty);
  expect(check().faults.join("\n")).toContain("accounts for none");

  const leaked = fixture();
  const canaries = JSON.parse(readFileSync(join(root, "config", "model-guardrails-canaries.json"), "utf8")) as { canaries: { id: string }[] };
  leaked.items[2]!.item_id = canaries.canaries[0]!.id;
  for (const key of ["vertical", "desk", "secondary_desk", "lenses"]) delete leaked.items[2]![key];
  leaked.items[2]!.section_id = null;
  leaked.items[2]!.tags = [];
  leaked.verticals.find((vertical) => vertical.id === "ai")!.count--;
  writeDay(leaked);
  expect(check().faults.join("\n")).toContain("quarantined canary");
});

test("malformed canary configuration fails closed as misconfigured", () => {
  const configDir = join(scratch, "config");
  const scriptDir = join(scratch, "frontend", "scripts");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(scriptDir, { recursive: true });
  copyFileSync(join(root, "frontend", "scripts", "stage-publication.mjs"), join(scriptDir, "stage-publication.mjs"));
  const config = JSON.parse(readFileSync(join(root, "config", "model-guardrails-canaries.json"), "utf8")) as {
    canaries: { category: string }[];
  };
  const configPath = join(configDir, "model-guardrails-canaries.json");
  const options = { repositoryRoot: scratch, digestRoot, date };
  writeFileSync(configPath, JSON.stringify(config));
  expect(checkDigestDay(options).status).toBe("invalid"); // Missing day, not bad configuration.
  config.canaries[0]!.category = "invalid";
  writeFileSync(configPath, JSON.stringify(config));
  const result = checkDigestDay(options);
  expect(result.status).toBe("misconfigured");
  expect(result.faults.join("\n")).toContain("category");
});

test("the console band is validated by its native contract", () => {
  writeDay(fixture());
  const consoleDir = join(scratch, "public", "console");
  mkdirSync(consoleDir);
  expect(check().faults.join("\n")).toContain("console/band.json is missing");
  writeFileSync(join(consoleDir, "band.json"), "{}");
  expect(check().status).toBe("invalid");
  const band = JSON.parse(readFileSync(join(root, "tests", "fixtures", "contracts", "console-band", "newest-day.json"), "utf8"));
  writeFileSync(join(consoleDir, "band.json"), JSON.stringify(band));
  expect(check()).toEqual({ status: "valid", faults: [] });
  band.worst.id = "data-explorer";
  writeFileSync(join(consoleDir, "band.json"), JSON.stringify(band));
  expect(check().faults.join("\n")).toContain("worst route is not on the strip");
});

test("missing days are invalid and invalid dates are configuration errors", () => {
  expect(check().status).toBe("invalid");
  expect(checkDigestDay({ repositoryRoot: root, digestRoot, date: "2026-02-30" }).status).toBe("misconfigured");
  expect(checkDigestDay({ repositoryRoot: scratch, digestRoot, date }).status).toBe("misconfigured");
  mkdirSync(dirname(dayPath), { recursive: true });
  writeFileSync(dayPath, "{");
  expect(check().faults.join("\n")).toContain("not JSON");
});
