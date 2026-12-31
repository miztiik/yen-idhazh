/** Does the native route publish selected planner text and its receipt without any worker artifacts? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { corpusReceiptContract, createRootContext, readDigestSelection } from "@idhazh/common-contracts";
import { readLedgerDay } from "@idhazh/ledger-file-writer";
import { selectedArticle, selection } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { CORPUS_LEASE_HEADER, createCorpusApp, PUBLISH_CORPUS_PATH } from "../src/create-corpus-app";
import { CORPUS_VERSION, CorpusSealSchema, CorpusStartupSchema } from "../src/declare-corpus-contracts";
import { loadCorpusSettings } from "../src/load-corpus-settings";
import { namedCorpusPart } from "../src/read-rolling-corpus";

test("publishes planner and forced operator articles with one readable Parquet receipt per attempt", async () => {
  const root = await mkdtemp(join(tmpdir(), "publish-corpus-"));
  const local = join(root, "checkout");
  const origin = join(root, "origin.git");
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "core.autocrlf=false", ...args,
  ], { cwd: local, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const file = async (path: string, contents: string | Uint8Array) => {
    const target = join(local, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
    return target;
  };
  try {
    await mkdir(local);
    git("init", "--bare", "--initial-branch=main", origin);
    git("init", "--initial-branch=main");
    const settings = { ...await loadCorpusSettings(), capacity_rows: 1 };
    const manifest = `${settings.dataset_root}/corpus.meta.json`;
    await file(manifest, JSON.stringify({
      version: CORPUS_VERSION, rows: 0, parts: [], rotation_month: null, month_capacity_rows: null,
      month_refresh_percent: null, opening_rows_remaining: 0, evicted_keys_this_month: [],
    }));
    await file("config/ledgers.json", await Bun.file(new URL("../../../config/ledgers.json", import.meta.url)).text());
    await file("config/push-retry.json", await Bun.file(new URL("../../../config/push-retry.json", import.meta.url)).text());
    await file("config/data-delivery.json", JSON.stringify({ name: "Test", email: "test@example.test" }));
    await file("config/idhazh.json", JSON.stringify({ ledger: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" } }));
    await file("config/sources.json", JSON.stringify({
      publishers: [{ id: "wire" }], feeds: [{ id: "daily-wire", publisher_id: "wire" }], retired: [],
    }));
    git("add", "--", "config", settings.dataset_root);
    git("commit", "-m", "Initial corpus");
    git("remote", "add", "origin", origin);
    git("push", "origin", "main");
    const revision = git("rev-parse", "HEAD");
    const now = new Date().toISOString();
    const date = now.slice(0, 10);
    const runId = `${date}-19`;
    const article = selectedArticle(1);
    const selectionPath = "backend/var/selected-articles.json";
    const planned = readDigestSelection({
      ...selection([{ ...article, fetched_at: now }]), run_id: runId, date,
      producer_sha: revision, evaluated_at: now,
    }, 1);
    const [selected] = planned.articles;
    const score = selected!.ratings.adjustments.find(term => term.term === "substance_quality_score")!.value;
    await file(selectionPath, JSON.stringify(planned));
    const importFile = "backend/var/elsewhere.jsonl";
    await file(importFile, '{"text":"An operator-selected article, not in the planner selection."}\n');
    const attempt = (suffix: string, manual: boolean) => CorpusStartupSchema.parse({
      group: "corpus", nonce: crypto.randomUUID(), directory: `backend/var/host-${suffix}`,
      server: { hostname: "127.0.0.1", port: 8792, idle_timeout_seconds: 30,
        supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 } },
      run: { run_id: runId, attempt: manual ? 2 : 1, started_at: now, context: createRootContext() },
      harvest: { run_id: runId, attempt: manual ? 2 : 1, git_sha: revision, digest_date: date, trigger: manual ? "manual" : "scheduled",
        input_root: null, snapshot_root: `backend/var/base-${suffix}`, scratch_root: `backend/var/result-${suffix}` },
      ...(manual ? { import_file: importFile, publication: { lease: crypto.randomUUID() } }
        : { publication: { selection_path: selectionPath, dispatch_count: 1, lease: crypto.randomUUID() } }),
    });
    async function publish(suffix: string, manual = false) {
      const startup = attempt(suffix, manual);
      const app = createCorpusApp({ root: local, startup, settings, writeEvent: () => {} });
      try {
        const url = `http://localhost${PUBLISH_CORPUS_PATH}`;
        expect((await app.fetch(new Request(url, { method: "POST" }))).status).toBe(403);
        const response = await app.fetch(new Request(url, { method: "POST", body: JSON.stringify({ force_add: manual }),
          headers: { "Content-Type": "application/json", [CORPUS_LEASE_HEADER]: startup.publication!.lease } }));
        return CorpusSealSchema.parse(await response.json()).observation;
      } finally { await app.close(); }
    }
    expect(await publish("first")).toMatchObject({ status: "applied", new_rows: 1 });
    const tip = git("--git-dir", origin, "rev-parse", "main");
    const part = `${settings.dataset_root}/${namedCorpusPart(1)}`;
    expect(JSON.parse(git("show", `${tip}:${part}`))).toMatchObject({
      text: selected!.article_text, substance_score: score,
    });
    expect(git("ls-tree", "--name-only", tip, "--", manifest)).toBe("");
    const prefix = `state/raw/harvest-corpus-runs/${date.replaceAll("-", "/")}`;
    const path = git("diff-tree", "--no-commit-id", "--name-only", "-r", tip, "--", prefix);
    const bytes = execFileSync("git", ["show", `${tip}:${path}`], { cwd: local });
    const readback = await readLedgerDay({ ledger: "harvest-corpus-runs", day: date,
      rawFiles: [await file(path, bytes)], contract: corpusReceiptContract });
    expect(readback.rows[0]!.row).toMatchObject({ status: "applied", new_rows: 1 });
    expect(await publish("repeat")).toMatchObject({ status: "unchanged" });
    expect(git("--git-dir", origin, "rev-parse", "main")).toBe(tip);
    expect(await publish("force", true)).toMatchObject({ status: "applied", new_rows: 1, evicted_rows: 1, rows_after: 1 });
    const importedTip = git("--git-dir", origin, "rev-parse", "main");
    expect(JSON.parse(git("show", `${importedTip}:${part}`))).toMatchObject({
      text: "An operator-selected article, not in the planner selection.", url_key: null, substance_score: null,
    });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);
