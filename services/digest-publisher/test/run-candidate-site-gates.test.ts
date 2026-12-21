/** Does a missing candidate day refuse publication before a site build starts? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSiteBudgetWarning, runCandidateSiteGates } from "../src/run-candidate-site-gates";

test("retains the configured Pages budget warning without passing arbitrary output", () => {
  expect(readSiteBudgetWarning(
    "::warning title=Published site approaching the Pages cap::published site is 800 MB, past the 750.5 MB alarm point, with 200 MB left to the Pages cap",
  )).toEqual({ code: "PUBLISHER_SITE_BUDGET_WARNING", size_mb: 800, budget_mb: 750.5, headroom_mb: 200 });
  expect(readSiteBudgetWarning("untrusted article text")).toBeUndefined();
});

test("refuses a candidate without its named day", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const scratch = await mkdtemp(join(tmpdir(), "candidate-site-gate-"));
  try {
    await expect(runCandidateSiteGates({
      repository: root, digestRoot: join(scratch, "digest"), stateRoot: join(scratch, "state"),
      configRoot: join(root, "config"), date: "2026-12-19", maxFileBytes: 1024 * 1024,
      stopTimeoutMs: 30_000,
      control: { deadline: performance.now() + 30_000 },
    })).rejects.toThrow("Candidate day check failed");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
