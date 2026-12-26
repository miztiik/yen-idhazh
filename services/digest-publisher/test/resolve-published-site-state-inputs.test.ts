/** Does the final build import its named state windows from the observed revision? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { COMPACT_INDEX_VERSION } from "@idhazh/common-contracts";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { materializeCandidateSiteInputs } from "../src/materialize-candidate-site-inputs";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { resolvePublishedSiteStateInputs } from "../src/resolve-published-site-state-inputs";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads only confirmed indexes and keeps the served and centered prerender windows", async () => {
  const root = await mkdtemp(join(process.cwd(), ".published-site-inputs-"));
  const repository = join(root, "site");
  const remote = join(root, "origin.git");
  const day = "frontend/public/digest/2026/03/02/digest.json";
  const band = "frontend/public/console/band.json";
  const compact = "state/compact/visual-design-attempts/daily/2026/03/03.parquet";
  async function write(path: string, value: unknown) {
    const target = join(repository, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, JSON.stringify(value));
  }
  async function index(
    ledger: string, period: "daily" | "monthly" | "yearly", covers: string[], version?: string,
  ) {
    await write(`state/compact/${ledger}/index/${period}.json`, {
      version, ledger, period,
      entries: covers.map(value => ({ covers: value, rows: 1, bytes: 1 })), coverage: [],
    });
  }
  try {
    git(root, "init", "--bare", "--initial-branch=main", remote);
    git(root, "init", "--initial-branch=main", repository);
    git(repository, "config", "user.name", "Published input test");
    git(repository, "config", "user.email", "test@example.test");
    git(repository, "remote", "add", "origin", remote);
    await write("config/ledgers.json", {
      families: [
        "day-metrics", "feed-health-state", "item-health", "summary-quality-evals", "visual-design-attempts", "task-performance",
      ].map(name => ({
        name, lifecycle_status: "active", description: `The ${name} fixture`, onboarded: "2026-01-01",
        ledgers: [{
          name, grain: name === "day-metrics" ? "day" : "raw-and-compact", prefix: [name],
          publish_to_data_explorer: name === "task-performance", suffix: name === "day-metrics" ? ".json" : null,
        }],
      })),
    });
    await write("config/appearance.json", { console: { window_presets: [1, 3], today_anchor: "centre" } });
    await write("config/idhazh.json", { console: { today_anchor: "right" } });
    const inventory = {
      ...PublicationInventoryDefaults, dates: ["2026-03-02"], total_bytes: 14, total_items: 1,
      entries: [
        { root: "public", path: "console/band.json", bytes: 7, items: 0 },
        { root: "public", path: "digest/2026/03/02/digest.json", bytes: 7, items: 1 },
      ],
    };
    await write("frontend/public/publication.json", inventory);
    await write(day, "first");
    await write(band, "bound");
    await write(compact, "verified compact file");
    await index("task-performance", "daily", ["2026-03-01"], COMPACT_INDEX_VERSION);
    await index("task-performance", "monthly", ["2026-01", "2026-02"]);
    await index("task-performance", "yearly", []);
    await index("visual-design-attempts", "daily", ["2026-02-28", "2026-03-03", "2026-03-04"]);
    await index("visual-design-attempts", "monthly", []);
    await index("visual-design-attempts", "yearly", []);
    git(repository, "add", "--", "config", "frontend/public/publication.json", day, band,
      "state/compact/task-performance/index", "state/compact/visual-design-attempts/index", compact);
    git(repository, "commit", "-m", "Record the observed publication");
    const observedTip = git(repository, "rev-parse", "HEAD");
    git(repository, "push", "origin", "HEAD:main");

    await write("config/appearance.json", { console: { window_presets: [21], today_anchor: "right" } });
    await write(band, "later");
    await rm(join(repository, "state", "compact", "task-performance", "index", "yearly.json"));
    git(repository, "add", "--", "config/appearance.json", "state/compact/task-performance/index/yearly.json", band);
    git(repository, "commit", "-m", "Move main with an incomplete index");
    const latest = git(repository, "rev-parse", "HEAD");
    git(repository, "push", "origin", "HEAD:main");

    const input = {
      repository, observedTip, scratchParent: root, control: { deadline: performance.now() + 120_000 },
      limits: { maxFiles: 50, maxFileBytes: 32_768, maxTotalBytes: 131_072 },
    };
    const paths = await resolvePublishedSiteStateInputs(input);
    expect(paths.filter(path => path.endsWith(".parquet"))).toEqual([
      "state/compact/task-performance/daily/2026/03/01.parquet",
      "state/compact/task-performance/monthly/2026/02.parquet",
      "state/compact/visual-design-attempts/daily/2026/03/03.parquet",
    ]);
    expect(paths.filter(path => path.startsWith("state/day-metrics/"))).toEqual([
      "state/day-metrics/2026/03/01.json", "state/day-metrics/2026/03/02.json", "state/day-metrics/2026/03/03.json",
    ]);
    expect(paths).toContain("state/compact/task-performance/index/yearly.json");
    expect(paths.some(path => path.startsWith("state/raw/"))).toBe(false);
    expect(git(repository, "rev-parse", "HEAD")).toBe(latest);
    expect(git(repository, "status", "--porcelain")).toBe("");
    await expect(resolvePublishedSiteStateInputs({ ...input, observedTip: latest })).rejects.toThrow(
      "Confirmed publication is missing state/compact/task-performance/index/yearly.json",
    );
    const overlayControl = { deadline: performance.now() + 120_000 };
    const snapshot = await PublisherBaseSnapshot.fromObservedMain({ ...input, control: overlayControl });
    try {
      await mkdir(join(snapshot.outputRoot, "frontend", "public", "digest", "2026", "03", "02"), { recursive: true });
      await writeFile(join(snapshot.outputRoot, "frontend", "public", "publication.json"), JSON.stringify(inventory));
      await writeFile(join(snapshot.outputRoot, ...day.split("/")), JSON.stringify("draft"));
      await materializeCandidateSiteInputs({ snapshot, limits: input.limits, control: overlayControl });
      expect(await readFile(join(snapshot.outputRoot, ...day.split("/")), "utf8")).toBe(JSON.stringify("draft"));
      expect(await readFile(join(snapshot.outputRoot, ...band.split("/")), "utf8")).toBe(JSON.stringify("bound"));
      expect(await readFile(join(snapshot.outputRoot, ...compact.split("/")), "utf8")).toBe(JSON.stringify("verified compact file"));
      expect(await readFile(join(repository, ...band.split("/")), "utf8")).toBe(JSON.stringify("later"));
      expect(git(repository, "status", "--porcelain")).toBe("");
    } finally {
      await snapshot.dispose();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
