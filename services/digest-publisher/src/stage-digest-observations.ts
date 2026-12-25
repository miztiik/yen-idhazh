/** How are this run's observations added to its exact base before metrics are read? */
import { constants } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readDayMetricsLedger } from "../../../backend/digest-publication/src/read-day-metrics-ledger";
import { writeDigestCensus } from "../../../backend/digest-publication/src/write-digest-census";
import { writeDigestEvaluations } from "../../../backend/digest-publication/src/write-digest-evaluations";
import { materializeConsoleInputs } from "./materialize-console-inputs";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";

type CensusInput = Parameters<typeof writeDigestCensus>[0];
type EvaluationInput = Parameters<typeof writeDigestEvaluations>[0];

export async function stageDigestObservations(input: {
  snapshot: PublisherBaseSnapshot;
  configRoot: string;
  digestRoot: string;
  windowDays: number;
  candidateManifest?: unknown;
  /** Admitted Work files that may not be on the base yet; see `materializeConsoleInputs`. */
  workFiles?: readonly { path: string; bytes: Uint8Array }[];
  sourceHealthDays?: Parameters<typeof materializeConsoleInputs>[0]["sourceHealthDays"];
  admission: CensusInput["admission"];
  writer: CensusInput["writer"];
  settings: CensusInput["settings"];
  extraction: CensusInput["extraction"];
  healthRegistration: CensusInput["registration"];
  evaluationRegistration: EvaluationInput["registration"];
  signal: AbortSignal;
}) {
  const { snapshot, admission, signal } = input;
  signal.throwIfAborted();
  const consoleInputs = await materializeConsoleInputs({
    snapshot, configRoot: input.configRoot, digestRoot: input.digestRoot,
    today: admission.selection.date, windowDays: input.windowDays,
    candidateManifest: input.candidateManifest, candidateDayPending: true,
    ...(input.workFiles === undefined ? {} : { workFiles: input.workFiles }),
    ...(input.sourceHealthDays === undefined ? {} : { sourceHealthDays: input.sourceHealthDays }),
  });
  signal.throwIfAborted();
  const stateRoot = join(snapshot.outputRoot, "state");
  const common = { admission, writer: input.writer, settings: input.settings, outputRoot: stateRoot };
  const health = await writeDigestCensus({
    ...common, extraction: input.extraction, registration: input.healthRegistration,
  });
  signal.throwIfAborted();
  const evaluations = await writeDigestEvaluations({ ...common, registration: input.evaluationRegistration });
  signal.throwIfAborted();
  const paths = [...health.files, ...evaluations.files].map(file => `state/${file.path}`);
  if (new Set(paths).size !== paths.length) throw new Error("Observation writers returned the same path");
  const base = await snapshot.readNamed(paths);
  if (paths.some(path => base.get(path) !== null)) throw new Error("Observation file already exists in the base");
  for (const path of paths) {
    signal.throwIfAborted();
    const target = join(snapshot.inputRoot, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(snapshot.outputRoot, ...path.split("/")), target, constants.COPYFILE_EXCL);
  }
  const ledgerInput = {
    stateRoot: join(snapshot.inputRoot, "state"), configRoot: input.configRoot,
    date: admission.selection.date,
  };
  const healthRows = await readDayMetricsLedger({ ...ledgerInput, ledger: "item-health" });
  signal.throwIfAborted();
  const scoreRows = await readDayMetricsLedger({ ...ledgerInput, ledger: "summary-quality-evals" });
  signal.throwIfAborted();
  const writes: PublisherWrite[] = paths.map(path => ({ kind: "add", path, sourcePath: path }));
  return {
    writes, permissions: { add: paths, replace: [], delete: [] },
    consoleInputs, health, evaluations, healthRows, scoreRows,
  };
}
