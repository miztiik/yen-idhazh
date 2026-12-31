/** Does a restored retained attempt execute the private check without publishing? */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ZipFile } from "yazl";
import { DATE, selection } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { collectPublisherPerformance } from "../src/collect-publisher-performance";
import { executeAdmittedPublisher } from "../src/execute-publisher-command";
import { preparePublisherStartup } from "../src/prepare-publisher-startup";
import { loadDigestPublisherSettings } from "../src/read-digest-publisher-settings";
import { admitRestoredDigestInputs, admitRetainedInventory, restoreDigestInputs } from "../src/restore-digest-inputs";

const ROOT = resolve(import.meta.dir, "../../..");
const CONFIG = [
  "idhazh.json", "sources.json", "taxonomy.json", "watchlist.json", "ledgers.json", "appearance.json",
  "data-delivery.json", "digest-publisher.json", "digest-publisher-console.json", "push-retry.json",
  "hono-server.json", "top-stories.json", "judges/model-guardrails/alarm-canaries.json", "llm_council.json",
  "judges/model-guardrails/model-selection-canaries.json",
  "text-encoder/search-settings.json", "cluster-stories/settings.json", "cluster-stories/presets/initial.json",
  "gardener/compact-story-clusters.json", "gardener/config/idhazh_gardener.json",
  "models/ornith-1.5-9b-q4km.json", "judges/content-similarity-judge.json", "judges/model-guardrails-judge.json",
];

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function zipSelection(content: Uint8Array) {
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  zip.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const done = new Promise<Buffer>((resolveDone, reject) => {
    zip.outputStream.once("end", () => resolveDone(Buffer.concat(chunks)));
    zip.outputStream.once("error", reject);
  });
  zip.addBuffer(Buffer.from(content), "selected-articles.json");
  zip.end();
  return done;
}

test("retained check-only consumes the sealed attempt without pushing or recording delivery", async () => {
  const root = await mkdtemp(join(process.cwd(), "retained-command-"));
  const repo = join(root, "repo");
  const controller = new AbortController();
  try {
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    for (const path of CONFIG) {
      const target = join(repo, "config", ...path.split("/"));
      await mkdir(dirname(target), { recursive: true });
      const content = await readFile(join(ROOT, "config", ...path.split("/")));
      if (path === "idhazh.json") {
        const settings = JSON.parse(content.toString());
        settings.collect.published_window_days = 1;
        await writeFile(target, JSON.stringify(settings));
      } else {
        await writeFile(target, content);
      }
    }
    git(repo, "add", "--", ...CONFIG.map(path => `config/${path}`));
    git(repo, "commit", "-m", "seed config");
    git(repo, "push", "origin", "main");
    const revision = git(repo, "rev-parse", "HEAD");
    const bytes = await zipSelection(Buffer.from(JSON.stringify({ ...selection([]), producer_sha: revision })));
    const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const started = `${DATE}T08:30:00Z`;
    const run = {
      id: 17, run_attempt: 1, head_sha: revision, path: ".github/workflows/digest.yml",
      status: "completed", conclusion: "success", run_started_at: started,
    };
    const inventory = admitRetainedInventory("17", run, {
      total_count: 1, entries: [{ name: "work (0)", conclusion: "success" }],
    }, { total_count: 1, entries: [{
      id: 1, name: "planner-article-text-17-1", digest, expired: false, created_at: started,
      workflow_run: { id: 17, head_sha: revision },
    }] });
    const workspace = join(repo, "backend", "var", "private-publisher");
    await mkdir(workspace, { recursive: true });
    const restored = await restoreDigestInputs({
      inventory, archives: new Map([["selection", bytes]]), destination: join(workspace, "restored"),
      maxExpandedBytes: 2_000_000, maxFileBytes: 1_000_000, maxMembers: 20, signal: controller.signal,
    });
    const admission = admitRestoredDigestInputs(restored);
    const control = { deadline: performance.now() + 180_000, signal: controller.signal };
    const limits = { maxFiles: 100, maxFileBytes: 2_000_000, maxTotalBytes: 10_000_000 };
    const prepared = await preparePublisherStartup({
      root: repo, pid: process.pid, control, limits,
      startup: {
        group: "digest-publisher", nonce: randomUUID(), server: await loadHonoSettings(ROOT, "digest-publisher"),
        directory: "backend/var/private-publisher", workspace: "backend/var/private-publisher",
        revision, job: "assemble", runner: "test", writesAllowed: false,
        run: { run_id: "18", attempt: 1, started_at: new Date().toISOString(), context: createRootContext() },
      },
    });
    const request = { source: "retained", source_run_id: "17", mode: "check-only" } as const;
    const writer = prepared.authority.authorize(request, admission);
    const settings = await loadDigestPublisherSettings({ repository: repo, revision, control });
    const recording = collectPublisherPerformance(controller.signal);
    const result = await executeAdmittedPublisher({
      prepared, request, settings, control, performance: recording,
      source: { admission, writer },
    });
    expect(result).toMatchObject({
      status: "checked-only", source_run_id: "17", source_revision: revision, observed_tip: null,
      items_planned: 0, items_published: 0, items_failed: 0,
    });
    expect(git(repo, "ls-remote", "origin", "refs/heads/main").split(/\s+/)[0]).toBe(revision);
    expect([...recording.measurements()].map(([task]) => task)).toEqual(["assemble"]);
    expect(JSON.parse(await readFile(join(workspace, "publisher-receipt.json"), "utf8")).writes).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
