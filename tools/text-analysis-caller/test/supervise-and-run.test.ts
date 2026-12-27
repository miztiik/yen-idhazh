/** Does runAnalysisWorkflow supervise spaCy and preserve failed-run evidence? */
import { describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ByteConsoleSink } from "../src/capture-stream";
import { runAnalysisWorkflow } from "../src/run-analysis";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../..");
const FIXTURE_SCRIPT = join(TEST_DIR, "loopback-provider-fixture.ts");

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => rejectPort(new Error("Could not read ephemeral port")));
        return;
      }
      const port = address.port;
      server.close(err => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

class SilentConsoleSink implements ByteConsoleSink {
  readonly lines: string[] = [];
  private readonly decoder = new TextDecoder();

  write(record: Uint8Array): number {
    this.lines.push(this.decoder.decode(record));
    return record.byteLength;
  }
}

function buildTempConfigRoot(spacyPort: number): string {
  const root = mkdtempSync(join(tmpdir(), "idhazh-caller-run-"));
  cpSync(
    join(REPO_ROOT, "config", "text-analysis"),
    join(root, "config", "text-analysis"),
    { recursive: true },
  );
  const spacySettings = JSON.parse(
    readFileSync(join(root, "config", "text-analysis", "settings.json"), "utf8"),
  ) as { listener: Record<string, unknown> };
  spacySettings.listener = {
    ...spacySettings.listener,
    port: spacyPort,
    shutdown_timeout_ms: 2_000,
  };
  writeFileSync(
    join(root, "config", "text-analysis", "settings.json"),
    JSON.stringify(spacySettings, null, 2),
  );
  return root;
}

describe("spaCy loopback API supervision", () => {
  test("collects a result and writes its artifacts", async () => {
    const root = buildTempConfigRoot(await allocateFreePort());
    const outputDir = join(root, "out");
    const summaryPath = join(root, "step-summary.md");
    writeFileSync(summaryPath, "");
    const consoleSink = new SilentConsoleSink();

    try {
      const exitCode = await runAnalysisWorkflow({
        root,
        event: {
          inputs: {
            text: "OpenAI raised committed venture capital in March.",
          },
        },
        environment: {
          TEXT_ANALYSIS_PROFILE: "lg",
          TEXT_ANALYSIS_FEATURE_MODE: "default",
          TEXT_ANALYSIS_OUTPUT_DIRECTORY: outputDir,
          GITHUB_STEP_SUMMARY: summaryPath,
          TEXT_ANALYSIS_SPACY_ARTIFACT: "spacy-results-20261217-1-1",
        },
        spacyCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "spacy", root],
          cwd: root,
        },
        consoleSink,
        repository: "fixture/repository",
      });

      expect(exitCode).toBe(0);
      expect(existsSync(join(outputDir, "spacy", "settings.json"))).toBe(true);
      expect(existsSync(join(outputDir, "spacy", "request.json"))).toBe(true);
      expect(existsSync(join(outputDir, "spacy", "response.json"))).toBe(true);
      expect(existsSync(join(outputDir, "spacy", "events.jsonl"))).toBe(true);
      expect(existsSync(join(outputDir, "spacy", "report.md"))).toBe(true);

      const summary = readFileSync(summaryPath, "utf8");
      expect(summary).toContain("## spaCy results");
      expect(summary).not.toContain("**Process error:**");
      const spacyEvents = readFileSync(
        join(outputDir, "spacy", "events.jsonl"),
        "utf8",
      ).trim().split("\n");
      expect(spacyEvents.length).toBeGreaterThanOrEqual(3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an early spaCy exit records a failed report and flushes its event file", async () => {
    const root = buildTempConfigRoot(await allocateFreePort());
    const outputDir = join(root, "out");
    const summaryPath = join(root, "step-summary.md");
    writeFileSync(summaryPath, "");

    try {
      const exitCode = await runAnalysisWorkflow({
        root,
        event: { inputs: { text: "OpenAI raised capital." } },
        environment: {
          TEXT_ANALYSIS_PROFILE: "lg",
          TEXT_ANALYSIS_FEATURE_MODE: "default",
          TEXT_ANALYSIS_OUTPUT_DIRECTORY: outputDir,
          GITHUB_STEP_SUMMARY: summaryPath,
          TEXT_ANALYSIS_SPACY_ARTIFACT: "spacy-results-20261217-1-1",
        },
        spacyCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "spacy", root, "exit-early"],
          cwd: root,
        },
        consoleSink: new SilentConsoleSink(),
        repository: "fixture/repository",
      });

      expect(exitCode).toBe(1);
      expect(readFileSync(join(outputDir, "spacy", "report.md"), "utf8")).toContain(
        "Provider error:",
      );
      expect(readFileSync(summaryPath, "utf8")).toContain("exited before cleanup");
      expect(existsSync(join(outputDir, "spacy", "events.jsonl"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
