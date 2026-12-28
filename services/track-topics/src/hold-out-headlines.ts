/** Which story clusters does the topic namer never read, so the judge can test a name on their headlines? */
import { createHash } from "node:crypto";
import type { Story } from "./declare-topic-contracts";

/** A cluster is known by its founding story, so a later copy of it moves nothing. */
export function clusterKey(stories: readonly Pick<Story, "story_id" | "date" | "published_at">[]): string {
  return [...stories].sort((a, b) => a.date.localeCompare(b.date)
    || (a.published_at ?? "").localeCompare(b.published_at ?? "") || a.story_id.localeCompare(b.story_id))[0]!.story_id;
}

/** A hash of the key alone, so a cluster stays held out under every run, fit and topic. */
export function isHeldOut(key: string, share: number): boolean {
  return createHash("sha256").update(`topic-name-audit|${key}`).digest().readUInt32BE(0) / 2 ** 32 < share;
}
