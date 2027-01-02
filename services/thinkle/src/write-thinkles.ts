/** What joke does the model write about one headline? */
import { z } from "zod";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ReplyRefused, type ThinkleDraft, type WriteThinklesRequest } from "./declare-thinkle-contracts";
import type { Generate, ThinkleRequest } from "./generate-thinkle-reply";

/** Text the grammar bounds loosely, so a long line is refused later rather than cut mid-word. */
const bounded = (maxLength: number) => ({ type: "string", maxLength });

// The keys say whose line is whose, so the prompt need not. The title comes last, so naming it does not steer the joke.
function replySchema(limits: ThinkleSettings["limits"]): Record<string, unknown> {
  const properties = {
    thinkler: bounded(limits.a * 2), thinkleton: bounded(limits.b * 2), title: bounded(limits.title * 2),
  };
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}

const line = z.string().trim().min(1);
const Reply = z.strictObject({ thinkler: line, thinkleton: line, title: line });

export function writeRequest(request: WriteThinklesRequest, system: string, settings: ThinkleSettings): ThinkleRequest {
  const { item, real_names, reasoning } = request;
  const rewrite = real_names.length === 0 ? ""
    : `\n\n${settings.rewrite_note}\n${untrustedBlock(real_names.join(", "))}`;
  const call = settings.calls.write;
  return {
    system, user: `${untrustedBlock(item.title.replace(/\s+/gu, " "))}${rewrite}`, name: "thinkle_draft",
    schema: replySchema(settings.limits), call: reasoning ? call : { ...call, thinking_tokens: 0 },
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
  const { thinkler, thinkleton, title } = parsed.data;
  return { item_id: item.item_id, title, a: thinkler, b: thinkleton };
}
