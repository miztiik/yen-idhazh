/** Does a missing candidate day refuse publication before a site build starts? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCandidateSiteGates } from "../src/run-candidate-site-gates";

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
