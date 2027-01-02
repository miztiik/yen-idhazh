/** What exchange does the model write about one offer, set inside the invented world? */
import { z } from "zod";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { ThinkleExample } from "@idhazh/common-contracts/config-files/thinkle-examples";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ReplyRefused, type ThinkleDraft, type WriteThinklesRequest } from "./declare-thinkle-contracts";
import type { Generate, ThinkleRequest } from "./generate-thinkle-reply";

const EXAMPLE_SLOT = "{EXAMPLE}";

function showExample({ item, ...answer }: ThinkleExample): string {
  return `Item: ${item}\n${JSON.stringify(answer)}`;
}

export function buildWriterInstructions(world: string, write: string, example: ThinkleExample): string {
  if (!write.includes(EXAMPLE_SLOT)) throw new Error(`The writing prompt needs ${EXAMPLE_SLOT}`);
  return `${world.trim()}\n\n${write.trim().replace(EXAMPLE_SLOT, () => showExample(example))}`;
}

/** Text the grammar bounds loosely, so a long line is refused later rather than cut mid-word. */
const bounded = (maxLength: number) => ({ type: "string", maxLength });

// The model fills these in order: it translates names before it writes.
function replySchema(limits: ThinkleSettings["limits"]): Record<string, unknown> {
  const properties = {
    cast: {
      type: "array", maxItems: 12,
      items: {
        type: "object", additionalProperties: false, required: ["from", "to"],
        properties: { from: bounded(80), to: bounded(80) },
      },
    },
    folly: bounded(300),
    title: bounded(limits.title * 2),
    a: bounded(limits.a * 2),
    b: bounded(limits.b * 2),
    hidden: bounded(limits.hidden * 2),
  };
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

const Reply = z.strictObject({
  cast: z.array(z.strictObject({ from: z.string(), to: z.string() })),
  folly: z.string(),
  title: z.string().trim().min(1),
  a: z.string().trim().min(1),
  b: z.string().trim().min(1),
  hidden: z.string().trim(),
});

export function writeRequest(request: WriteThinklesRequest, system: string, settings: ThinkleSettings): ThinkleRequest {
  const { item, real_names, reasoning } = request;
  const oneLine = (text: string) => text.replace(/\s+/gu, " ");
  const facts = [
    `Headline: ${oneLine(item.title)}`, ...item.also.map(headline => `Also: ${oneLine(headline)}`),
    `Story: ${oneLine(item.story)}`,
  ].join("\n");
  const rewrite = real_names.length === 0 ? ""
    : `\n\n${settings.rewrite_note}\n${untrustedBlock(real_names.join(", "))}`;
  const call = settings.calls.write;
  return {
    system, user: `${untrustedBlock(facts)}${rewrite}`, name: "thinkle_draft", schema: replySchema(settings.limits),
    call: reasoning ? call : { ...call, thinking_tokens: 0 },
  };
}

export async function writeThinkle(input: {
  request: WriteThinklesRequest;
  system: string;
  settings: ThinkleSettings;
  generate: Generate;
  signal: AbortSignal;
}): Promise<ThinkleDraft> {
  const { item } = input.request;
  const reply = await input.generate({
    ...writeRequest(input.request, input.system, input.settings), signal: input.signal,
  });
  const parsed = Reply.safeParse(JSON.parse(reply));
  if (!parsed.success) throw new ReplyRefused("The draft reply has another shape");
  const { title, a, b, hidden } = parsed.data;
  return { item_id: item.item_id, title, a, b, hidden };
}
