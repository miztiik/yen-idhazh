/** Plan the pages a test names: read each with the planner's own code and write the digest's selected-articles file, unranked. */
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PositiveCountSchema, RelPathSchema } from "@idhazh/common-contracts";
import type { DigestSelectedArticlesArtifact } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { buildUnrankedSelection } from "../src/build-unranked-selection";
import { GivenPagesRequestSchema } from "../src/declare-given-pages-request";
import type { GivenPagesRequest } from "../src/declare-given-pages-request";
import { utcTimestamp } from "../src/harvest-feeds/harvest-types";
import { readHarvestInputs } from "../src/harvest-feeds/load-harvest-inputs";
import type { HarvestInputs } from "../src/harvest-feeds/load-harvest-inputs";
import { readPlanSettings } from "../src/load-plan-inputs";
import { readGivenPages } from "../src/read-given-page";
import type { ReadGivenPagesOptions } from "../src/read-given-page";
import { FIRST_RUN_ATTEMPT } from "../src/resolve-run-context";

type PlanOptions = ReadGivenPagesOptions & { attempt?: number };
const FlagsSchema = z.strictObject({ request: RelPathSchema, output: RelPathSchema });

export async function planGivenPages(
  request: GivenPagesRequest, harvest: HarvestInputs, options: PlanOptions = {},
): Promise<DigestSelectedArticlesArtifact> {
  const pages = await readGivenPages(request.pages, harvest, options);
  return buildUnrankedSelection({
    pages, execution: request.execution, attempt: options.attempt ?? FIRST_RUN_ATTEMPT, shardCount: request.shard_count,
    commit: request.commit, configSha256: harvest.config_sha256, evaluatedAt: utcTimestamp(options.clock),
  });
}

async function writeFileAtomically(target: string, bytes: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, target);
  } finally { await rm(temporary, { force: true }); }
}

/** Read the request file named by `--request`, write the artifact to `--output`, both relative to the checkout. */
export async function runPlanGivenPages(
  root: string, args: readonly string[], environment: Record<string, string | undefined>, options: PlanOptions = {},
) {
  const inRoot = (path: string) => resolve(root, ...path.split("/"));
  const flags = FlagsSchema.parse(parseArgs({
    args: [...args], strict: true, allowPositionals: false,
    options: { request: { type: "string" }, output: { type: "string" } },
  }).values);
  const attempt = environment.GITHUB_RUN_ATTEMPT === undefined || environment.GITHUB_RUN_ATTEMPT === ""
    ? FIRST_RUN_ATTEMPT : PositiveCountSchema.parse(Number(environment.GITHUB_RUN_ATTEMPT));
  const request = GivenPagesRequestSchema.parse(await Bun.file(inRoot(flags.request)).json());
  const { inputs } = await readPlanSettings(root);
  const harvest = await readHarvestInputs({
    config: inRoot(inputs.planning), sources: inRoot(inputs.sources), extraction: inRoot(inputs.extraction),
  });
  const artifact = await planGivenPages(request, harvest, { attempt, ...options });
  await writeFileAtomically(inRoot(flags.output), JSON.stringify(artifact));
  return { date: artifact.date, dispatch_count: request.shard_count, item_ids: artifact.articles.map(article => article.item_id) };
}

/** Paths leave the process relative to the checkout, so the checkout's own location is dropped from what a failure prints. */
export function describeFailure(error: unknown, root: string): string {
  if (!(error instanceof Error)) return "The given pages could not be planned";
  return [root, root.replaceAll("\\", "/")].reduce((message, prefix) => message.replaceAll(prefix, ""), error.message);
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  try {
    const planned = await runPlanGivenPages(root, process.argv.slice(2), process.env);
    // The workflow appends stdout to the step's outputs, so only `key=value` lines go here.
    process.stdout.write(`date=${planned.date}\n`);
    process.stdout.write(`dispatch_count=${planned.dispatch_count}\n`);
    process.stdout.write(`item_ids=${planned.item_ids.join(" ")}\n`);
  } catch (error) {
    writeLogLine(describeFailure(error, root));
    process.exitCode = 1;
  }
}
