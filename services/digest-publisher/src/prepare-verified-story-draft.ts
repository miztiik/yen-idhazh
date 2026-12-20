/** How is a story draft tied to the same fetched snapshot as its history? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { assembleDigestDay } from "../../../backend/digest-publication/src/assemble-digest-day";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type {
  AssembleDigestDayInput, AssembleDigestDayResult,
} from "../../../backend/digest-publication/src/digest-day-assembly.types";
import { readPublishedUrlKeys } from "../../cluster-stories/src/settle-story-clusters-candidate";
import { materializeStoryHistory } from "./materialize-story-history";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { readPublisherDayBase } from "./read-publisher-day-base";
import { readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";

type StoryHistory = Awaited<ReturnType<typeof materializeStoryHistory>>;
type HistoryData = { snapshot: PublisherBaseSnapshot; history: StoryHistory; root: string; config: PublisherExecutionConfig };
const histories = new WeakMap<object, HistoryData>();
const drafts = new WeakMap<object, { history: HistoryData; draft: AssembleDigestDayResult }>();

export type VerifiedStoryHistory = Readonly<{ date: string }>;
export type VerifiedStoryDraft = Readonly<{ date: string; runId: string }>;

export async function prepareVerifiedStoryHistory(input: {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
  date: string;
  now: string;
  preparedCutoff: string | null;
  publish: boolean;
}): Promise<VerifiedStoryHistory> {
  const history = await materializeStoryHistory(input);
  const root = input.snapshot.repositoryRoot;
  const handle = Object.freeze({ date: history.date });
  histories.set(handle, { snapshot: input.snapshot, history, root, config: input.config });
  return handle;
}

export function readVerifiedStoryHistory(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
}) {
  const history = histories.get(input.history);
  if (!history || history.snapshot !== input.snapshot
    || history.history.baseCommit !== input.snapshot.baseCommit) {
    throw new Error("Story history requires the same verified snapshot");
  }
  const config = readPublisherExecutionConfig({ snapshot: history.snapshot, config: history.config });
  return {
    snapshot: history.snapshot, root: history.root,
    configRoot: config.configRoot, configWorkspace: config.root,
    history: structuredClone(history.history),
  };
}

export async function prepareVerifiedStoryDraft(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  admission: AdmittedDigestInput;
  assembly: Omit<AssembleDigestDayInput,
    "workers" | "existingDay" | "acceptedFragments" | "publishedUrlKeys"
    | "projectedStoryFields" | "leads">;
}): Promise<VerifiedStoryDraft> {
  const held = histories.get(input.history);
  if (!held || held.snapshot !== input.snapshot || held.history.baseCommit !== input.snapshot.baseCommit) {
    throw new Error("Story draft and history require the same verified snapshot");
  }
  const date = input.admission.workers.selection.date;
  if (date !== held.history.date) throw new Error("Story history belongs to another edition");
  const { configRoot } = readPublisherExecutionConfig({ snapshot: held.snapshot, config: held.config });
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8")));
  const registration = catalog.require("digest-fragments");
  if (registration.grain !== "tree") throw new Error("Digest fragments registration is invalid");
  const base = await readPublisherDayBase({
    snapshot: input.snapshot, date, digestRoot: "frontend/public/digest",
    fragmentsRoot: `state/${registration.prefix}`,
  });
  const published = await readPublishedUrlKeys(
    join(held.root, ...held.history.baseDir.split("/"), "state"), date,
    held.history.publishedWindowDays, configRoot,
  );
  const runIds = new Set(base.fragments.map(fragment => fragment.run_id));
  if ((base.day === null && base.fragments.length !== 0)
    || (base.day !== null && (base.day.runs.some(run => run.run_id === null)
    || runIds.size !== base.fragments.length
    || base.day.runs.some(run => run.run_id === null || !runIds.has(run.run_id))
    || base.fragments.some(fragment => !base.day!.runs.some(run => run.run_id === fragment.run_id))
    || base.day.items.some(item => !base.fragments.some(fragment =>
      fragment.items.some(member => member.item_id === item.item_id)))))) {
    throw new Error("Base fragments do not match the edition's accepted runs");
  }
  if (runIds.has(input.admission.workers.selection.run_id)) {
    throw new Error("The current run already has an accepted fragment");
  }
  const draft = assembleDigestDay({
    ...input.assembly, workers: input.admission.workers,
    existingDay: base.day, acceptedFragments: base.fragments, publishedUrlKeys: published,
  });
  if (!draft.changed || draft.day === null || draft.fragment === null || draft.dayJson === null) {
    throw new Error("Story request requires a changed, assembled edition");
  }
  const handle = Object.freeze({ date: draft.date, runId: draft.runId });
  drafts.set(handle, { history: held, draft });
  return handle;
}

export function readVerifiedStoryDraft(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  draft: VerifiedStoryDraft;
}) {
  const history = histories.get(input.history);
  const draft = drafts.get(input.draft);
  if (!history || !draft || draft.history !== history || history.snapshot !== input.snapshot
    || history.history.baseCommit !== input.snapshot.baseCommit) {
    throw new Error("Story draft and history require the same verified snapshot");
  }
  const config = readPublisherExecutionConfig({ snapshot: history.snapshot, config: history.config });
  return {
    snapshot: history.snapshot, root: history.root,
    configRoot: config.configRoot, configWorkspace: config.root,
    history: structuredClone(history.history), draft: structuredClone(draft.draft),
  };
}
