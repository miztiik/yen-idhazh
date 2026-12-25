/** Which explicit offline evaluation operation did the operator request? */
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { EvaluationSplitSchema, type EvaluationSplit } from "@idhazh/common-contracts";
import { writeLogText } from "@idhazh/common-contracts/write-log-line";
import { captureSimilarityEvaluationFile, emitEvaluationEvent, type EvaluationChatTransport, type EvaluationEventSink } from "./capture-similarity-evaluation";
import { DEFAULT_CONFIG_DIR, freezeSimilarityEvaluationFiles, REPO_ROOT } from "./freeze-similarity-evaluation";
import { scoreSimilarityEvaluationFiles } from "./score-similarity-evaluation";

const USAGE = [
  "Usage: evaluate-similarity-judge-cli <freeze|capture|score> [options]",
  "  freeze  --selection <path> --source-root <path> --split <development|confirmation> --output-root <path> [--config-dir <path>]",
  "  capture --set <path> --split <development|confirmation> --host <path> --output-root <path> [--config-dir <path>]",
  "  score   --set <path> [--labels <path>] --run <path> --output-root <path> [--config-dir <path>]",
  "Capture requires the shared serving task prepared from the staged judge preset. Freeze and score do not open a model.",
].join("\n");

class CliUsageError extends Error {}

function requireStringFlag(values: Record<string, string | boolean | undefined>, name: string): string {
  const value = values[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new CliUsageError(`Missing required argument --${name}`);
  }
  return value;
}

function parseSplitFlag(raw: string): EvaluationSplit {
  const parsed = EvaluationSplitSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CliUsageError(`--split must be development or confirmation, received ${JSON.stringify(raw)}`);
  }
  return parsed.data;
}

function resolveGitRevision(repoRoot: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
}

export async function runEvaluateSimilarityJudgeCli(
  argv: readonly string[],
  io: {
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    eventSink?: EvaluationEventSink;
    repoRoot?: string;
    gitSha?: string;
    captureTransport?: EvaluationChatTransport;
  } = {},
): Promise<number> {
  const writeOut = io.stdout ?? (text => process.stdout.write(text));
  const writeErr = io.stderr ?? writeLogText;
  const repoRoot = io.repoRoot ?? REPO_ROOT;

  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    writeOut(`${USAGE}\n`);
    return 0;
  }

  const [operation, ...rest] = argv;
  if (operation !== "freeze" && operation !== "capture" && operation !== "score") {
    writeErr(`Unknown operation ${JSON.stringify(operation)}\n${USAGE}\n`);
    return 2;
  }

  try {
    if (operation === "freeze") {
      const { values, positionals } = parseArgs({
        args: [...rest],
        strict: true,
        allowPositionals: false,
        options: {
          "config-dir": { type: "string" },
          "output-root": { type: "string" },
          selection: { type: "string" },
          "source-root": { type: "string" },
          split: { type: "string" },
        },
      });
      if (positionals.length > 0) throw new CliUsageError("Unexpected positional arguments");
      const { setPath, blindPath } = await freezeSimilarityEvaluationFiles({
        selectionPath: requireStringFlag(values, "selection"),
        sourceRoot: requireStringFlag(values, "source-root"),
        outputRoot: requireStringFlag(values, "output-root"),
        split: parseSplitFlag(requireStringFlag(values, "split")),
        configDir: typeof values["config-dir"] === "string" ? values["config-dir"] : DEFAULT_CONFIG_DIR,
        repoRoot,
      });
      writeOut(`set=${basename(setPath)}\nannotation=${basename(blindPath)}\n`);
      return 0;
    }

    if (operation === "capture") {
      const { values, positionals } = parseArgs({
        args: [...rest],
        strict: true,
        allowPositionals: false,
        options: {
          "config-dir": { type: "string" },
          "output-root": { type: "string" },
          set: { type: "string" },
          split: { type: "string" },
          host: { type: "string" },
        },
      });
      if (positionals.length > 0) throw new CliUsageError("Unexpected positional arguments");
      const gitSha = io.gitSha ?? resolveGitRevision(repoRoot);
      const { run, path } = await captureSimilarityEvaluationFile({
        setPath: requireStringFlag(values, "set"),
        split: parseSplitFlag(requireStringFlag(values, "split")),
        hostPath: requireStringFlag(values, "host"),
        outputRoot: requireStringFlag(values, "output-root"),
        configDir: typeof values["config-dir"] === "string" ? values["config-dir"] : DEFAULT_CONFIG_DIR,
        gitSha,
        repoRoot,
        ...(io.captureTransport === undefined ? {} : { transport: io.captureTransport }),
        ...(io.eventSink ? { eventSink: io.eventSink } : {}),
      });
      writeOut(`state=${run.state}\nrun=${basename(path)}\n`);
      return 0;
    }

    const { values, positionals } = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: false,
      options: {
        "config-dir": { type: "string" },
        "output-root": { type: "string" },
        set: { type: "string" },
        labels: { type: "string" },
        run: { type: "string" },
      },
    });
    if (positionals.length > 0) throw new CliUsageError("Unexpected positional arguments");
    const { report, path } = await scoreSimilarityEvaluationFiles({
      setPath: requireStringFlag(values, "set"),
      labelsPath: typeof values.labels === "string" ? values.labels : null,
      runPath: requireStringFlag(values, "run"),
      outputRoot: requireStringFlag(values, "output-root"),
      configDir: typeof values["config-dir"] === "string" ? values["config-dir"] : DEFAULT_CONFIG_DIR,
      repoRoot,
      ...(io.eventSink ? { eventSink: io.eventSink } : {}),
    });
    writeOut(`state=${report.state}\nreport=${basename(path)}\n`);
    if (report.blockers.length > 0) {
      writeOut(`blockers=${report.blockers.join(",")}\n`);
    }
    return report.state === "blocked" ? 2 : 0;
  } catch (error) {
    if (error instanceof CliUsageError || (error instanceof TypeError && "code" in error && (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS"))) {
      writeErr(`${error.message}\n`);
      return 2;
    }
    emitEvaluationEvent({
      kind: "log",
      error: error instanceof Error ? error.name : "Error",
    }, "WARNING", io.eventSink);
    throw error;
  }
}

if (import.meta.main) {
  runEvaluateSimilarityJudgeCli(process.argv.slice(2)).then(
    code => process.exit(code),
    () => process.exit(1),
  );
}
