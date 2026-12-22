/** Acquire and prepare once in private scratch, handing the Publisher only a completed seal. */
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { DigestItemIdSchema, readDigestSelection, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { CORPUS_SETTINGS_PATH, CorpusSettingsSchema } from "@idhazh/harvest-corpus/config";
import type { CorpusSettings } from "@idhazh/harvest-corpus/config";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { CorpusSeal } from "@idhazh/harvest-corpus/contracts";
import { hashBytes } from "@idhazh/harvest-corpus/snapshot";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { prepareDigestCorpus } from "../../harvest-corpus/src/prepare-digest-corpus";
import { acquireDigestCorpusArticles } from "./acquire-digest-corpus-articles";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { plainCorpusEvidence, bindDigestCorpusSeal, CORPUS_HANDOFF_PATH, DigestCorpusHandoffSchema } from "./read-digest-corpus-handoff";
import { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readBoundedWorkerFile } from "./read-bounded-worker-file";
import { stageCorpusBaseline } from "./stage-corpus-baseline";
import { verifyActionsRepository } from "./verify-actions-repository";

const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

export async function preparePublisherCorpus(input: {
  root: string;
  directory: string;
  workspace: string;
  date: string;
  dispatchCount: number;
  revision: string;
  trigger: "scheduled" | "manual";
  run: ServerRun;
  actions: { serverUrl: string; repository: string };
  limits: PublisherBaseLimits;
  startupControl: PublisherBaseControl;
  signal: AbortSignal;
  measurePrepare: (execute: () => Promise<CorpusSeal>) => Promise<CorpusSeal>;
}) {
  const { root, run, revision, limits, date, dispatchCount, signal } = input;
  const checkout = await PublisherBaseGit.fromCheckedOutCommit(root, revision, input.startupControl, limits);
  const setting = await checkout.entry(CORPUS_SETTINGS_PATH);
  if (setting === null) throw new Error("Committed corpus settings are absent");
  const settings = CorpusSettingsSchema.parse(decode(await checkout.read(setting)));
  const deadline = performance.now() + settings.operation_timeout_ms;
  const acquisitionSignal = AbortSignal.any([signal, AbortSignal.timeout(settings.operation_timeout_ms)]);
  const control = { deadline, signal: acquisitionSignal };
  const writer = WriterIdentitySchema.parse({
    run_id: `${date}-${run.run_id}`, attempt: run.attempt, git_sha: revision,
    job: "assemble", pipeline_name: "digest", task_name: "assemble", shard: 0, producer: "services.digest_publisher",
  });
  const intake = await readDigestIntakeSettings({ repository: root, revision, control, limits });
  const selected = await plainCorpusEvidence(root, `${input.workspace}/selection/selected-articles.json`, acquisitionSignal);
  if (selected === null) throw new Error("Current corpus selection is absent");
  const selection = readDigestSelection(decode(await readBoundedWorkerFile(selected, limits.maxFileBytes, acquisitionSignal)), dispatchCount);
  if (selection.date !== date || selection.run_id !== writer.run_id || selection.attempt !== run.attempt
    || selection.producer_sha !== revision) throw new Error("Corpus selection identifies another attempt");
  const repository = verifyActionsRepository({ origin: await checkout.withinBudget(control).readVerifiedOrigin(), ...input.actions });
  const source = { runId: run.run_id, attempt: run.attempt, revision, dispatchCount };
  const articles = await acquireDigestCorpusArticles({
    repository, source, selection, limits: intake, maxInputBytes: settings.max_input_bytes, signal: acquisitionSignal,
  });

  return prepareCorpusFromArticles({ ...input, writer, articles, settings, control });
}

export async function prepareCorpusFromArticles(input: Pick<Parameters<typeof preparePublisherCorpus>[0],
  "root" | "directory" | "date" | "trigger" | "run" | "limits" | "signal" | "measurePrepare"> & {
    writer: WriterIdentity; articles: ReadonlyMap<string, Uint8Array>; settings: CorpusSettings;
    control: PublisherBaseControl & { signal: AbortSignal };
  }) {
  const { root, writer, articles, settings, control, limits, date, trigger, run, signal } = input;
  const relativePath = (path: string) => {
    const key = relative(root, path).replaceAll("\\", "/");
    if (isAbsolute(key) || !key.startsWith("backend/var/")) throw new Error("Corpus path is not private");
    return key;
  };
  const temporary = join(input.directory, "corpus");
  relativePath(temporary);
  const handoffPath = join(root, CORPUS_HANDOFF_PATH);
  if (await plainCorpusEvidence(root, CORPUS_HANDOFF_PATH, control.signal, true) !== null) {
    throw new Error("Corpus handoff for this checkout already exists");
  }
  const git = await PublisherBaseGit.fetch(root, control, limits);
  await mkdir(temporary, { mode: 0o700 });
  const baseline = join(temporary, "baseline");
  await stageCorpusBaseline({ root: baseline, git, settings, signal: control.signal });
  const inputDirectory = join(temporary, "articles");
  if (articles.size > 0) await mkdir(inputDirectory, { mode: 0o700 });
  const input_hashes: Record<string, string> = {};
  for (const [name, bytes] of articles) {
    control.signal.throwIfAborted();
    const suffix = ".article.json";
    if (!name.endsWith(suffix)) throw new Error("Corpus input is not an Article");
    DigestItemIdSchema.parse(name.slice(0, -suffix.length));
    await writeFile(join(inputDirectory, name), bytes, { flag: "wx", mode: 0o600, signal: control.signal });
    input_hashes[name] = hashBytes(bytes);
  }
  const harvest = {
    run_id: writer.run_id, git_sha: writer.git_sha, attempt: run.attempt, digest_date: date, trigger,
    input_root: articles.size ? relativePath(inputDirectory) : null,
    snapshot_root: relativePath(join(baseline, settings.dataset_root)),
    scratch_root: relativePath(join(temporary, "prepared")),
  };
  const { seal, bytes } = await prepareDigestCorpus({
    root, run, harvest, maxSealBytes: settings.max_snapshot_bytes, signal, measurePrepare: input.measurePrepare,
  });
  const handoff = DigestCorpusHandoffSchema.parse({
    version: seal.version, identity: writer, digest_date: date, trigger, source_tip: git.commit,
    input_root: harvest.input_root, input_hashes, scratch_root: harvest.scratch_root, seal_sha256: hashBytes(bytes),
  });
  bindDigestCorpusSeal(bytes, handoff);
  signal.throwIfAborted();
  await writeAtomically(handoffPath, Buffer.from(`${JSON.stringify(handoff)}\n`));
  return seal.observation;
}
