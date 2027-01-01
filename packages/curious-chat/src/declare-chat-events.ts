/** Which events does asking the digest record? They stay in the tab's memory and its console; nothing sends them. */
import { createCloudEvent } from "@idhazh/common-contracts/create-cloud-event";
import { createChildContext, createRootContext } from "@idhazh/common-contracts/create-operation-context";
import { z } from "zod";
import { ExportedModelSchema, ExportedTurnSchema, LoadAttemptSchema } from "./declare-chat-export";
import {
  CandidateSchema, FollowUpStageSchema, MetricsSchema, OUTCOMES, QueryStageSchema, SentenceSchema,
} from "./declare-turn-trace";

export const CHAT_EVENT_SOURCE = "/packages/curious-chat";
export const CHAT_EVENT_DATA = {
  "curious-chat.model.loaded": ExportedModelSchema,
  "curious-chat.model.rejected": LoadAttemptSchema,
  "curious-chat.helpers.loaded": z.strictObject({
    reranker: z.string(), verifier: z.string(), threads: z.int().positive(),
  }),
  "curious-chat.helpers.failed": z.strictObject({ reason: z.string() }),
  "curious-chat.query.rewritten": QueryStageSchema,
  "curious-chat.stories.reranked": z.strictObject({ candidates: z.array(CandidateSchema) }),
  "curious-chat.stories.selected": ExportedTurnSchema.pick({ question: true, kind: true, window: true, stories: true }),
  "curious-chat.answer.verified": z.strictObject({ outcome: z.enum(OUTCOMES), sentences: z.array(SentenceSchema) }),
  "curious-chat.answer.completed": ExportedTurnSchema,
  "curious-chat.answer.failed": ExportedTurnSchema,
  "curious-chat.turn.scored": MetricsSchema,
  "curious-chat.questions.suggested": FollowUpStageSchema,
  "curious-chat.feedback.recorded": ExportedTurnSchema,
} as const;
export type ChatEventType = keyof typeof CHAT_EVENT_DATA;
export type ChatEventData<T extends ChatEventType> = z.infer<(typeof CHAT_EVENT_DATA)[T]>;

/** A recorder for one page visit: each event is a child of the visit's operation context. */
export function createChatRecorder(keep: (event: unknown) => void) {
  const visit = createRootContext();
  return <T extends ChatEventType>(type: T, data: ChatEventData<T>) => {
    const event = createCloudEvent({
      source: CHAT_EVENT_SOURCE,
      type,
      context: createChildContext(visit),
      data,
      parseData: value => CHAT_EVENT_DATA[type].parse(value),
    });
    keep(event);
    return event;
  };
}
