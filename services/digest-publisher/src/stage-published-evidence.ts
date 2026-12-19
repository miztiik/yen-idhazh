/** Which admitted fresh URLs may become immutable published-ledger evidence? */
import { join } from "node:path";
import { recordPublishedRows } from "../../../backend/digest-publication/src/record-published-rows";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";

type Input = Parameters<typeof recordPublishedRows>[0];

export async function stagePublishedEvidence(input: {
  snapshot: PublisherBaseSnapshot;
  assembly: Input["assembly"];
  workers: Input["workers"];
  registration: Input["registration"];
  settings: Input["settings"];
  writer: Input["writer"];
  signal: AbortSignal;
}) {
  const { snapshot, signal } = input;
  signal.throwIfAborted();
  const result = await recordPublishedRows({
    assembly: input.assembly, workers: input.workers, registration: input.registration,
    settings: input.settings, writer: input.writer, stateRoot: join(snapshot.outputRoot, "state"),
  });
  signal.throwIfAborted();
  const paths = result.files.map(file => `state/${file.path}`);
  const base = await snapshot.readNamed(paths);
  if (paths.some(path => base.get(path) !== null)) throw new Error("Published evidence already exists in the base");
  const writes: PublisherWrite[] = paths.map(path => ({ kind: "add", path, sourcePath: path }));
  return {
    baseCommit: snapshot.baseCommit,
    writes,
    permissions: { add: paths, replace: [], delete: [] },
  };
}
