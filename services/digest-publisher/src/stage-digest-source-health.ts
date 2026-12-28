/** How is the source view rebuilt for this publication without ever blocking it? */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { buildSourceHealthView } from "./build-source-health-view";
import { createPublisherSourceHealthEvent } from "./create-publisher-event";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";
import { readSourceHealthEvidence } from "./read-source-health";
import type { SourceHealthConfig } from "./read-source-health";

export const SOURCE_HEALTH_PATH = "frontend/public/source-health.json";

export async function stageDigestSourceHealth(input: {
  snapshot: PublisherBaseSnapshot;
  configRoot: string;
  config: SourceHealthConfig;
  runId: string;
  generatedAt: string;
  context: OperationMetadata;
  signal: AbortSignal;
}) {
  const { snapshot, signal, context } = input;
  signal.throwIfAborted();
  const started = performance.now();
  const report = (data: Omit<Parameters<typeof createPublisherSourceHealthEvent>[0]["data"], "duration_ms">) => {
    writeEventLine(createPublisherSourceHealthEvent({
      context, data: { ...data, duration_ms: performance.now() - started },
    }));
  };
  const permissions = { add: [] as string[], replace: [] as string[], delete: [] as string[] };
  try {
    const evidence = await readSourceHealthEvidence({
      root: snapshot.inputRoot, configRoot: input.configRoot, config: input.config, now: input.generatedAt,
    });
    const view = buildSourceHealthView({
      ...evidence, settings: input.config.settings, today: input.generatedAt.slice(0, 10),
      run_id: input.runId, generated_at: input.generatedAt,
    });
    const target = join(snapshot.outputRoot, ...SOURCE_HEALTH_PATH.split("/"));
    const kind = (await snapshot.readNamed([SOURCE_HEALTH_PATH])).get(SOURCE_HEALTH_PATH) == null ? "add" : "replace";
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, serializeRecordsJson(view, new Set(["sources"])), { signal });
    permissions[kind].push(SOURCE_HEALTH_PATH);
    const writes: PublisherWrite[] = [{ kind, path: SOURCE_HEALTH_PATH, sourcePath: SOURCE_HEALTH_PATH }];
    report({
      status: "written", sources: view.sources.length, complete_dates: view.complete_dates,
      warnings: evidence.warnings, cause: [],
    });
    return { rows: view.sources, writes, permissions };
  } catch (error) {
    signal.throwIfAborted();
    // The published view stays as it was; the event names the error class, never its message.
    const cause: string[] = [];
    for (let next = error; next instanceof Error && cause.length < 4; next = next.cause) cause.push(next.name.slice(0, 80));
    report({ status: "unavailable", sources: 0, complete_dates: 0, warnings: 0, cause });
    return { rows: [], writes: [] as PublisherWrite[], permissions };
  }
}
