import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { DATE, selection } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { readDigestRunRecordSettings } from "../src/read-digest-run-record-settings";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads original model and exact config blobs for a retained source outside a shallow checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-run-config-"));
  const origin = join(root, "origin");
  const checkout = join(root, "checkout");
  const app = (preset: string, enabled: boolean, rate: number) =>
    JSON.stringify({ models_file: `models/${preset}.json`, observability: {
      evaluation_enabled: enabled, sample_rate: rate,
    } });
  const model = (id: string) =>
    `{"summarizer":{"id":"${id}","repo":"fixture/model","file":"model.gguf","quantisation":"q4",
    "server":{"--slot-prompt-similarity":1.0}}}`;
  const sourceConfig = {
    "config/idhazh.json": app("source", false, 0.2),
    "config/judges/example.json": "{\"runs_model\":false}",
    "config/ledgers.json": "{}",
    "config/llm_council.json": "{\"judge_names\":[\"example\"]}",
    "config/models/source.json": model("source-model"),
    "config/sources.json": "{}\n",
    "config/taxonomy.json": "{ }\n",
    "config/watchlist.json": "{}\n\n",
  };
  const admit = (revision: string) => admitDigestInput({
    source: { runId: "17", attempt: 1, revision },
    selection: { ...selection([]), producer_sha: revision },
    dispatchCount: 1, accountingDate: DATE, completedShards: [],
  });
  try {
    git(root, "init", "-b", "main", origin);
    git(origin, "config", "user.name", "Test");
    git(origin, "config", "user.email", "test@example.test");
    git(origin, "config", "core.autocrlf", "false");
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(origin, "config", "uploadpack.allowReachableSHA1InWant", "true");
    for (const [path, bytes] of Object.entries(sourceConfig)) {
      const file = join(origin, ...path.split("/"));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
    git(origin, "add", "--", ...Object.keys(sourceConfig));
    git(origin, "commit", "-m", "Original digest settings");
    const source = git(origin, "rev-parse", "HEAD");
    git(origin, "rm", "--", "config/models/source.json");
    await mkdir(join(origin, "config", "models"), { recursive: true });
    await writeFile(join(origin, "config", "models", "current.json"), model("current-model"));
    await writeFile(join(origin, "config", "idhazh.json"), app("current", true, 1));
    git(origin, "add", "--", "config/models/current.json", "config/idhazh.json");
    git(origin, "commit", "-m", "Change the active model and sampling");
    const execution = git(origin, "rev-parse", "HEAD");
    git(root, "clone", "--depth=1", pathToFileURL(origin).href, checkout);
    expect(git(checkout, "rev-parse", "--is-shallow-repository")).toBe("true");
    await writeFile(join(checkout, "config", "idhazh.json"), "{}");

    const input = { repository: checkout, control: { deadline: performance.now() + 120_000 },
      limits: { maxFiles: 20, maxFileBytes: 16_384, maxTotalBytes: 65_536 } };
    const original = await readDigestRunRecordSettings({ ...input, admission: admit(source) });
    expect(original).toMatchObject({
      revision: source, model: { id: "source-model" },
      modelConfigJson: sourceConfig["config/models/source.json"],
      evaluationEnabled: false, evaluationSampleRate: 0.2,
      configDigests: Object.entries(sourceConfig).map(([path, bytes]) => ({
        path, sha256: createHash("sha256").update(bytes).digest("hex"),
      })),
    });
    const current = await readDigestRunRecordSettings({ ...input, admission: admit(execution) });
    expect(current).toMatchObject({
      revision: execution, model: { id: "current-model" }, evaluationEnabled: true, evaluationSampleRate: 1,
    });
    expect(git(checkout, "rev-parse", "HEAD")).toBe(execution);
    expect(git(checkout, "for-each-ref", "refs/digest-publisher-fetch")).toBe("");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
