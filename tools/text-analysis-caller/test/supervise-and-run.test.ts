/** Does runAnalysisWorkflow supervise independent loopback servers and isolate failures? */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ByteConsoleSink } from "../src/capture-stream";
import { runAnalysisWorkflow } from "../src/run-analysis";
import { requireDistinctListeners } from "../src/supervise-apis";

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

function buildTempConfigRoot(spacyPort: number, glinerPort: number): string {
  const root = mkdtempSync(join(tmpdir(), "idhazh-caller-run-"));
  mkdirSync(join(root, "config", "text-analysis", "gliner"), { recursive: true });
  cpSync(
    join(REPO_ROOT, "config", "taxonomy.json"),
    join(root, "config", "taxonomy.json"),
  );
  cpSync(
    join(REPO_ROOT, "config", "text-analysis", "caller.json"),
    join(root, "config", "text-analysis", "caller.json"),
  );

  const spacySettings = JSON.parse(
    readFileSync(join(REPO_ROOT, "config", "text-analysis", "settings.json"), "utf8"),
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

  const glinerSettings = JSON.parse(
    readFileSync(join(REPO_ROOT, "config", "text-analysis", "gliner", "settings.json"), "utf8"),
  ) as { listener: Record<string, unknown> };
  glinerSettings.listener = {
    ...glinerSettings.listener,
    port: glinerPort,
    shutdown_timeout_ms: 2_000,
  };
  writeFileSync(
    join(root, "config", "text-analysis", "gliner", "settings.json"),
    JSON.stringify(glinerSettings, null, 2),
  );
  return root;
}

describe("Independent loopback API supervision", () => {
  test("requireDistinctListeners refuses colliding host:port bindings", () => {
    const shared = {
      host: "127.0.0.1" as const,
      port: 3020,
      max_body_bytes: 1024,
      body_read_timeout_ms: 1000,
      shutdown_timeout_ms: 1000,
    };
    expect(() => requireDistinctListeners(shared, shared)).toThrow(/must not share/);
  });

  test("supervises both standalone servers, collects concurrent results, and writes artifacts", async () => {
    const spacyPort = await allocateFreePort();
    let glinerPort = await allocateFreePort();
    while (glinerPort === spacyPort) {
      glinerPort = await allocateFreePort();
    }
    const root = buildTempConfigRoot(spacyPort, glinerPort);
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
          TEXT_ANALYSIS_GLINER_ARTIFACT: "gliner-results-20261217-1-1",
        },
        spacyCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "spacy", root],
          cwd: root,
        },
        glinerCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "gliner", root],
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

      expect(existsSync(join(outputDir, "gliner", "settings.json"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "request.json"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "response.json"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "classification", "request.json"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "classification", "response.json"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "events.jsonl"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "report.md"))).toBe(true);

      const summary = readFileSync(summaryPath, "utf8");
      expect(summary).toContain("## spaCy results");
      expect(summary).toContain("## GLiNER results");
      expect(summary).toContain("Classification status: complete.");
      expect(summary).not.toContain("**Process error:**");

      const spacyEvents = readFileSync(join(outputDir, "spacy", "events.jsonl"), "utf8").trim().split("\n");
      const glinerEvents = readFileSync(join(outputDir, "gliner", "events.jsonl"), "utf8").trim().split("\n");
      expect(spacyEvents.length).toBeGreaterThanOrEqual(3);
      expect(glinerEvents.length).toBeGreaterThanOrEqual(4);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("early exit of GLiNER server preserves spaCy results and flushes both event files", async () => {
    const spacyPort = await allocateFreePort();
    let glinerPort = await allocateFreePort();
    while (glinerPort === spacyPort) {
      glinerPort = await allocateFreePort();
    }
    const root = buildTempConfigRoot(spacyPort, glinerPort);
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
          TEXT_ANALYSIS_GLINER_ARTIFACT: "gliner-results-20261217-1-1",
        },
        spacyCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "spacy", root],
          cwd: root,
        },
        glinerCommand: {
          executable: process.execPath,
          args: ["run", FIXTURE_SCRIPT, "gliner", root, "exit-early"],
          cwd: root,
        },
        consoleSink,
        repository: "fixture/repository",
      });

      expect(exitCode).toBe(1);
      expect(readFileSync(join(outputDir, "spacy", "report.md"), "utf8")).toContain(
        "Status: complete.",
      );
      expect(readFileSync(join(outputDir, "gliner", "report.md"), "utf8")).toContain(
        "Provider error:",
      );
      expect(readFileSync(summaryPath, "utf8")).toContain("exited before cleanup");
      expect(existsSync(join(outputDir, "spacy", "events.jsonl"))).toBe(true);
      expect(existsSync(join(outputDir, "gliner", "events.jsonl"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
