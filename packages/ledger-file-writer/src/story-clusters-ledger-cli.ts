/** Execute fail-closed story-clusters ledger reads and writes over JSON stdin/stdout. */
import type { StoryClustersRollup } from "@idhazh/common-contracts";
import { z } from "zod";
import {
  acceptedStoryClusterDays,
  readAcceptedStoryClusters,
  recordStoryClustersObservation,
} from "./story-clusters-ledger";

const RequestSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("accepted-days"),
    throughDay: z.string(),
    configDir: z.string(),
  }),
  z.strictObject({
    command: z.literal("read-accepted"),
    stateDir: z.string(),
    throughDay: z.string(),
    configDir: z.string(),
  }),
  z.strictObject({
    command: z.literal("record"),
    stateDir: z.string(),
    configDir: z.string(),
    day: z.unknown(),
    digestJson: z.string(),
    candidate: z.unknown(),
    previous: z.unknown().nullable(),
    recipeSha256: z.string(),
    identity: z.unknown(),
    maxLifecycleEntries: z.number(),
    completedItemIds: z.array(z.string()),
    rollup: z.unknown().nullable().optional(),
    observedAtUtc: z.string().optional(),
    reuseDraft: z.boolean().optional(),
  }),
]);

async function main(): Promise<void> {
  try {
    const raw = JSON.parse(await Bun.stdin.text()) as unknown;
    const request = RequestSchema.parse(raw);
    if (request.command === "accepted-days") {
      const days = await acceptedStoryClusterDays(request.throughDay, request.configDir);
      process.stdout.write(`${JSON.stringify({ status: "ok", days })}\n`);
      return;
    }
    if (request.command === "read-accepted") {
      const row = await readAcceptedStoryClusters(request.stateDir, request.throughDay, request.configDir);
      process.stdout.write(`${JSON.stringify({ status: "ok", row })}\n`);
      return;
    }
    const result = await recordStoryClustersObservation({
      stateDir: request.stateDir,
      configDir: request.configDir,
      day: request.day as Parameters<typeof recordStoryClustersObservation>[0]["day"],
      digestJson: request.digestJson,
      candidate: request.candidate as Parameters<typeof recordStoryClustersObservation>[0]["candidate"],
      previous: request.previous as Parameters<typeof recordStoryClustersObservation>[0]["previous"],
      recipeSha256: request.recipeSha256,
      identity: request.identity as Parameters<typeof recordStoryClustersObservation>[0]["identity"],
      maxLifecycleEntries: request.maxLifecycleEntries,
      completedItemIds: request.completedItemIds,
      rollup: (request.rollup ?? null) as StoryClustersRollup | null,
      ...(request.observedAtUtc === undefined ? {} : { observedAtUtc: request.observedAtUtc }),
      ...(request.reuseDraft === undefined ? {} : { reuseDraft: request.reuseDraft }),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "story-clusters ledger operation failed";
    process.stdout.write(`${JSON.stringify({ status: "error", message })}\n`);
  }
}

if (import.meta.main) {
  await main();
}
