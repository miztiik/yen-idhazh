/** Which who, what, where, when, why and how answers does one event's checked digest give? */
import type { ViewEvent } from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { EventDigest } from "./declare-topic-contracts";
import { clipText } from "./name-view-records";

const ANSWER_CHARS = 600;

/** A digest a check refused answers nothing. */
export function readEventAnswers(digest: EventDigest | null): ViewEvent["five_w1h"] {
  if (digest === null || digest.fallback) return [];
  const answers = [
    ["who", digest.who.join(", ")], ["what", digest.summary], ["where", digest.where], ["when", digest.when],
    ["why_how", digest.why_how],
  ] as const;
  return answers.flatMap(([ask, text]) => {
    const answer = clipText(text, ANSWER_CHARS);
    return answer ? [{ ask, text: answer }] : [];
  });
}
