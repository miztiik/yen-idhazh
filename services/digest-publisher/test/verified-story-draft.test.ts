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
import {
  loadClusterRecipe, loadClusterSettings,
} from "../../cluster-stories/src/load-cluster-settings";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";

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
      "gardener/compact-story-clusters.json", "taxonomy.json", "watchlist.json",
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
      control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
    });
    snapshots.push(misplaced);
    await expect(prepareVerifiedStoryHistory({
      snapshot: misplaced, date: DATE, now: AT, preparedCutoff: null, publish: true,
    })).rejects.toThrow("publisher's private backend/var snapshot");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: join(repo, "backend", "var"),
        control: { deadline: performance.now() + 180_000 },
        limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const first = await create();
    const history = await prepareVerifiedStoryHistory({
      snapshot: first, date: DATE, now: AT, preparedCutoff: null, publish: true,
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
    const held = readVerifiedStoryDraft({ snapshot: first, history, draft });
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
    const clusterSettings = await loadClusterSettings(join(repo, "config", "cluster-stories", "settings.json"));
    const recipe = await loadClusterRecipe(repo, clusterSettings);
    const recipeCheck = {
      root: repo, maxBytes: 2_000_000, historyRecipeSha256: held.history.recipeSha256,
      listenerRecipeSha256: held.history.recipeSha256, listenerRecipe: recipe,
    };
    await verifyCommittedStoryRecipe(recipeCheck);
    await expect(verifyCommittedStoryRecipe({ ...recipeCheck, listenerRecipeSha256: "f".repeat(64) }))
      .rejects.toThrow("owned cluster listener differ");
    await put("config/cluster-stories/settings.json", `${await config("cluster-stories/settings.json")}\n`);
    await expect(verifyCommittedStoryRecipe(recipeCheck)).rejects.toThrow("not committed");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
