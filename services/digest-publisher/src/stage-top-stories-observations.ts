/** How are candidate-bound Top stories rows settled and staged on one base? */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { persistLedger } from "../../../packages/ledger-file-writer/src/persist-ledger";
import { readLedgerFile } from "../../../packages/ledger-file-writer/src/read-ledger-file";
import type { LedgerRegistration, LedgerSettings } from "../../../packages/ledger-file-writer/src/ledger-types";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { projectTopStoriesObservations } from "../../../backend/digest-publication/src/project-top-stories-observations";
import { settleTopStoriesObservations } from "../../../backend/digest-publication/src/settle-top-stories-observations";
import {
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema,
} from "../../../backend/digest-publication/src/top-stories-ledger-rows";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";
import { materializeTopStoriesHistory } from "./materialize-top-stories-history";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";

export async function stageTopStoriesObservations(input: {
  snapshot: PublisherBaseSnapshot;
  digestJson: string;
  selection: unknown | null;
  policy: unknown;
  writer: unknown;
  settings: LedgerSettings;
  selectedRegistration: LedgerRegistration;
  runRegistration: LedgerRegistration;
  control: PublisherBaseControl;
  maxFileBytes: number;
}) {
  const { snapshot, control } = input;
  checkControl(control);
  if (!Number.isSafeInteger(input.maxFileBytes) || input.maxFileBytes < 1) {
    throw new Error("Top stories receipt file limit is invalid");
  }
  const writer = WriterIdentitySchema.parse(input.writer);
  const date = DigestDaySchema.parse(JSON.parse(input.digestJson)).date;
  const projected = projectTopStoriesObservations(input);
  const selectedHistory = projected.selected.length === 0 ? null
    : await materializeTopStoriesHistory({ snapshot, date, ledger: "selected-top-stories" });
  checkControl(control);
  const runHistory = projected.run === null ? null
    : await materializeTopStoriesHistory({ snapshot, date, ledger: "selection-runs" });
  const previous = settleTopStoriesObservations({
    date, runId: writer.run_id, projected,
    selectedFiles: selectedHistory ? [...selectedHistory.compact, ...selectedHistory.raw] : [],
    runFiles: runHistory ? [...runHistory.compact, ...runHistory.raw] : [],
  });
  const writes: PublisherWrite[] = [];
  async function stage(ledger: "selected-top-stories" | "selection-runs") {
    checkControl(control);
    const selected = ledger === "selected-top-stories";
    const rows = selected ? projected.selected : projected.run === null ? [] : [projected.run];
    if (rows.length === 0 || (selected ? previous.sameSelected : previous.sameRun)) return;
    const rowContract = selected
      ? { schema: SelectedTopStoryRowSchema, schemaVersion: SELECTED_TOP_STORY_ROW_VERSION }
      : { schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION };
    const result = await persistLedger<object>({
      ledger, rowContract, outputRoot: join(snapshot.outputRoot, "state"), writerContext: writer,
      registryEntry: selected ? input.selectedRegistration : input.runRegistration,
      ledgerSettings: input.settings, period: { tier: "raw", covers: date }, rows,
    });
    if (result.status === "skipped") throw new Error(`Top stories ledger is ${result.reason}`);
    if (result.status !== "written" || result.files.length !== 1) {
      throw new Error("Top stories writer did not return one receipt");
    }
    const receipt = result.files[0]!;
    const path = `state/${receipt.path}`;
    if ((await snapshot.readNamed([path])).get(path) !== null) {
      throw new Error("Top stories receipt already exists in the base");
    }
    const source = join(snapshot.outputRoot, ...path.split("/"));
    const info = await lstat(source);
    if (!info.isFile() || info.isSymbolicLink() || info.size > input.maxFileBytes) {
      throw new Error("Top stories receipt is not a bounded regular file");
    }
    checkControl(control);
    const file = await readLedgerFile<object>(source, ledger, rowContract);
    if (file.bytes !== info.size || file.envelope.file_id !== receipt.file_id
      || file.envelope.content_sha256 !== receipt.content_sha256 || receipt.row_count !== rows.length
      || file.envelope.tier !== "raw" || file.envelope.covers !== date
      || !isDeepStrictEqual(file.envelope.identity, writer)
      || !isDeepStrictEqual(file.rows.map(item => item.row), rows)) {
      throw new Error("Top stories receipt differs from its candidate or writer");
    }
    checkControl(control);
    writes.push({ kind: "add", path, sourcePath: path });
  }
  await stage("selected-top-stories");
  await stage("selection-runs");
  return {
    baseCommit: snapshot.baseCommit, writes,
    permissions: { add: writes.map(write => write.path), replace: [], delete: [] },
  };
}
