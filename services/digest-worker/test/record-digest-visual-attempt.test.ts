import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { VisualAttemptRowSchema, VISUAL_ATTEMPT_ROW_VERSION } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import { readRequiredDigestMember } from "../src/read-digest-sealed-item";
import { recordDigestVisualAttempt } from "../src/record-digest-visual-attempt";

const date = "2026-08-21";
const writer = {
  run_id: `${date}-1`, attempt: 1, job: "work" as const, pipeline_name: "digest",
  task_name: "work", shard: 0, producer: "stages.work", git_sha: "a".repeat(40),
};
const registration = {
  name: "visual-design-attempts", family: "visual-design-attempts",
  grain: "raw-and-compact" as const, lifecycle_status: "active" as const,
  prefix: ["visual-design-attempts"],
};
const ledgerSettings = {
  format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "snappy" as const,
};
const contract = { schema: VisualAttemptRowSchema, schemaVersion: VISUAL_ATTEMPT_ROW_VERSION };
const fixtures = resolve(import.meta.dir, "../../../tests/fixtures/contracts/visual-decision");

test("replays settled members into distinct verified attempts, including decline and failed render", async () => {
  const root = join(import.meta.dir, `.visual-attempt-${randomUUID()}`);
  await mkdir(root);
  try {
    const cases = [
      { file: "none-the-gate-refused.json", override: { none_reason: "model_declined" }, state: "absent", decision: "none", reason: "model_declined" },
      { file: "chart-render-failed.json", override: {}, state: "render_failed", decision: "visual", reason: null },
      { file: "none-the-gate-refused.json", override: { none_reason: "model_declined", decided_at: "2026-08-21T06:15:20Z" }, state: "absent", decision: "none", reason: "model_declined" },
    ] as const;
    const ids: string[] = [];
    for (const [index, example] of cases.entries()) {
      const fixture = await Bun.file(join(fixtures, example.file)).json();
      const memberPath = join(root, `visual-${index}.json`);
      await writeFile(memberPath, JSON.stringify({ ...fixture, ...example.override }));
      const visual = VisualDecisionSchema.parse(await readRequiredDigestMember(memberPath));
      const visualId = createHash("sha256").update(["visual-id-v1", visual.item_id, visual.url_key, visual.decided_at].join("\0")).digest("hex");
      const healthPath = join(root, `health-${index}.json`);
      await writeFile(healthPath, JSON.stringify({
        date, run_id: writer.run_id, item_id: visual.item_id, url_key: visual.url_key,
        canonical_url: "https://example.test/article", source_id: "feed-a", vertical: null,
        stage: "publish", outcome: "ok", machine_shard: 0, machine_job: "work",
        visual_id: visualId, elements_found: 12, element_class: "chartable", span_integrity: true,
      }));
      const health = ItemHealthRowSchema.parse(await readRequiredDigestMember(healthPath));
      const result = await recordDigestVisualAttempt({ date, writer, visual, health, stateRoot: root, registration, ledgerSettings });
      expect(result.status).toBe("written");
      if (result.status !== "written") throw new Error("attempt not written");
      const receipt = result.files[0]!;
      const checked = await verifyPrivateRawFile(
        await readFile(join(root, ...receipt.path.split("/"))), receipt.file_id, registration, date, contract,
      );
      expect(checked.receipt).toEqual(receipt);
      expect(checked.envelope.identity).toEqual({
        ...writer, pipeline_name: null, task_name: null, producer: `idhazh.telemetry.visual_attempts:${visualId}`,
      });
      expect(checked.rows[0]!.row).toMatchObject({
        visual_id: visualId, decision: example.decision, state: example.state,
        none_reason: example.reason, potential_primary: "chartable", elements_found: 12,
      });
      ids.push(checked.envelope.unit_id);
      if (index === 0) {
        const paused = await recordDigestVisualAttempt({
          date, writer, visual, health, stateRoot: root,
          registration: { ...registration, lifecycle_status: "paused" }, ledgerSettings,
        });
        expect(paused.status).toBe("skipped");
        expect(paused.files).toEqual([]);
      }
    }
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[0]).not.toBe(ids[2]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
