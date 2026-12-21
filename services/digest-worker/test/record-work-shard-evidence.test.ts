/** Does a shard with no verified files stage no archive and hand its Record failure back to the caller? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { recordWorkShardEvidence, SEALED_RECEIPTS_DIRECTORY } from "../scripts/record-work-shard-evidence";

test("a shard with no verified files stages no archive and returns its Record failure", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "work-evidence-"));
  try {
    await mkdir(join(scratch, "performance"));
    await mkdir(join(scratch, "state"));
    const warnings: string[] = [];
    const result = await recordWorkShardEvidence({
      layout: {
        scratch, configDirectory: resolve(import.meta.dir, "../../../config"),
        performanceDirectory: join(scratch, "performance"), stateRoot: join(scratch, "state"),
      },
      date: "2026-12-21",
      writer: {
        run_id: "2026-12-21-123", attempt: 1, job: "work", pipeline_name: "digest", task_name: "work", shard: 0,
        producer: "services.digest_worker", git_sha: "c".repeat(40),
      },
      assignedItemIds: new Set(),
      record: {},
      warn: stage => warnings.push(stage),
    });
    expect(result.receipts).toEqual([]);
    expect(result.recordError).toBeDefined();
    expect(warnings).toContain("sealed_record_refused");
    await expect(stat(join(scratch, SEALED_RECEIPTS_DIRECTORY))).rejects.toThrow();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
