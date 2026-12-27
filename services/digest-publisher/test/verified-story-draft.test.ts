/** Does a story draft admit only its own fetched snapshot's history? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import {
  AT, DATE, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import {
  prepareVerifiedStoryDraft, prepareVerifiedStoryHistory, readVerifiedStoryDraft,
  readVerifiedStoryHistory,
} from "../src/prepare-verified-story-draft";
import { verifyCommittedStoryRecipe } from "../src/read-committed-story-recipe";
import { projectVerifiedStoryDayRequest } from "../src/request-owned-story-day";
import { stageStoryClustersReceipt } from "../src/stage-story-clusters-evidence";
import { serializeDigestDay } from "../../../backend/digest-publication/src/serialize-digest-artifacts";
import { RecordStoryClustersRequest } from "../../cluster-stories/src/declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "../../cluster-stories/src/declare-cluster-paths";
import { recordStoryClusters } from "../../cluster-stories/src/record-story-clusters";
import {
  loadClusterRecipe, loadClusterSettings,
} from "../../cluster-stories/src/load-cluster-settings";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { preparePublisherExecutionConfig, requirePublisherProcessConfig } from "../src/prepare-publisher-execution-config";
import { resolveOwnedConfigDir } from "../../cluster-stories/src/resolve-owned-config-dir";
import { requireOwnedStoryConfig } from "../src/require-owned-story-config";
import { readDigestConsoleSettings } from "../src/read-digest-console-settings";
import { readDigestObservationSettings } from "../src/read-digest-observation-settings";
import { readVerifiedDigestBase } from "../src/read-verified-digest-base";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("refuses another fetched base and binds a real admitted draft to its history", async () => {
  const root = resolve(`story-draft-test-${randomUUID()}`);
  const repo = join(root, "repo");
  const snapshots: PublisherBaseSnapshot[] = [];
  async function put(path: string, value: string) {
    const target = join(repo, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value);
  }
  async function config(path: string) {
    return readFile(resolve(import.meta.dir, "../../../config", ...path.split("/")), "utf8");
  }
  try {
    await mkdir(join(repo, "backend", "var"), { recursive: true });
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    for (const path of [
      "cluster-stories/settings.json", "cluster-stories/presets/initial.json",
      "gardener/compact-story-clusters.json", "taxonomy.json", "watchlist.json", "appearance.json",
      "digest-publisher-console.json", "hono-server.json", "top-stories.json",
      "text-encoder/search-settings.json", "data-delivery.json",
    ]) await put(`config/${path}`, await config(path));
    const registry = JSON.parse(await config("ledgers.json"));
    registry.families.find((family: { name: string }) => family.name === "story-clusters").onboarded = DATE;
    await put("config/ledgers.json", JSON.stringify(registry));
    const settings = JSON.parse(await config("idhazh.json"));
    settings.collect.published_window_days = 2;
    await put("config/idhazh.json", JSON.stringify(settings));
    git(repo, "add", "config");
    git(repo, "commit", "-m", "first base");
    git(repo, "push", "origin", "main");
    const otherCheckout = join(root, "other-checkout");
    git(root, "clone", "--branch", "main", join(root, "origin.git"), otherCheckout);
    await mkdir(join(otherCheckout, "backend", "var"), { recursive: true });
    const misplaced = await PublisherBaseSnapshot.create({
      repository: repo, scratchParent: join(otherCheckout, "backend", "var"),
      control: { deadline: performance.now() + 600_000 },
      limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
    });
    snapshots.push(misplaced);
    const executionConfig = (snapshot: PublisherBaseSnapshot) => preparePublisherExecutionConfig({
      snapshot, revision: git(repo, "rev-parse", "HEAD"), control: { deadline: performance.now() + 600_000 },
      limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
    });
    await expect(prepareVerifiedStoryHistory({
      snapshot: misplaced, config: await executionConfig(misplaced), date: DATE, now: AT, preparedCutoff: null, publish: true,
    })).rejects.toThrow("publisher's private backend/var snapshot");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: join(repo, "backend", "var"),
        control: { deadline: performance.now() + 600_000 },
        limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const first = await create();
    const configSnapshot = await executionConfig(first);
    const processConfig = { snapshot: first, config: configSnapshot, control: { deadline: performance.now() + 180_000 } };
    await requirePublisherProcessConfig(processConfig);
    const searchConfig = await config("text-encoder/search-settings.json");
    await put("config/text-encoder/search-settings.json", "{}");
    await expect(requirePublisherProcessConfig(processConfig)).rejects.toThrow("config/text-encoder/search-settings.json");
    await put("config/text-encoder/search-settings.json", searchConfig);
    const executionAppearance = await config("appearance.json");
    await put("config/appearance.json", "{}");
    const console = await readDigestConsoleSettings({ snapshot: first, config: configSnapshot });
    expect(console.settings.windowDays).toBe(JSON.parse(executionAppearance).console.window_presets.at(-1));
    expect(console.requiredFeedDays).toBe(JSON.parse(await config("digest-publisher-console.json")).feed_history_required_days);
    const observations = await readDigestObservationSettings({ snapshot: first, config: configSnapshot });
    expect(observations.healthRegistration.name).toBe("item-health");
    expect(observations.selectedRegistration.prefix).toEqual(["top-stories", "selected-top-stories"]);
    expect(observations.extraction.max_per_article).toBe(JSON.parse(await config("idhazh.json")).elements.max_per_article);
    const dirtySettings = structuredClone(settings);
    dirtySettings.ui.leading_stories += 1;
    await put("config/idhazh.json", JSON.stringify(dirtySettings));
    const history = await prepareVerifiedStoryHistory({
      snapshot: first, config: configSnapshot, date: DATE, now: AT, preparedCutoff: null, publish: true,
    });
    await put("revision-marker.txt", "a later base");
    git(repo, "add", "revision-marker.txt");
    git(repo, "commit", "-m", "second base");
    git(repo, "push", "origin", "main");
    const second = await create();
    const openedHistory = readVerifiedStoryHistory({ snapshot: first, history });
    expect(openedHistory.snapshot).toBe(first);
    expect(openedHistory.root).toBe(first.repositoryRoot);
    expect(openedHistory.history.baseCommit).toBe(first.baseCommit);
    openedHistory.history.selectedPaths.push("changed-copy");
    expect(readVerifiedStoryHistory({ snapshot: first, history }).history.selectedPaths)
      .not.toContain("changed-copy");
    expect(() => readVerifiedStoryHistory({ snapshot: second, history })).toThrow("same verified snapshot");
    expect(() => readVerifiedStoryHistory({ snapshot: first, history: { ...history } }))
      .toThrow("same verified snapshot");
    const article = selectedArticle(1);
    const admission = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
      selection: selection([article]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(article))],
    });
    const assembly = {
      completedAt: AT, sourceNames: { "daily-wire": "Daily Wire" }, verticalNames: {},
      legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
      deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      retentionWindowMonths: -1,
    };
    await expect(prepareVerifiedStoryDraft({ snapshot: second, history, admission, assembly }))
      .rejects.toThrow("same verified snapshot");
    const draft = await prepareVerifiedStoryDraft({ snapshot: first, history, admission, assembly });
    const candidateBase = await readVerifiedDigestBase({ snapshot: first, history, admission });
    expect(candidateBase.base.day).toBeNull();
    expect(candidateBase.base.manifestJson).toBeNull();
    expect(candidateBase.publishedUrlKeys.size).toBe(0);
    const held = readVerifiedStoryDraft({ snapshot: first, history, draft });
    expect(await readFile(join(held.configRoot, "appearance.json"), "utf8")).toBe(executionAppearance);
    expect(await readFile(join(held.configRoot, "data-delivery.json"), "utf8")).toBe(await config("data-delivery.json"));
    expect(await resolveOwnedConfigDir(repo, held.configRoot)).toBe(held.configRoot);
    await requireOwnedStoryConfig(held.configRoot, held.configRoot);
    await expect(requireOwnedStoryConfig(null, held.configRoot)).rejects.toThrow("execution configuration");
    await expect(requireOwnedStoryConfig(join(repo, "config"), held.configRoot)).rejects.toThrow("execution configuration");
    await expect(resolveOwnedConfigDir(repo, join(repo, "config"))).rejects.toThrow("inside private runtime storage");
    expect(held.history.baseCommit).toBe(first.baseCommit);
    expect(held.draft.day?.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(held.draft.fragment?.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(() => readVerifiedStoryDraft({ snapshot: second, history, draft })).toThrow("same verified snapshot");
    const request = await projectVerifiedStoryDayRequest({ snapshot: first, history, draft });
    expect(request.accepted_base).toBe(first.baseCommit);
    expect(request.source_delivery).toBe(admission.workers.selection.run_id);
    expect(request.fresh_item_ids).toEqual([article.item_id]);
    expect(request.items.map(item => item.item_id)).toEqual([article.item_id]);
    expect(request.top_stories?.policy.leading_stories).toBe(settings.ui.leading_stories);
    await put("config/idhazh.json", JSON.stringify(settings));
    const clusterSettings = await loadClusterSettings(join(repo, "config", "cluster-stories", "settings.json"));
    const recipe = await loadClusterRecipe(repo, clusterSettings);
    const recipeCheck = {
      root: repo, maxBytes: 2_000_000, historyRecipeSha256: held.history.recipeSha256,
      listenerRecipeSha256: held.history.recipeSha256, listenerRecipe: recipe,
    };
    await verifyCommittedStoryRecipe(recipeCheck);
    await expect(verifyCommittedStoryRecipe({ ...recipeCheck, listenerRecipeSha256: "f".repeat(64) }))
      .rejects.toThrow("owned cluster listener differ");
    const digestJson = serializeDigestDay(held.draft.day!);
    const clusterRequest = RecordStoryClustersRequest.parse({
      version: ASSEMBLE_STORY_DAY_VERSION,
      state_dir: `${held.history.baseDir}/state`,
      digest_json: digestJson,
      candidate: {
        version: "2026-12-06", accepted_base: first.baseCommit,
        source_delivery: admission.workers.selection.run_id, cutoff: AT,
        admitted_fresh_keys: [], groups: [],
        active: { version: "2026-12-06", cutoff: AT, clusters: [] }, lifecycle: [],
      },
      previous: null, recipe_sha256: held.history.recipeSha256,
      identity: {
        run_id: admission.workers.selection.run_id, attempt: 1, job: "assemble", shard: 0,
        producer: "services.digest_publisher", git_sha: "a".repeat(40),
        pipeline_name: null, task_name: null,
      },
      max_lifecycle_entries: clusterSettings.max_lifecycle_entries,
      completed_item_ids: [article.item_id], rollup: null, observed_at_utc: AT, reuse_draft: false,
    });
    const changedRegistry = structuredClone(registry);
    changedRegistry.families.find((family: { name: string }) => family.name === "story-clusters").lifecycle_status = "paused";
    await put("config/ledgers.json", JSON.stringify(changedRegistry));
    const receipt = await recordStoryClusters({ root: repo, configDir: held.configRoot, request: clusterRequest, identity: {
      recipe_sha256: held.history.recipeSha256,
      score_sha256: "c".repeat(64),
      encoder: {
        model_id: "test-model", revision: "a".repeat(40), preset_sha256: "b".repeat(64),
        runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 2048,
      },
    } });
    expect(receipt.status).toBe("written");
    if (receipt.status !== "written") throw new Error("Expected a written story receipt");
    const evidence = {
      snapshot: first, history, digestJson, response: receipt,
      control: { deadline: performance.now() + 600_000 }, maxFileBytes: 2_000_000,
    };
    await expect(stageStoryClustersReceipt({
      ...evidence, response: { ...receipt, sha256: "f".repeat(64) },
    })).rejects.toThrow("differ from the service response");
    await expect(stageStoryClustersReceipt({ ...evidence, maxFileBytes: 1 }))
      .rejects.toThrow("exceeds the file limit");
    await expect(stageStoryClustersReceipt({ ...evidence, snapshot: second }))
      .rejects.toThrow("same verified snapshot");
    const staged = await stageStoryClustersReceipt(evidence);
    const expectedPath = `state/${receipt.state_rel_path}`;
    expect(staged.writes).toEqual([{ kind: "add", path: expectedPath, sourcePath: expectedPath }]);
    expect(await readFile(join(first.outputRoot, ...expectedPath.split("/"))))
      .toEqual(await readFile(join(repo, ...clusterRequest.state_dir.split("/"), ...receipt.state_rel_path.split("/"))));
    const batch = await first.prepare({ writes: staged.writes, deletions: [], permissions: staged.permissions });
    expect(batch.operations).toMatchObject([{ kind: "add", path: expectedPath, sha256: receipt.sha256 }]);
    await put("config/cluster-stories/settings.json", `${await config("cluster-stories/settings.json")}\n`);
    await expect(verifyCommittedStoryRecipe(recipeCheck)).rejects.toThrow("not committed");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 600_000);
