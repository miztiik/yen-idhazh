/** Which lines may a process that hosts the story services pass on as their events? */
import { EncoderEventSchema } from "../../text-encoder/src/create-encoder-event";
import type { EncoderEvent } from "../../text-encoder/src/create-encoder-event";
import { TopStoriesDiagnosticEventSchema } from "../../top-stories/src/create-top-stories-event";
import type { TopStoriesDiagnosticEvent } from "../../top-stories/src/create-top-stories-event";
import { ClusterEventSchema } from "./emit-cluster-event";
import type { ClusterEvent } from "./emit-cluster-event";

export type StoryServiceEvent = EncoderEvent | TopStoriesDiagnosticEvent | ClusterEvent;

export function readStoryServiceEvent(raw: unknown): StoryServiceEvent | undefined {
  return EncoderEventSchema.safeParse(raw).data
    ?? TopStoriesDiagnosticEventSchema.safeParse(raw).data
    ?? ClusterEventSchema.safeParse(raw).data;
}
