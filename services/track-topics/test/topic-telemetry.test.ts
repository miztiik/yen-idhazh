import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { measureTopicStage, readReceipts } from "../src/measure-topic-stage";

const root = join(import.meta.dir, "../../..");

// The machine listener reads /proc, so only a Linux runner can measure.
test.skipIf(process.platform !== "linux")("stages share one fingerprint and pass their exit codes through", async () => {
  const directory = `backend/var/track-topics/test-telemetry-${randomUUID()}`;
  const stage = (name: string, script: string) => measureTopicStage({
    root, directory, stage: name, runId: "1", attempt: 1, revision: "0".repeat(40),
    signal: new AbortController().signal, command: [process.execPath, "-e", script],
  });
  try {
    expect(await stage("build", "")).toBe(0);
    expect(await stage("describe", "process.exit(3)")).toBe(3);
    const receipts = await readReceipts(join(root, directory, "receipts.json"));
    expect(receipts!.host_unit_id).not.toBeNull();
    expect(receipts!.files.map(file => file.path.split("/")[1]))
      .toEqual(["host-fingerprint", "task-performance", "task-performance"]);
  } finally {
    await rm(join(root, directory), { recursive: true, force: true });
  }
});
