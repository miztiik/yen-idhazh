/** How is a story-cluster receipt bound to one candidate and its fetched base? */
import { createHash } from "node:crypto";
import { lstat, mkdir, open, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { serializeDigestDay } from "../../../backend/digest-publication/src/serialize-digest-artifacts";
import {
  RecordStoryClustersRequest, RecordStoryClustersResult, SettledStoryClusterState,
} from "../../cluster-stories/src/declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "../../cluster-stories/src/declare-cluster-paths";
import type { OwnedClusterListener } from "../../cluster-stories/src/own-story-services";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";
import { readVerifiedStoryHistory } from "./prepare-verified-story-draft";
import type { VerifiedStoryHistory } from "./prepare-verified-story-draft";

type ClusterState = ReturnType<typeof SettledStoryClusterState.parse>;
type ClusterReceipt = ReturnType<typeof RecordStoryClustersResult.parse>;

async function readReceiptFile(root: string, path: string, maxBytes: number, control: PublisherBaseControl) {
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    checkControl(control);
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) {
      throw new Error("Story receipt must be a regular file inside its private state");
    }
  }
  const resolved = await realpath(current);
  const local = relative(root, resolved);
  if (!local || local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    throw new Error("Story receipt escaped its private state");
  }
  const file = await open(resolved, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error("Story receipt exceeds the file limit");
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      checkControl(control);
      const read = await file.read(bytes, length, bytes.length - length, length);
      if (read.bytesRead === 0) break;
      length += read.bytesRead;
    }
    if (length !== info.size) throw new Error("Story receipt changed while reading");
    return bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}

export async function stageStoryClustersEvidence(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  cluster: OwnedClusterListener;
  state: ClusterState | null;
  digestJson: string;
  writer: unknown;
  reuseDraft: boolean;
  control: PublisherBaseControl;
  maxFileBytes: number;
}) {
  const { snapshot, cluster, control } = input;
  checkControl(control);
  if (!Number.isSafeInteger(input.maxFileBytes) || input.maxFileBytes < 1) {
    throw new Error("Story receipt file limit is invalid");
  }
  const { history, configRoot } = readVerifiedStoryHistory(input);
  if (cluster.configDir !== await realpath(configRoot)) {
    throw new Error("Story recorder does not use this execution configuration");
  }
  const day = DigestDaySchema.parse(JSON.parse(input.digestJson));
  const writer = WriterIdentitySchema.parse(input.writer);
  if (day.date !== history.date || input.digestJson !== serializeDigestDay(day)) {
    throw new Error("Story receipt requires the canonical candidate for its history");
  }
  if (input.state === null) {
    return { baseCommit: snapshot.baseCommit, writes: [] as PublisherWrite[],
      permissions: { add: [] as string[], replace: [], delete: [] } };
  }
  const state = SettledStoryClusterState.parse(input.state);
  if (state.accepted_base !== snapshot.baseCommit
    || state.candidate.accepted_base !== snapshot.baseCommit
    || state.source_delivery !== state.candidate.source_delivery
    || !day.runs.some(run => run.run_id === state.source_delivery)
    || state.recipe_sha256 !== history.recipeSha256
    || state.recipe_sha256 !== cluster.expected.recipe_sha256) {
    throw new Error("Story receipt state differs from its candidate or base");
  }
  const stateDir = `${history.baseDir}/state`;
  const request = RecordStoryClustersRequest.parse({
    version: ASSEMBLE_STORY_DAY_VERSION, state_dir: stateDir,
    digest_json: input.digestJson, candidate: state.candidate, previous: state.previous,
    recipe_sha256: state.recipe_sha256, identity: writer,
    max_lifecycle_entries: state.max_lifecycle_entries,
    completed_item_ids: [...state.grouping_eligible_item_ids].sort(),
    rollup: state.rollup, reuse_draft: input.reuseDraft,
  });
  const response = RecordStoryClustersResult.parse(
    await cluster.recordStoryClusters(request, checkControl(control)),
  );
  return stageStoryClustersReceipt({
    snapshot, history: input.history, digestJson: input.digestJson,
    response, control, maxFileBytes: input.maxFileBytes,
  });
}

export async function stageStoryClustersReceipt(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  digestJson: string;
  response: ClusterReceipt;
  control: PublisherBaseControl;
  maxFileBytes: number;
}) {
  const { snapshot, control } = input;
  checkControl(control);
  if (!Number.isSafeInteger(input.maxFileBytes) || input.maxFileBytes < 1) {
    throw new Error("Story receipt file limit is invalid");
  }
  const { root, history } = readVerifiedStoryHistory(input);
  const day = DigestDaySchema.parse(JSON.parse(input.digestJson));
  if (day.date !== history.date || input.digestJson !== serializeDigestDay(day)) {
    throw new Error("Story receipt requires the canonical candidate for its history");
  }
  const stateDir = `${history.baseDir}/state`;
  const response = RecordStoryClustersResult.parse(input.response);
  if (response.status === "unchanged" || response.status === "skipped") {
    return { baseCommit: snapshot.baseCommit, writes: [] as PublisherWrite[],
      permissions: { add: [] as string[], replace: [], delete: [] } };
  }
  if (response.state_rel_path === null || response.sha256 === null) {
    throw new Error("Story receipt omitted its file identity");
  }
  const expectedPrefix = `raw/story-clusters/${day.date.replaceAll("-", "/")}/`;
  if (!response.state_rel_path.startsWith(expectedPrefix)) {
    throw new Error("Story receipt belongs to another day");
  }
  const destination = `state/${response.state_rel_path}`;
  if ((await snapshot.readNamed([destination])).get(destination) !== null) {
    throw new Error("Story receipt already exists in the base");
  }
  const stateRoot = await realpath(join(root, ...stateDir.split("/")));
  const bytes = await readReceiptFile(stateRoot, response.state_rel_path, input.maxFileBytes, control);
  if (createHash("sha256").update(bytes).digest("hex") !== response.sha256) {
    throw new Error("Story receipt bytes differ from the service response");
  }
  const target = join(snapshot.outputRoot, ...destination.split("/"));
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  checkControl(control);
  await writeFile(target, bytes, { flag: "wx", mode: 0o600, signal: control.signal });
  return {
    baseCommit: snapshot.baseCommit,
    writes: [{ kind: "add", path: destination, sourcePath: destination }] as PublisherWrite[],
    permissions: { add: [destination], replace: [], delete: [] },
  };
}
