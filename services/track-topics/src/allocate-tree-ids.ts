/** Which lasting ID does a new event, topic, unplaced story cluster or tree change get? */
import type { TreeChange } from "@idhazh/common-contracts";
import { createUuidV5 } from "@idhazh/ledger-file-writer";

// A protocol constant: changing it would give every new node another ID on a retry.
export const TREE_ID_NAMESPACE = "7a1d2c4e-9b3f-5e8a-b6c1-4f0d9a2e8c35";

/** The cluster of a story the story-cluster service never placed. */
export const idOfUnplacedCluster = (urlKey: string) => createUuidV5(TREE_ID_NAMESPACE, urlKey);

// The base snapshot makes a retry from the same base mint the same IDs, and stops a later split reviving a merged one.
export const idOfNewEvent = (founderClusterId: string, baseSnapshotId: string | null) =>
  createUuidV5(TREE_ID_NAMESPACE, `event${founderClusterId}${baseSnapshotId ?? ""}`);

export const idOfNewTopic = (founderEventId: string, baseSnapshotId: string | null) =>
  createUuidV5(TREE_ID_NAMESPACE, `topic${founderEventId}${baseSnapshotId ?? ""}`);

export function idOfChange(
  baseSnapshotId: string | null,
  change: Pick<TreeChange, "op" | "level" | "subject_id" | "from_ids" | "to_ids">,
) {
  const { op, level, subject_id, from_ids, to_ids } = change;
  return createUuidV5(TREE_ID_NAMESPACE,
    `change${JSON.stringify([baseSnapshotId, op, level, subject_id, from_ids, to_ids])}`);
}
