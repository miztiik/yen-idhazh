/** Emit traced scorer events without logging any request text or private binding. */
import { createCloudEvent } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { z } from "zod";
import { VERSION } from "./declare-faithfulness-api";

const Data = z.strictObject({
  version: z.literal(VERSION),
  outcome: z.enum(["ready", "completed", "refused", "failed", "unavailable"]),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional(),
});

export function writeFaithfulnessEvent(
  type: "faithfulness-scorer.lifecycle" | "faithfulness-scorer.request",
  context: OperationMetadata,
  data: Omit<z.input<typeof Data>, "version">,
) {
  const event = createCloudEvent({
    source: "/services/faithfulness-scorer", type, context, data: { version: VERSION, ...data },
    parseData: value => Data.parse(value),
  });
  console.error(JSON.stringify(event));
}
