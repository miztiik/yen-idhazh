/** How is a candidate bound to the story projection of its fetched base? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { assembleDigestDay } from "../../../backend/digest-publication/src/assemble-digest-day";
import {
  publishDigestDay, type PublishDigestDayInput,
} from "../../../backend/digest-publication/src/publish-digest-day";
import { readPublishedUrlKeys } from "../../cluster-stories/src/settle-story-clusters-candidate";
import { readVerifiedStoryDraft, readVerifiedStoryHistory } from "./prepare-verified-story-draft";
import { requestOwnedStoryDay } from "./request-owned-story-day";
import { readPublisherDayBase } from "./read-publisher-day-base";

type StoryRequest = Parameters<typeof requestOwnedStoryDay>[0];
type Candidate = Omit<PublishDigestDayInput, "assembly"> & {
  assembly: Omit<PublishDigestDayInput["assembly"], "projectedStoryFields" | "leads">;
};
type VerifiedBase = Pick<PublishDigestDayInput["base"], "day" | "fragments" | "manifest" | "publishedUrlKeys">;

function assertProducerOwnedFields(candidate: Candidate) {
  if (Object.hasOwn(candidate.assembly, "projectedStoryFields")
    || Object.hasOwn(candidate.assembly, "leads")
    || Object.hasOwn(candidate.assembly, "embeddings")) {
    throw new Error("Story projection and embeddings are owned by the producer");
  }
}

/** Compare the entire named base before deciding whether a story request is needed. */
export function inspectVerifiedDigestCandidate(candidate: Candidate, verified: VerifiedBase) {
  assertProducerOwnedFields(candidate);
  if (!isDeepStrictEqual(candidate.base.day, verified.day)
    || !isDeepStrictEqual(candidate.base.fragments, verified.fragments)
    || !isDeepStrictEqual(candidate.base.manifest, verified.manifest)
    || !isDeepStrictEqual(candidate.base.publishedUrlKeys, verified.publishedUrlKeys)) {
    throw new Error("Candidate input differs from its verified story snapshot");
  }
  const previous = candidate.base.day === null ? null : DigestDaySchema.parse(candidate.base.day);
  if (previous?.runs.some(run => run.run_id === null)) return { kind: "legacy" as const };
  const draft = assembleDigestDay({
    ...candidate.assembly,
    workers: candidate.admission.workers,
    existingDay: candidate.base.day,
    acceptedFragments: candidate.base.fragments,
    publishedUrlKeys: candidate.base.publishedUrlKeys,
  });
  return draft.changed ? { kind: "changed" as const, draft } : { kind: "unchanged" as const };
}

export async function publishVerifiedDigestDay(input: {
  candidate: Candidate;
  snapshot: StoryRequest["snapshot"];
  history: StoryRequest["history"];
  story: Omit<StoryRequest, "snapshot" | "history"> | null;
}) {
  const { candidate } = input;
  candidate.signal.throwIfAborted();
  assertProducerOwnedFields(candidate);
  const held = readVerifiedStoryHistory(input);
  const date = candidate.admission.workers.selection.date;
  if (held.history.date !== date) throw new Error("Story history belongs to another edition");
  const configRoot = join(held.root, "config");
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8")));
  const registration = catalog.require("digest-fragments");
  if (registration.grain !== "tree") throw new Error("Digest fragments registration is invalid");
  const [base, publishedKeys] = await Promise.all([
    readPublisherDayBase({
      snapshot: input.snapshot, date, digestRoot: "frontend/public/digest",
      fragmentsRoot: `state/${registration.prefix}`,
    }),
    readPublishedUrlKeys(
      join(held.root, ...held.history.baseDir.split("/"), "state"), date,
      held.history.publishedWindowDays, configRoot,
    ),
  ]);
  const inspected = inspectVerifiedDigestCandidate(candidate, { ...base, publishedUrlKeys: publishedKeys });
  if (inspected.kind !== "changed") {
    return { candidate: await publishDigestDay(candidate), story: null };
  }
  if (input.story === null) throw new Error("A verified story draft and owned listener are required");
  const storyInput = { ...input.story, snapshot: input.snapshot, history: input.history };
  const verifiedDraft = readVerifiedStoryDraft(storyInput);
  if (!isDeepStrictEqual(inspected.draft, verifiedDraft.draft)) {
    throw new Error("Candidate input differs from its verified story snapshot");
  }
  candidate.signal.throwIfAborted();
  const story = await requestOwnedStoryDay(storyInput);
  candidate.signal.throwIfAborted();
  const result = await publishDigestDay({
    ...candidate,
    assembly: {
      ...candidate.assembly,
      projectedStoryFields: story.projectedStoryFields,
      leads: story.leads,
    },
    manifestRecord: { ...candidate.manifestRecord, same_story_floor_applied: story.sameStoryFloorApplied },
  });
  return { candidate: result, story };
}
