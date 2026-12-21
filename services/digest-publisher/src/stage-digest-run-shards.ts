/** Stage only the changed manifest counts against the verified publication base. */
import { join } from "node:path";
import { runShardsContract } from "@idhazh/common-contracts";
import { recordDigestRunShards } from "../../../backend/digest-publication/src/record-digest-run-shards";
import { materializeVerifiedLedgerDay } from "./materialize-verified-ledger-day";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";

type Input = Parameters<typeof recordDigestRunShards>[0];

export async function stageDigestRunShards(input: Omit<Input, "stateRoot" | "previousFiles"> & {
  snapshot: PublisherBaseSnapshot;
  signal: AbortSignal;
}) {
  const { snapshot, manifest, registration, signal } = input;
  signal.throwIfAborted();
  if (registration.name !== "run-shards") throw new Error("Expected run-shards ledger registration");
  const history = await materializeVerifiedLedgerDay({
    snapshot, date: manifest.date, ledger: "run-shards", prefix: registration.prefix, contract: runShardsContract,
    allCompactTiers: true,
  });
  signal.throwIfAborted();
  const result = await recordDigestRunShards({
    ...input, stateRoot: join(snapshot.outputRoot, "state"),
    previousFiles: [...history.compact, ...history.raw],
  });
  signal.throwIfAborted();
  const paths = result.files.map(file => `state/${file.path}`);
  const base = await snapshot.readNamed(paths);
  if (paths.some(path => base.get(path) !== null)) throw new Error("Run-shards evidence already exists in the base");
  const writes: PublisherWrite[] = paths.map(path => ({ kind: "add", path, sourcePath: path }));
  return { baseCommit: snapshot.baseCommit, writes, permissions: { add: paths, replace: [], delete: [] } };
}
