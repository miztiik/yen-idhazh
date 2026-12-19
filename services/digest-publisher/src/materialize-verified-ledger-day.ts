/** Which compact and raw ledger files on one verified base can hold a UTC day? */
import { join } from "node:path";
import { DateStampSchema, FileIdNameSchema } from "@idhazh/common-contracts";
import { buildCompactPath, buildRawDayPath, toRelativePath } from "../../../packages/ledger-file-writer/src/ledger-paths";
import type { ReadLedgerFile } from "../../../packages/ledger-file-writer/src/read-parquet";
import { readLedgerDay } from "../../../packages/ledger-file-writer/src/read-period";
import type { NamedDayInput } from "../../../packages/ledger-file-writer/src/read-period";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

const periods = ["yearly", "monthly", "daily"] as const;

export async function materializeVerifiedLedgerDay<T extends object>(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
  ledger: NamedDayInput<T>["ledger"];
  prefix: readonly string[];
  contract: NamedDayInput<T>["contract"];
  /** Filing-order settlement compares tiers instead of choosing the highest one. */
  allCompactTiers?: boolean;
}) {
  const date = DateStampSchema.parse(input.date);
  const clock = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(clock.valueOf()) || clock.toISOString().slice(0, 10) !== date || date.startsWith("0000")) {
    throw new Error(`${input.ledger} history requires a real UTC day`);
  }
  const { snapshot, ledger, prefix, contract } = input;
  const stateRoot = join(snapshot.repositoryRoot, "state");
  const relative = (path: string) => toRelativePath(snapshot.repositoryRoot, path);
  const compactRoot = `state/compact/${prefix.join("/")}`;
  const raw = relative(buildRawDayPath(stateRoot, prefix, date));
  const covers = { yearly: date.slice(0, 4), monthly: date.slice(0, 7), daily: date };
  const compactFiles = periods.flatMap(period => {
    const parquet = relative(buildCompactPath(stateRoot, prefix, { period, covers: covers[period] }));
    return [parquet, `${parquet.slice(0, -".parquet".length)}.json`];
  });
  const indexes = periods.map(period => [period, `${compactRoot}/index/${period}.json`] as const);
  const entries = await snapshot.listDayEntries(raw);
  const rawPaths = entries.map(entry => {
    if (entry.mode !== "100644" || entry.type !== "blob"
      || !FileIdNameSchema.safeParse(entry.path.slice(raw.length + 1)).success) {
      throw new Error(`${ledger} raw day contains an invalid member`);
    }
    return entry.path;
  }).sort();
  const found = await snapshot.materializeNamed([...indexes.map(([, path]) => path), ...compactFiles, ...rawPaths]);
  const presentIndexes = indexes.filter(([, path]) => found.get(path) !== null).length;
  if (!input.allCompactTiers && presentIndexes !== 0 && presentIndexes !== periods.length) {
    throw new Error(`${ledger} compact indexes are incomplete`);
  }
  const local = (path: string) => join(snapshot.inputRoot, ...path.split("/"));
  const compact: ReadLedgerFile<T>[] = [];
  const compactSources = input.allCompactTiers ? indexes.map(index => [index]) : [indexes];
  for (const source of compactSources) {
    const compactDay = await readLedgerDay<T>({
      ledger, day: date, contract,
      indexes: Object.fromEntries(source.map(([period, path]) => [period, local(path)])),
    });
    const expired = input.allCompactTiers && compactDay.notices.includes("period-expired");
    if (compactDay.status === "lost" || (compactDay.status === "missing" && compactDay.tier !== null && !expired)) {
      throw new Error(`${ledger} compact evidence is incomplete`);
    }
    compact.push(...compactDay.files);
  }
  const rawDay = await readLedgerDay<T>({ ledger, day: date, contract, rawFiles: rawPaths.map(local) });
  if (rawDay.status === "lost" || rawDay.status === "missing") {
    throw new Error(`${ledger} raw evidence is incomplete`);
  }
  return { baseCommit: snapshot.baseCommit, compact, raw: rawDay.files, rawPaths };
}
