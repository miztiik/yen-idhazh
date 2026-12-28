/** Validates, groups, renders, and writes new raw ledger rows. */
import { DateStampSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { PersistLedgerInput, PersistLedgerResult } from "./ledger-types";
import { writeAtomically } from "./atomic-file";
import { buildRawPath, checkTrustedParent, toRelativePath } from "./ledger-paths";
import { validateLedgerInput, isMaintenanceJob } from "./registration";
import { buildStoredRawRow, settlePlannerRows } from "./row-identity";
import { renderLedgerFile } from "./render-ledger-file";
import { createUnitId } from "./uuid/unit-id";
import { readPlannerParquet } from "./read-planner-file";
import type { PersistedLedgerFile } from "./ledger-types";
import { verifyCouncilTrialRoot } from "./verify-council-trial-root";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function persistRawLedger<T extends object>(
  input: Extract<PersistLedgerInput<T>, { period: { tier: "raw" } }>,
): Promise<PersistLedgerResult> {
  const context = validateLedgerInput(input);
  if (input.rows.length === 0) return { status: "empty", files: [] };
  const registration = input.registryEntry;
  if (input.councilTrial !== undefined) {
    await verifyCouncilTrialRoot(input.councilTrial, context.outputRoot, context.writerContext);
  }
  if (registration.lifecycle_status !== "active" && !isMaintenanceJob(context.writerContext?.job ?? null)
    && !(registration.lifecycle_status === "paused" && input.councilTrial !== undefined)) {
    const warning = {
      event: "ledger_write_skipped" as const,
      ledger: context.ledger,
      family: registration.family,
      lifecycle_status: registration.lifecycle_status,
      row_count: input.rows.length,
    };
    writeEventLine(warning);
    return { status: "skipped", reason: "ledger_not_active", files: [], warning };
  }

  const validated = input.rows.map((candidate) => {
    const row = context.rowSchema.parse(candidate);
    if (!isObject(row)) throw new TypeError("ledger row contract did not produce an object");
    return row;
  });
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const row of context.planner ? settlePlannerRows(validated, context.ledger) : validated) {
    const day = input.partition_date ?? (Object.hasOwn(row, "date") ? row.date : input.period.covers);
    const covers = DateStampSchema.parse(day);
    if (context.planner) {
      if (covers !== row.date) {
        throw new Error("planner raw write must name the row's actual UTC accounting day");
      }
      groups.set(covers, [...(groups.get(covers) ?? []), row]);
      continue;
    }
    const unit = context.writerContext;
    if (unit === null) throw new Error("non-planner raw writes require writer identity");
    const generatedUnitId = createUnitId({
      ledger: context.ledger,
      covers,
      runId: unit.run_id,
      job: unit.job,
      pipelineName: unit.pipeline_name,
      taskName: unit.task_name,
      shard: unit.shard,
      producer: unit.producer,
    });
    const stored = buildStoredRawRow(row, context.ledger, covers, unit, generatedUnitId);
    groups.set(covers, [...(groups.get(covers) ?? []), stored]);
  }

  const rendered: { file: PersistedLedgerFile; data: Uint8Array; target: string }[] = [];
  for (const [covers, rows] of [...groups.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (context.ledger === "feed-health-state"
      && new Set(rows.map(row => JSON.stringify([row.run_id, row.attempt]))).size !== 1) {
      throw new Error("a raw health file contains one run attempt and UTC work day");
    }
    const result = await renderLedgerFile(
      context.planner ? settlePlannerRows(rows, context.ledger) : rows,
      context.columns, context, covers, "raw",
    );
    const filePath = buildRawPath(context.outputRoot, registration.prefix, covers, result.file.file_id);
    const relativePath = toRelativePath(context.outputRoot, filePath);
    rendered.push({
      file: { ...result.file, path: relativePath },
      data: result.data,
      target: resolve(context.outputRoot, ...relativePath.split("/")),
    });
  }
  await mkdir(context.outputRoot, { recursive: true });
  await Promise.all(rendered.map(({ target }) => checkTrustedParent(context.outputRoot, target)));
  for (const { target, data, file } of rendered) {
    if (context.ledger === "rejected-articles") {
      try {
        const existing = await readPlannerParquet(target, "rejected-articles", input.rowContract);
        if (existing.envelope.row_schema_version !== input.rowContract.schemaVersion
          || existing.envelope.tier !== "raw" || existing.envelope.covers !== file.covers
          || existing.envelope.content_sha256 !== file.content_sha256
          || existing.rows.length !== file.row_count) {
          throw new Error("existing rejected-article file differs from its replayed rows");
        }
        continue;
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
    }
    if (context.ledger === "story-clusters") {
      try {
        const existingBytes = await readFile(target);
        if (Buffer.compare(existingBytes, data) !== 0) {
          throw new Error("existing story-clusters raw file differs from its replayed bytes");
        }
        continue;
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
    }
    await writeAtomically(target, data);
  }
  return { status: "written", files: rendered.map(({ file }) => file) };
}
