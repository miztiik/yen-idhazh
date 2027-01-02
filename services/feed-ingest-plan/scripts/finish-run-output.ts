/** Did one manual run collect, report and upload its output? */
import { z } from "zod";
import { CommitShaSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { describePlanError } from "../src/api/plan-request";
import { parseRawDocumentDumpControl } from "../src/config/service-settings";
import { articleEntitiesFilename, rawDocumentContentsFilename } from "../src/selected-artifact-path";
import { ARTICLE_ENTITY_ARTIFACT_DIRECTORY, RAW_DOCUMENT_ARTIFACT_DIRECTORY } from "./feed-ingest-plan-artifacts";
import { capturePlannerFailure, runtimeFailureExecution } from "../src/api/plan-failure";
import { SERVER_LOG_ARTIFACT_DIRECTORY } from "./feed-ingest-plan-server-artifacts";

const OutcomeSchema = z.enum(["success", "failure", "cancelled", "skipped"]);

export async function finishRunOutput(input: {
  runNumber: string; attempt: number; gitSha: string;
  collectionOutcome: unknown; planningComplete: unknown; finalizationOutcome: unknown;
  uploadOutcome: unknown; artifactId?: string;
  dumpRawDocumentContents?: boolean; rawDocumentContents?: string; runId?: string;
  rawUploadOutcome?: unknown; rawArtifactId?: string;
  articleEntities?: string; entityUploadOutcome?: unknown; entityArtifactId?: string;
  reportOutcome?: unknown; writeReport?: boolean;
  serverLogs?: string; serverUploadOutcome?: unknown; serverArtifactId?: string;
}) {
  const gitSha = CommitShaSchema.parse(input.gitSha);
  const collection = OutcomeSchema.parse(input.collectionOutcome);
  const finalization = OutcomeSchema.parse(input.finalizationOutcome);
  const upload = OutcomeSchema.parse(input.uploadOutcome);
  const report = input.reportOutcome === undefined ? finalization : OutcomeSchema.parse(input.reportOutcome);
  const failures: unknown[] = [];
  const capture = { operation: "workflow" as const, execution: runtimeFailureExecution({
    git_sha: gitSha, attempt: input.attempt,
    ...(input.runId === undefined ? {} : { captured_at: input.runId.slice(0, 10), run_number: input.runNumber }),
  }) };
  if (collection !== "success" || input.planningComplete !== "true") {
    failures.push(new Error("Article collection did not complete"));
  }
  const reportComplete = report === "success" || (input.writeReport === false && report === "skipped");
  if (!reportComplete) failures.push(new Error("Run report failed"));
  if (finalization !== "success") failures.push(new Error("Artifact preparation failed"));
  const uploaded = upload === "success" && z.string().regex(/^\d+$/).safeParse(input.artifactId).success;
  if (!uploaded) failures.push(new Error("The run artifact upload was not confirmed"));
  let rawPath: string | undefined;
  if (input.rawDocumentContents !== undefined && input.rawDocumentContents !== "") {
    if (input.runId === undefined) throw new Error("Diagnostic artifact requires runId");
    if (input.runId.slice(11) !== input.runNumber) throw new Error("Diagnostic artifact run differs from the workflow");
    rawPath = z.literal(`${RAW_DOCUMENT_ARTIFACT_DIRECTORY}/${rawDocumentContentsFilename({
      run_id: input.runId, writer: { attempt: input.attempt },
    })}`).parse(input.rawDocumentContents);
  }
  const rawRequired = input.dumpRawDocumentContents === true && rawPath !== undefined;
  const rawUploaded = !rawRequired || (OutcomeSchema.parse(input.rawUploadOutcome) === "success"
    && z.string().regex(/^\d+$/).safeParse(input.rawArtifactId).success);
  if (!rawUploaded) failures.push(new Error("The raw document artifact upload was not confirmed"));
  let entityPath: string | undefined;
  if (input.articleEntities !== undefined && input.articleEntities !== "") {
    if (input.runId === undefined) throw new Error("Entity artifact requires runId");
    if (input.runId.slice(11) !== input.runNumber) throw new Error("Entity artifact run differs from the workflow");
    entityPath = z.literal(`${ARTICLE_ENTITY_ARTIFACT_DIRECTORY}/${articleEntitiesFilename({
      run_id: input.runId, writer: { attempt: input.attempt },
    })}`).parse(input.articleEntities);
  }
  const entitiesUploaded = entityPath === undefined || (OutcomeSchema.parse(input.entityUploadOutcome) === "success"
    && z.string().regex(/^\d+$/).safeParse(input.entityArtifactId).success);
  if (!entitiesUploaded) failures.push(new Error("The article entity artifact upload was not confirmed"));
  const serverLogs = input.serverLogs === undefined || input.serverLogs === "" ? undefined
    : z.literal(SERVER_LOG_ARTIFACT_DIRECTORY).parse(input.serverLogs);
  const serverLogsRequired = serverLogs !== undefined && failures.length > 0;
  const serverLogsUploaded = !serverLogsRequired || (OutcomeSchema.parse(input.serverUploadOutcome) === "success"
    && z.string().regex(/^\d+$/).safeParse(input.serverArtifactId).success);
  if (!serverLogsUploaded) failures.push(new Error("The server failure log upload was not confirmed"));
  writeEventLine({
    event: "workflow_output_finished", collection, report, finalization, upload,
    status: failures.length ? "failed" : "completed",
    failures: failures.map(error => capturePlannerFailure(error, capture)),
  });
  if (failures.length) throw new AggregateError(failures, "Run output is incomplete; uploaded artifacts are retained");
}

if (import.meta.main) {
  try {
    const { GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, COLLECTION_OUTCOME, PLANNING_COMPLETE,
      FINALIZATION_OUTCOME, UPLOAD_OUTCOME, UPLOAD_ARTIFACT_ID,
      DUMP_RAW_DOCUMENT_CONTENTS, RAW_DOCUMENT_CONTENTS, RAW_UPLOAD_OUTCOME, RAW_UPLOAD_ARTIFACT_ID, GITHUB_SHA,
      ARTICLE_ENTITIES, ENTITY_UPLOAD_OUTCOME, ENTITY_UPLOAD_ARTIFACT_ID,
      REPORT_OUTCOME, WRITE_REPORT, RUN_ID,
      SERVER_LOGS, SERVER_UPLOAD_OUTCOME, SERVER_UPLOAD_ARTIFACT_ID } = process.env;
    if (!GITHUB_RUN_ID || !GITHUB_RUN_ATTEMPT || !GITHUB_SHA) throw new Error("Workflow completion controls are missing");
    await finishRunOutput({
      runNumber: GITHUB_RUN_ID, attempt: Number(GITHUB_RUN_ATTEMPT), gitSha: GITHUB_SHA,
      ...(RUN_ID === undefined || RUN_ID === "" ? {} : { runId: RUN_ID }),
      collectionOutcome: COLLECTION_OUTCOME, planningComplete: PLANNING_COMPLETE,
      finalizationOutcome: FINALIZATION_OUTCOME, uploadOutcome: UPLOAD_OUTCOME,
      ...(REPORT_OUTCOME === undefined ? {} : { reportOutcome: REPORT_OUTCOME }),
      ...(WRITE_REPORT === undefined ? {} : { writeReport: z.enum(["true", "false"]).parse(WRITE_REPORT) === "true" }),
      ...(UPLOAD_ARTIFACT_ID === undefined ? {} : { artifactId: UPLOAD_ARTIFACT_ID }),
      dumpRawDocumentContents: DUMP_RAW_DOCUMENT_CONTENTS === undefined ? false : parseRawDocumentDumpControl(DUMP_RAW_DOCUMENT_CONTENTS),
      ...(RAW_DOCUMENT_CONTENTS === undefined ? {} : { rawDocumentContents: RAW_DOCUMENT_CONTENTS }),
      ...(RAW_UPLOAD_OUTCOME === undefined ? {} : { rawUploadOutcome: RAW_UPLOAD_OUTCOME }),
      ...(RAW_UPLOAD_ARTIFACT_ID === undefined ? {} : { rawArtifactId: RAW_UPLOAD_ARTIFACT_ID }),
      ...(ARTICLE_ENTITIES === undefined ? {} : { articleEntities: ARTICLE_ENTITIES }),
      ...(ENTITY_UPLOAD_OUTCOME === undefined ? {} : { entityUploadOutcome: ENTITY_UPLOAD_OUTCOME }),
      ...(ENTITY_UPLOAD_ARTIFACT_ID === undefined ? {} : { entityArtifactId: ENTITY_UPLOAD_ARTIFACT_ID }),
      ...(SERVER_LOGS === undefined ? {} : { serverLogs: SERVER_LOGS }),
      ...(SERVER_UPLOAD_OUTCOME === undefined ? {} : { serverUploadOutcome: SERVER_UPLOAD_OUTCOME }),
      ...(SERVER_UPLOAD_ARTIFACT_ID === undefined ? {} : { serverArtifactId: SERVER_UPLOAD_ARTIFACT_ID }),
    });
  } catch (error) {
    writeEventLine({ event: "workflow_output_incomplete", ...describePlanError(error, process.cwd(), { operation: "workflow" }) });
    process.exitCode = 2;
  }
}
