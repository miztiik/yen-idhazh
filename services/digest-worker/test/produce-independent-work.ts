/** Execute a serialized Work launch and Record with recorded service responses. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { DigestRecordLaunchSchema, DigestShardLaunchSchema } from "../scripts/declare-digest-shard-launch";
import { createDigestModelExchange } from "../src/digest-model-exchange";
import { recordDigestShard } from "../src/record-digest-shard";
import { runDigestShard } from "../src/run-digest-shard";
import { requireObservedDigestPlan } from "../src/admit-digest-serving";
import { recordedDigestServing } from "./recorded-digest-serving";

const Launch = z.strictObject({
  work: DigestShardLaunchSchema,
  record: DigestRecordLaunchSchema,
  interruptOn: z.string().optional(),
});

const input = Launch.parse(JSON.parse(await readFile(z.string().parse(Bun.argv[2]), "utf8")));
const plan = requireObservedDigestPlan(input.work.plan!);
const options = { observation: plan.controls.model_observation };
const { taxonomy } = await createDigestModelExchange(input.work.root, await recordedDigestServing(input.work.root, undefined, options));
const classification = {
  article_kind: taxonomy.article_kinds[0]!.id,
  sentiment: taxonomy.sentiments[0]!.id,
  stances: Object.fromEntries(taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
};
const controller = new AbortController();
const interrupted = new Error("Recorded Work interruption");
let outcome = "success";
try {
  await runDigestShard({
    ...input.work, signal: controller.signal, searchBinding: null,
    textAnalysisTransport: async () => Response.json({
      features: [
        { feature: "entities", status: "complete", data: { mentions: [] } },
        { feature: "sentences", status: "complete", data: { sentences: [] } },
      ],
    }),
    serving: await recordedDigestServing(input.work.root, async (url, payload) => {
      if (url.endsWith("/apply-template")) {
        const messages = z.array(z.object({ role: z.string(), content: z.string() })).parse(payload.messages);
        return { prompt: messages.map(message => `<|im_start|>${message.role}\n${message.content}<|im_sep|>`)
          .join("") + "<|im_start|>assistant" };
      }
      if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
      if (input.interruptOn !== undefined && JSON.stringify(payload).includes(input.interruptOn)) controller.abort(interrupted);
      controller.signal.throwIfAborted();
      return {
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          title: `Researchers measure energy use in district ${input.work.shard}`,
          summary: "Researchers reported that electricity use fell, while noting that weather and occupancy could change the result.",
          classification,
        }) } }],
        usage: { prompt_tokens: 90, completion_tokens: 42 },
        timings: { prompt_ms: 1, predicted_ms: 2, cache_n: 18 },
      };
    }, options),
  });
} catch (error) {
  if (!controller.signal.aborted || controller.signal.reason !== interrupted) throw error;
  outcome = "failure";
}
const record = await recordDigestShard(input.record);
await Bun.write(join(input.work.performanceDirectory, "oracle-outcome.json"), JSON.stringify({
  outcome, items_recorded: record.items_recorded,
}));
