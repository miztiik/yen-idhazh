/** How does the topic job load and publish state snapshots through persist-state? */
import {
  LoadStateSnapshotResultSchema, PublishStateSnapshotResultSchema,
  type LoadStateSnapshotResult, type SnapshotManifest,
} from "@idhazh/persist-state/contracts";
import { LOAD_STATE_SNAPSHOT_PATH, PUBLISH_STATE_SNAPSHOT_PATH } from "@idhazh/persist-state/paths";
import type { StoreCall } from "./post-store-operation";

export type StateClient = {
  /** With `directory`, downloads more cold months from its own base into it. */
  load: (request: {
    allow_empty_start: boolean; cold_months?: string[]; directory?: string;
  }) => Promise<LoadStateSnapshotResult>;
  publish: (directory: string, head: string | null) => Promise<SnapshotManifest>;
};

export function createStateClient(call: StoreCall): StateClient {
  return {
    load: request => call(LOAD_STATE_SNAPSHOT_PATH, request, LoadStateSnapshotResultSchema),
    publish: async (directory, head) =>
      (await call(PUBLISH_STATE_SNAPSHOT_PATH, { directory, head }, PublishStateSnapshotResultSchema)).manifest,
  };
}
