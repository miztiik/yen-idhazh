import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBuiltSite, SiteLimitsSchema } from "../src/check-built-site";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { hostCompatibilityBindings, isSupportedHostStamp } from "../src/check-built-site";

const REPOSITORY_ROOT = join(import.meta.dir, "../../..");
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return value as Record<string, unknown>;
}

test("the built-site gate measures the completed tree and refuses its configured Pages cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-checks-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "frontend", "build");
  mkdirSync(siteTree, { recursive: true });
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 1, 0x61);
  writeFileSync(join(siteTree, "index.html"), bytes);

  const config = object(JSON.parse(readFileSync(join(REPOSITORY_ROOT, "config", "idhazh.json"), "utf8")));
  const retention = object(config.retention);
  retention.site_budget_mb = 1;
  retention.pages_hard_cap_mb = 2;
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "idhazh.json"), `${JSON.stringify(config)}\n`);

  await expect(checkBuiltSite(root, siteTree)).rejects.toThrow("exceeding the 2 MB Pages cap");

  const inventory = object(JSON.parse(readFileSync(`${siteTree}.publication.json`, "utf8")));
  expect(inventory.total_bytes).toBe(bytes.length);
  expect(inventory.total_items).toBe(0);
  expect(inventory.entries).toEqual([
    { root: "public", path: "index.html", bytes: bytes.length, items: 0 },
  ]);
});

test("the built-site gate accepts lexical path ordering independent of locale rules", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-path-order-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  mkdirSync(siteTree);
  writeFileSync(join(siteTree, "404.html"), "a");
  writeFileSync(join(siteTree, "__data.json"), "b");

  await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).rejects.toThrow(
    "Published site contains no registered Parquet ledgers",
  );
  const inventory = object(JSON.parse(readFileSync(`${siteTree}.publication.json`, "utf8")));
  expect((inventory.entries as { path: string }[]).map((entry) => entry.path)).toEqual([
    "404.html",
    "__data.json",
  ]);
});

test("the shared ledger catalog parser accepts the committed registry", () => {
  const registry = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "config", "ledgers.json"), "utf8"));
  const catalog = parseLedgerCatalog(registry);

  expect(catalog.require("host-fingerprint")).toEqual({
    name: "host-fingerprint",
    grain: "raw-and-compact",
    prefix: "host-fingerprint",
    publish_to_data_explorer: true,
  });
});

test("host row stamps reject future dates and retain current compatibility vocabulary", () => {
  expect(hostCompatibilityBindings.legacyVersions.every(isSupportedHostStamp)).toBe(true);
  expect(isSupportedHostStamp("2099-01-01")).toBe(false);
});

test("site limits apply their defaults and refuse values outside the Pages boundary", () => {
  expect(SiteLimitsSchema.parse({})).toEqual({ site_budget_mb: 800, pages_hard_cap_mb: 1024 });
  for (const retention of [
    { site_budget_mb: 0 }, { site_budget_mb: 1.5 },
    { pages_hard_cap_mb: 0 }, { pages_hard_cap_mb: 1025 },
  ]) {
    expect(SiteLimitsSchema.safeParse(retention).success).toBe(false);
  }
});

test("the built-site gate refuses an over-limit configured Pages cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-invalid-cap-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  mkdirSync(siteTree);
  writeFileSync(join(siteTree, "index.html"), "a");
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config", "idhazh.json"), JSON.stringify({
    retention: { pages_hard_cap_mb: 1025 },
  }));
  await expect(checkBuiltSite(root, siteTree)).rejects.toThrow("retention.pages_hard_cap_mb");
});
