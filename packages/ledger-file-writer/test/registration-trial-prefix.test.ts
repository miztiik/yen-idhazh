/** Does the writer accept a ledger filed under a trial root, and refuse any other prefix that strays from the registry? */
import { describe, expect, test } from "bun:test";
import { TRIAL_STATE_DIRNAME } from "@idhazh/common-contracts";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";
import { validateRegistration } from "../src/registration";

const entry = (ledger: string, family: string, prefix: readonly string[]): LedgerRegistration => (
  { name: ledger, family, grain: "raw-and-compact", lifecycle_status: "active", prefix }
);

describe("registered ledger prefixes under a trial root", () => {
  test.each([
    ["a flat ledger in the trial folder", "item-health", "item-health", [TRIAL_STATE_DIRNAME, "item-health"]],
    ["a flat ledger in one test case", "item-health", "item-health", [TRIAL_STATE_DIRNAME, "no-visual-plan", "item-health"]],
    ["a family ledger in the trial folder", "plan-runs", "feed-ingest-plan", [TRIAL_STATE_DIRNAME, "feed-ingest-plan", "plan-runs"]],
    ["a family ledger in one test case", "plan-runs", "feed-ingest-plan", [TRIAL_STATE_DIRNAME, "no-visual-plan", "feed-ingest-plan", "plan-runs"]],
  ])("accepts %s", (_case, ledger, family, prefix) => {
    expect(() => validateRegistration(ledger, entry(ledger, family, prefix))).not.toThrow();
  });

  test.each([
    ["a second folder below the trial folder", [TRIAL_STATE_DIRNAME, "no-visual-plan", "nested", "item-health"]],
    ["the trial folder below another one", ["no-visual-plan", TRIAL_STATE_DIRNAME, "item-health"]],
    ["a trial folder that holds no ledger", [TRIAL_STATE_DIRNAME]],
    ["another ledger's folder under the trial folder", [TRIAL_STATE_DIRNAME, "no-visual-plan", "feed-health"]],
  ])("refuses %s", (_case, prefix) => {
    expect(() => validateRegistration("item-health", entry("item-health", "item-health", prefix))).toThrow("invalid trusted registry prefix");
  });

  test("refuses an unsafe case folder", () => {
    const prefix = [TRIAL_STATE_DIRNAME, "..", "item-health"];
    expect(() => validateRegistration("item-health", entry("item-health", "item-health", prefix))).toThrow("unsafe path segment");
  });
});
