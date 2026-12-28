/** Run a private article illustration comparison from a named local digest snapshot. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { collectPairs, compareBatch, hasSamplingOverlap } from "./compare-batch";
import { IllustratorError, runIdSchema } from "./declare-batch";
import type { FrozenBatch } from "./declare-batch";
import { loadSettings, repoRoot } from "./load-settings";
import { prepareBatch } from "./prepare-batch";
import { renderComicReport } from "./render-report";

const workRoot = join(repoRoot, "backend", "var", "article-illustrator");
const help = `Usage: bun run tools/article-illustrator/run.ts [options]
  --date YYYY-MM-DD       Choose one UTC edition; otherwise try today then yesterday
  --digest-root PATH      Root containing the dated digest files
  --count N               Size of the bounded automatic sample
  --item-id ID            Explicit item to compare; repeat to select a batch
  --prompt ID             Illustration profile from config/article-illustrator
  --briefs PATH           Optional local file with story-specific satire briefs or holds
  --assets-root PATH      Directory containing the pinned local runtime and weights
`;

export function reportFilename(batch: Pick<FrozenBatch, "startedAt" | "runId">): string {
  if (!runIdSchema.safeParse(batch.runId).success) {
    throw new IllustratorError("Invalid report run ID.");
  }
  const utc = new Date(batch.startedAt).toISOString().replace(/[-:]|\.\d{3}/g, "");
  return `${utc}_run-${batch.runId}_job-report_task-article-illustrator.html`;
}

export async function run(argv: string[]): Promise<number> {
  let args;
  try {
    args = parseArgs({ args: argv, options: {
      help: { type: "boolean" }, date: { type: "string" }, "digest-root": { type: "string" },
      count: { type: "string" }, "item-id": { type: "string", multiple: true },
      prompt: { type: "string" }, briefs: { type: "string" }, "assets-root": { type: "string" },
    } }).values;
  } catch (error) {
    throw new IllustratorError("Invalid options. Use --help for the supported arguments.", { cause: error });
  }
  if (args.help) { process.stdout.write(help); return 0; }
  const count = args.count === undefined ? undefined : /^\d+$/.test(args.count) ? Number(args.count) : NaN;
  let briefs: unknown = [];
  if (args.briefs !== undefined) {
    try {
      briefs = JSON.parse(await readFile(resolve(args.briefs), "utf8"));
    } catch (error) {
      throw new IllustratorError("Cannot read the local scene-brief file as JSON.", { cause: error });
    }
  }
  const settings = await loadSettings();
  const batch = await prepareBatch(settings, {
    digestRoot: resolve(args["digest-root"] ?? join(repoRoot, "frontend", "public", "digest")),
    briefs,
    ...(args.date === undefined ? {} : { date: args.date }),
    ...(count === undefined ? {} : { count }),
    ...(args["item-id"] === undefined ? {} : { itemIds: args["item-id"] }),
    ...(args.prompt === undefined ? {} : { promptProfile: args.prompt }),
  });
  const runsRoot = join(workRoot, "runs");
  const runDir = join(runsRoot, batch.runId);
  await mkdir(runsRoot, { recursive: true, mode: 0o700 });
  await mkdir(runDir, { mode: 0o700 });
  const cancellation = new AbortController();
  const interrupt = () => cancellation.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const modelIds = Object.keys(settings.models);
    const result = await compareBatch(batch, settings, {
      assetsRoot: resolve(args["assets-root"] ?? join(workRoot, "assets")), runDir, signal: cancellation.signal,
    });
    const report = renderComicReport(batch, result, settings);
    const output = join(runDir, reportFilename(batch));
    await writeFile(`${output}.tmp`, report, { flag: "wx", mode: 0o600 });
    await rename(`${output}.tmp`, output);
    const generated = result.receipts.filter(receipt => receipt.state === "generated").length;
    const overlap = hasSamplingOverlap(collectPairs(batch, result.receipts, modelIds), settings.limits.poll_ms);
    const planned = batch.requested * modelIds.length;
    const summary = {
      runId: batch.runId, day: batch.digest?.day ?? null, generated, planned, overlap, reportBytes: Buffer.byteLength(report),
      report: relative(repoRoot, output).split(sep).join("/"),
      availableBytes: result.host.initialFreeBytes, notes: result.notes,
    };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    return generated === planned && overlap && result.notes.length === 0 ? 0 : 1;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await run(process.argv.slice(2));
  } catch (error) {
    writeLogLine(error instanceof IllustratorError ? error.message : "Article illustration run failed; check local input and report storage.");
    process.exitCode = 2;
  }
}
