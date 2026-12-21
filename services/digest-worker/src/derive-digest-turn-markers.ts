/** Read the turn envelope from the model's own template before using source text. */
import { createHash } from "node:crypto";
import { explainSurvivingTurnMarker } from "@idhazh/common-contracts/source-text";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { ActiveModelRuntime, ModelTransport } from "@idhazh/model-guardrails/model-runtime";

const SYSTEM = "You are a probe.";
const USER = "Answer with the one word this shape allows.";
const REPLY = "The earlier reply.";
const FOLLOW_UP = "Answer once more.";

export type DigestTurnMarkers = {
  systemOpening: string;
  userOpening: string;
  closing: string;
  replyOpening: string;
  thinkingOpening: string;
  systemPlacement: "own_turn" | "fold_into_first_user";
  systemJoiner: string;
  thinkingClose: string | null;
};

function position(text: string, value: string): number {
  const index = text.indexOf(value);
  if (index < 0 || text.indexOf(value, index + value.length) !== -1) {
    throw new Error("Model template did not render each probe turn exactly once");
  }
  return index;
}

function roleOpenings(system: string, user: string): boolean {
  let front = 0;
  while (front < Math.min(system.length, user.length) && system[front] === user[front]) front += 1;
  let back = 0;
  while (
    back < Math.min(system.length - front, user.length - front)
    && system[system.length - back - 1] === user[user.length - back - 1]
  ) back += 1;
  return system.slice(front, system.length - back) === "system"
    && user.slice(front, user.length - back) === "user";
}

export function digestTurnMarkersFromRenderings(input: {
  plain: string;
  thinking: string;
  history: string;
  thinkingClose: string | null;
}): DigestTurnMarkers {
  const userAt = position(input.history, USER);
  const replyAt = position(input.history, REPLY);
  const followAt = position(input.history, FOLLOW_UP);
  if (!(userAt < replyAt && replyAt < followAt)) {
    throw new Error("Model template reordered the probe turns");
  }
  const userOpening = input.history.slice(0, userAt);
  const seam = input.history.slice(replyAt + REPLY.length, followAt);
  if (!userOpening || !seam.endsWith(userOpening) || seam === userOpening) {
    throw new Error("Model template has an ambiguous turn boundary or conversation preamble");
  }
  const closing = seam.slice(0, -userOpening.length);
  const tail = input.history.slice(followAt + FOLLOW_UP.length);
  if (!tail.startsWith(closing) || tail === closing) {
    throw new Error("Model template has an ambiguous reply opening");
  }
  const replyOpening = tail.slice(closing.length);
  const systemAt = position(input.plain, SYSTEM);
  const plainUserAt = position(input.plain, USER);
  if (systemAt > plainUserAt || input.plain.slice(plainUserAt + USER.length) !== closing + replyOpening) {
    throw new Error("Model template changed the system or reply boundary");
  }
  const head = input.plain.slice(0, systemAt);
  const between = input.plain.slice(systemAt + SYSTEM.length, plainUserAt);
  let systemOpening: string;
  let systemPlacement: DigestTurnMarkers["systemPlacement"];
  let systemJoiner: string;
  if (between === closing + userOpening && roleOpenings(head, userOpening)) {
    systemOpening = head;
    systemPlacement = "own_turn";
    systemJoiner = "";
  } else if (
    head === userOpening && between
    && userOpening.indexOf("user") !== -1
    && userOpening.indexOf("user") === userOpening.lastIndexOf("user")
  ) {
    systemOpening = userOpening.replace("user", "system");
    systemPlacement = "fold_into_first_user";
    systemJoiner = between;
  } else {
    throw new Error("Model template cannot express the supported system and user roles");
  }
  const thinkingAt = position(input.thinking, USER);
  const thinkingTail = input.thinking.slice(thinkingAt + USER.length);
  if (!thinkingTail.startsWith(closing) || thinkingTail === closing) {
    throw new Error("Model template changed the closing marker when reasoning was requested");
  }
  const thinkingOpening = thinkingTail.slice(closing.length);
  for (const marker of [systemOpening, userOpening, closing, replyOpening, thinkingOpening]) {
    const reason = explainSurvivingTurnMarker(marker);
    if (reason !== null) throw new Error(`Model template marker is not removed by the source cleaner: ${reason}`);
  }
  return {
    systemOpening, userOpening, closing, replyOpening, thinkingOpening,
    systemPlacement, systemJoiner, thinkingClose: input.thinkingClose,
  };
}

export function digestTurnMarkersSha256(markers: DigestTurnMarkers): string {
  return createHash("sha256").update([
    markers.systemOpening,
    markers.userOpening,
    markers.closing,
    markers.replyOpening,
    markers.thinkingOpening,
    markers.systemPlacement,
    markers.systemJoiner,
    markers.thinkingClose ?? "",
  ].join("\n"), "utf8").digest("hex");
}

export async function deriveDigestTurnMarkers(input: {
  runtime: ActiveModelRuntime;
  thinkingClose: string | null;
  transport: ModelTransport;
  signal: AbortSignal;
}): Promise<DigestTurnMarkers> {
  const render = async (messages: { role: string; content: string }[], thinking: boolean) => {
    const result = await input.transport(
      `${input.runtime.baseUrl}/apply-template`,
      {
        messages,
        ...buildReasoningRequestFields({
          chatTemplateKwargs: input.runtime.chatTemplateKwargs,
          thinkingKwarg: input.runtime.thinkingKey ?? null,
          thinking,
        }),
      },
      input.runtime.timeoutMs,
      input.signal,
    );
    if (typeof result.prompt !== "string" || !result.prompt) {
      throw new Error("Model template returned no rendered prompt");
    }
    return result.prompt;
  };
  const turns = [{ role: "system", content: SYSTEM }, { role: "user", content: USER }];
  const plain = await render(turns, false);
  const thinking = input.runtime.thinkingKey == null ? plain : await render(turns, true);
  const history = await render([
    { role: "user", content: USER },
    { role: "assistant", content: REPLY },
    { role: "user", content: FOLLOW_UP },
  ], false);
  return digestTurnMarkersFromRenderings({ plain, thinking, history, thinkingClose: input.thinkingClose });
}
