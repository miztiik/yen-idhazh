/** Retain the actual model call in the existing private capture format. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import type { DigestModelExchange, DigestModelReply } from "./digest-model-exchange";
import type { DigestTurnMarkers } from "./derive-digest-turn-markers";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";

const MessagesSchema = z.tuple([
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
]).or(z.tuple([
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  z.object({ role: z.literal("assistant"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
]));

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function callCost(call: "summary" | "label", reply: DigestModelReply) {
  return {
    kind: call === "summary" ? "summarize" : "visual_plan",
    prefill_ms: reply.prefill_ms,
    decode_ms: reply.decode_ms,
    input_tokens: reply.prompt_tokens,
    output_tokens: reply.completion_tokens,
    cached_tokens: reply.cached_tokens,
  };
}

export function renderDigestCapturePrompt(
  payload: Record<string, unknown>, markers: DigestTurnMarkers,
): string {
  const messages = MessagesSchema.parse(payload.messages);
  const [system, user] = messages;
  const conversation = markers.systemPlacement === "own_turn"
    ? markers.systemOpening + system.content + markers.closing
      + markers.userOpening + user.content + markers.closing
    : markers.userOpening + system.content + markers.systemJoiner + user.content + markers.closing;
  const continuation = messages.length === 4
    ? markers.userOpening.replace("user", "assistant") + messages[2].content + markers.closing
      + markers.userOpening + messages[3].content + markers.closing
    : "";
  return conversation + continuation + (markers.thinkingClose === null ? markers.replyOpening : markers.thinkingOpening);
}

export function createDigestCaptureWriter(input: {
  directory?: string;
  markers: DigestTurnMarkers;
  keepPrompt: boolean;
  keepReply: boolean;
  measurePrompt?: boolean;
}): NonNullable<DigestModelExchange["onModelCall"]> {
  return async ({ article, call, payload, reply }) => {
    const keepReply = input.directory !== undefined && input.keepReply && reply !== undefined;
    const keepPrompt = input.directory !== undefined && input.keepPrompt;
    if (!input.measurePrompt && !keepPrompt && !keepReply) return;
    const prompt = renderDigestCapturePrompt(payload, input.markers);
    const facts = { prompt_chars: Array.from(prompt).length, prompt_sha256: digest(prompt) };
    if (input.directory === undefined || (!keepPrompt && !keepReply)) return { ...facts, captured: false };
    const text = reply?.content ?? "";
    const record = {
      about: { canonical_url: article.canonical_url, source_id: article.source_id, title: article.title ?? "" },
      call,
      cost: reply === undefined ? null : callCost(call, reply),
      decode_split: null,
      finish_reason: reply?.finish_reason ?? "",
      item_id: article.item_id,
      prompt: keepPrompt ? prompt : null,
      ...facts,
      reply: keepReply ? text : null,
      reply_chars: Array.from(text).length,
      reply_sha256: digest(text),
    };
    try {
      await writeAtomically(join(input.directory, `${article.item_id}.${call}.json`),
        new TextEncoder().encode(serializeDigestWorkerJson(record)));
      return { ...facts, captured: true };
    } catch {
      console.error(JSON.stringify({ event: "digest_private_capture_unavailable", call }));
      return { ...facts, captured: false };
    }
  };
}
