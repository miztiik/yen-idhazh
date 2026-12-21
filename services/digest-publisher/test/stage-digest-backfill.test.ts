import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DIGEST_DAY_VERSION, DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { SearchIndexSchema } from "@idhazh/common-contracts/schemas/search-index";
import { SEARCH_DIMENSIONS } from "../../../backend/digest-publication/src/pack-digest-vectors";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { draftBackfillWrites, readBackfillDays, stageBackfillBuildInputs, stageBackfillWrites } from "../src/stage-digest-backfill";

test("stages only the named digest and month repair, keeps a newer inventory, and refuses competing index bytes", async () => {
  const repository = await mkdtemp(join(process.cwd(), ".backfill-test-"));
  const snapshots: PublisherBaseSnapshot[] = [];
  function git(...args: string[]): string {
    return execFileSync("git", args, {
      cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  async function write(path: string, bytes: string): Promise<void> {
    const target = join(repository, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    git("add", "--", path);
  }
  const dates = ["2026-08-19"];
  const date = dates[0]!;
  const at = `${date}T12:00:00Z`;
  const modelId = "test-search-encoder";
  const dayPath = "digest/2026/08/19/digest.json";
  const indexPath = "assist/index/2026-08.json";
  const publicPath = (path: string) => `frontend/public/${path}`;
  const stored = {
    version: "2026-08-18", date, generated_at: at, partial: false, items_planned: 1, items_failed: 0,
    runs: [{ n: 1, at, items_added: 1 }],
    verticals: [{ id: "briefs", display_name: "Briefs", count: 1 }],
    items: [{
      item_id: "briefs-01", vertical: "briefs", title: "Solar record", summary: "More panels joined the power grid.",
      source_url: "https://example.test/example", source_id: "example", source_name: "Example",
      introduced_by_run: 1, band: "medium", key_points: ["Historical evidence stays byte-for-byte."],
    }],
    embeddings: null,
  };
  const day = DigestDaySchema.parse(stored);
  const bytes = `${JSON.stringify(stored, null, 2)}\n`;
  const signal = new AbortController().signal;
  async function checkout() {
    const snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
      repository, expectedCommit: git("rev-parse", "HEAD"), scratchParent: repository,
      control: { deadline: performance.now() + 60_000, signal },
      limits: { maxFiles: 100, maxFileBytes: 64_000, maxTotalBytes: 128_000 },
    });
    snapshots.push(snapshot);
    return snapshot;
  }
  function inventory(includeState: boolean) {
    return JSON.stringify({
      ...PublicationInventoryDefaults, dates,
      entries: [
        { root: "public", path: dayPath, bytes: Buffer.byteLength(bytes), items: 1 },
        { root: "public", path: "source-health.json", bytes: 2, items: 0 },
        { root: "public", path: "unrelated.csv", bytes: 4, items: 0 },
        ...(includeState ? [{ root: "state", path: "day-metrics/2026/08/20.json", bytes: 17, items: 0 }] : []),
      ],
      total_bytes: Buffer.byteLength(bytes) + 6, total_items: 1,
    });
  }
  try {
    git("init", "-q", "-b", "main");
    git("config", "core.fsmonitor", "false");
    git("config", "user.name", "Backfill test");
    git("config", "user.email", "backfill@example.test");
    await write(publicPath(dayPath), bytes);
    await write(publicPath("digest/2026/07/19/digest.json"), "outside month, not a digest");
    await write(publicPath("source-health.json"), "{}");
    await write(publicPath("unrelated.csv"), "held");
    await write(publicPath("publication.json"), inventory(false));
    git("commit", "-qm", "original digest");
    const initial = await checkout();
    const [original] = await readBackfillDays(initial, dates);
    expect(original).toEqual(day);
    const repaired = DigestDaySchema.parse({
      ...day, version: DIGEST_DAY_VERSION, embeddings: { model_id: modelId, dimensions: SEARCH_DIMENSIONS, dtype: "int8",
        vectors: { "briefs-01": Buffer.alloc(SEARCH_DIMENSIONS, 7).toString("base64") } },
    });
    const draft = await draftBackfillWrites(initial, [repaired], modelId);
    await write(publicPath("publication.json"), inventory(true));
    git("commit", "-qm", "unrelated publication");
    const fresh = await checkout();
    const candidate = await stageBackfillWrites({ snapshot: fresh, dates, draft, signal });
    expect(candidate.writes.map(write => write.path).sort()).toEqual([
      publicPath("assist/index/2026-08.bin"), publicPath(indexPath),
      publicPath(dayPath), publicPath("publication.json"),
    ]);
    expect(candidate.inventory.entries).toContainEqual({
      root: "state", path: "day-metrics/2026/08/20.json", bytes: 17, items: 0,
    });
    const edited = await readFile(join(candidate.publicRoot, dayPath), "utf8");
    expect(edited).toBe(bytes.replace(`"version": "${stored.version}"`, `"version": "${repaired.version}"`)
      .replace('"embeddings": null', `"embeddings": ${JSON.stringify(repaired.embeddings)}`));
    const projected = SearchIndexSchema.parse(JSON.parse(await readFile(join(candidate.publicRoot, indexPath), "utf8")));
    expect(projected.entries.map(entry => [entry.item_id, entry.vector])).toEqual([["briefs-01", 0]]);
    expect(await readFile(join(candidate.publicRoot, "assist", "index", "2026-08.bin")))
      .toEqual(Buffer.alloc(SEARCH_DIMENSIONS, 7));
    await stageBackfillBuildInputs(fresh, candidate, signal);
    expect(await readFile(join(candidate.publicRoot, "source-health.json"), "utf8")).toBe("{}");
    expect(await readFile(join(candidate.publicRoot, "unrelated.csv"), "utf8")).toBe("held");
    expect(await readFile(join(repository, publicPath(dayPath)), "utf8")).toBe(bytes);

    await write(publicPath(indexPath), "competing version");
    git("commit", "-qm", "same month index changed");
    await expect(stageBackfillWrites({ snapshot: await checkout(), dates, draft, signal }))
      .rejects.toThrow("Backfill target changed");
  } finally {
    await Promise.all(snapshots.map(snapshot => snapshot.dispose()));
    await rm(repository, { recursive: true, force: true });
  }
}, 90_000);
