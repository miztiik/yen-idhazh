/** Which compact and raw Top stories evidence belongs to this exact base day? */
import { join } from "node:path";
import { DateStampSchema, FileIdNameSchema } from "@idhazh/common-contracts";
import { readLedgerDay } from "../../../packages/ledger-file-writer/src/read-period";
import {
  HistoricalSelectedTopStoryRowSchema, InitialSelectedTopStoryRowSchema,
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema,
} from "../../../backend/digest-publication/src/top-stories-ledger-rows";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

const periods = ["yearly", "monthly", "daily"] as const;
const contracts = {
  "selected-top-stories": [
    { schema: SelectedTopStoryRowSchema, schemaVersion: SELECTED_TOP_STORY_ROW_VERSION },
    { schema: HistoricalSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
    { schema: InitialSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
  ],
  "selection-runs": [{ schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION }],
};
type Ledger = keyof typeof contracts;

export async function materializeTopStoriesHistory(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
  ledger: Ledger;
}) {
  const date = DateStampSchema.parse(input.date);
  const clock = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(clock.valueOf()) || clock.toISOString().slice(0, 10) !== date || date.startsWith("0000")) {
    throw new Error("Top stories history requires a real UTC day");
  }
  const { snapshot, ledger } = input;
  const compact = `state/compact/top-stories/${ledger}`;
  const raw = `state/raw/top-stories/${ledger}/${date.replaceAll("-", "/")}`;
  const [year, month, day] = date.split("-");
  const stems = [
    `${compact}/yearly/${year}/${year}`,
    `${compact}/monthly/${year}/${month}`,
    `${compact}/daily/${year}/${month}/${day}`,
  ];
  const indexes = Object.fromEntries(periods.map(period => [
    period, `${compact}/index/${period}.json`,
  ])) as Record<(typeof periods)[number], string>;
  const entries = await snapshot.listDayEntries(raw);
  const rawPaths = entries.map(entry => {
    const name = entry.path.slice(raw.length + 1);
    if (entry.mode !== "100644" || entry.type !== "blob" || !FileIdNameSchema.safeParse(name).success) {
      throw new Error("Top stories raw day contains an invalid member");
    }
    return entry.path;
  }).sort();
  const paths = [...Object.values(indexes), ...stems.flatMap(stem => [`${stem}.parquet`, `${stem}.json`]), ...rawPaths];
  const found = await snapshot.materializeNamed(paths);
  const presentIndexes = Object.values(indexes).filter(path => found.get(path) !== null).length;
  if (presentIndexes !== 0 && presentIndexes !== periods.length) {
    throw new Error("Top stories compact indexes are incomplete");
  }
  const local = (path: string) => join(snapshot.inputRoot, ...path.split("/"));
  const schema = contracts[ledger];
  const compactDay = await readLedgerDay<object>({
    ledger, day: date, contract: schema,
    indexes: Object.fromEntries(Object.entries(indexes).map(([period, path]) => [period, local(path)])),
  });
  if (compactDay.status === "lost" || compactDay.status === "missing" && compactDay.tier !== null) {
    throw new Error("Top stories compact evidence is incomplete");
  }
  const rawDay = await readLedgerDay<object>({
    ledger, day: date, contract: schema, rawFiles: rawPaths.map(local),
  });
  if (rawDay.status === "lost" || rawDay.status === "missing") {
    throw new Error("Top stories raw evidence is incomplete");
  }
  return { baseCommit: snapshot.baseCommit, compact: compactDay.files, raw: rawDay.files, rawPaths };
}
