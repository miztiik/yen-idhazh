/** Does the owned caller observe its child's terminal file or stop at the original deadline? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIGEST_PUBLISH_VERSION, PublishDigestRefusalSchema } from "../src/declare-publisher-contracts";
import { recordPublisherReply, waitForPublisherReply } from "../src/record-publisher-reply";

test("reconciles the terminal reply written after the HTTP reply was lost", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digest-publisher-reply-"));
  const signal = AbortSignal.timeout(5_000);
  try {
    const refusal = PublishDigestRefusalSchema.parse({
      version: DIGEST_PUBLISH_VERSION, status: "refused", code: "UNCONFIRMED", candidate_commit: "a".repeat(40),
    });
    const waiting = waitForPublisherReply(directory, 4096, signal);
    await Promise.all([
      recordPublisherReply(directory, Buffer.from(JSON.stringify(refusal))),
      expect(waiting).resolves.toEqual(refusal),
    ]);
    await expect(waitForPublisherReply(directory, 4096, signal)).resolves.toEqual(refusal);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 15_000);

test("does not manufacture a publication result if the owner closes before one exists", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digest-publisher-reply-"));
  const controller = new AbortController();
  try {
    const waiting = waitForPublisherReply(directory, 4096, controller.signal);
    controller.abort(new Error("owner closed"));
    await expect(waiting).rejects.toThrow("owner closed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 15_000);
