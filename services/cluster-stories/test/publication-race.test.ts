/** Oracle: two concurrent assembly candidates race on a bare Git origin under real owned story services. */
import { closeSync, openSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { loadClusterSettings } from "../src/load-cluster-settings";
import { ownStoryServices } from "../src/own-story-services";

const ROOT = join(import.meta.dir, "../../..");
const SETTINGS_PATH = join(ROOT, "config/cluster-stories/settings.json");

async function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(err => (err ? reject(err) : resolvePort(port)));
    });
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const PYTHON_RACE_DRIVER = `
import json
import os
import shutil
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

# Production text-encoder CI runs without pytest installed; forbid importing it here.
sys.modules["pytest"] = None

payload = json.loads(sys.stdin.read())
root = Path(payload["root"])
work = Path(payload["work"])
binding_source = Path(payload["binding_path"])

sys.path.insert(0, str(root / "backend"))

from idhazh import assemble, completed_writes, config, ledger
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import ServerJob, derive_output_digest, derive_url_key
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.item_health import TimeSource
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow
from idhazh.contracts.selection_run_row import SelectionRunRow
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from utilities import digest_assemble, digest_publish, digest_recover, publication_evidence
from utilities.digest_recovery_download import SourceRun
from utilities.publication_git import Repository
from utilities.publish_to_repo import Status

os.environ["GITHUB_RUN_ATTEMPT"] = "1"
empty_gitconfig = work / "empty.gitconfig"
empty_gitconfig.write_text("", encoding="utf-8")
os.environ["GIT_CONFIG_NOSYSTEM"] = "1"
os.environ["GIT_CONFIG_GLOBAL"] = str(empty_gitconfig)
os.environ["HOME"] = str(work)


def write(target: Path, content: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8", newline="\\n")


def git(cwd: Path, *args: str) -> str:
    completed = subprocess.run(
        ["git", *args],
        cwd=cwd,
        env=os.environ,
        capture_output=True,
        text=True,
        check=True,
    )
    return completed.stdout


def an_origin(base: Path, seed_files: dict[str, str]) -> tuple[Path, Path]:
    origin = base / "origin.git"
    origin.mkdir(parents=True, exist_ok=True)
    git(base, "init", "--bare", "--quiet", "--initial-branch=main", str(origin))
    seed = base / "seed"
    seed.mkdir(parents=True, exist_ok=True)
    git(seed, "init", "--quiet", "--initial-branch=main")
    git(seed, "config", "user.name", "miztiik")
    git(seed, "config", "user.email", "miztiik@users.noreply.github.com")
    explicit_paths = sorted(seed_files)
    for rel_path in explicit_paths:
        write(seed / rel_path, seed_files[rel_path])
    git(seed, "add", "--", *explicit_paths)
    git(seed, "commit", "--quiet", "-m", "seed")
    git(seed, "remote", "add", "origin", str(origin))
    git(seed, "push", "--quiet", "-u", "origin", "main")
    loser_checkout = base / "loser"
    git(base, "clone", "--quiet", str(origin), str(loser_checkout))
    return origin, loser_checkout


# A day with section labels is projected for serving by its checkout's own frontend.
PROJECTOR_FILES = (
    "frontend/asset-base.js",
    "frontend/scripts/stage-publication.mjs",
    "frontend/scripts/staged-publication.mjs",
    "frontend/src/lib/payload/project.ts",
)

origin, loser = an_origin(work, {
    "config/push-retry.json": (root / "config/push-retry.json").read_text(encoding="utf-8"),
    "config/data-delivery.json": (root / "config/data-delivery.json").read_text(encoding="utf-8"),
    "config/gardener/config/idhazh_gardener.json": (
        root / "config/gardener/config/idhazh_gardener.json"
    ).read_text(encoding="utf-8"),
    "frontend/public/publication.json": PublicationInventory(
        version=PublicationInventory.schema_version(), dates=[],
    ).to_json(),
    **{name: (root / name).read_text(encoding="utf-8") for name in PROJECTOR_FILES},
})
winner = work / "winner"
git(work, "clone", "--quiet", str(origin), str(winner))
for repo in (loser, winner):
    git(repo, "config", "user.name", "miztiik")
    git(repo, "config", "user.email", "miztiik@users.noreply.github.com")

settings = config.load(root / "config")
now = datetime.now(UTC)
day = now.date()
appeared = (now - timedelta(minutes=5)).isoformat(timespec="seconds").replace("+00:00", "Z")
stamp = day.isoformat()

STORIES = (
    (
        "world",
        "feed-w1",
        "Central bank raises benchmark interest rate by fifty basis points",
        "Monetary policymakers voted seven to two to lift the benchmark deposit rate by fifty basis points after core inflation stayed elevated.",
        "https://example.test/rate-hike-one",
        1.7,
    ),
    (
        "world",
        "feed-w2",
        "Central bank raises benchmark interest rate by fifty basis points",
        "The central bank governor announced a fifty basis point increase in benchmark borrowing costs following Tuesday's monetary policy meeting.",
        "https://example.test/rate-hike-two",
        1.5,
    ),
    (
        "world",
        "feed-w3",
        "Central bank raises benchmark interest rate by fifty basis points",
        "Officials lifted the policy interest rate by half a percentage point as consumer price inflation remained above target.",
        "https://example.test/rate-hike-three",
        1.4,
    ),
    (
        "ai",
        "feed-ai",
        "Astronomers map methane clouds on distant temperate exoplanet",
        "Infrared spectroscopy from the space observatory detected methane and carbon dioxide bands in the atmosphere of a sub-Neptune orbiting a red dwarf.",
        "https://example.test/exoplanet-methane",
        1.8,
    ),
    (
        "energy",
        "feed-en",
        "Supreme court upholds municipal harbour pilotage safety tariff",
        "Justices unanimously affirmed the port authority's revised pilotage tariff schedule for container vessels entering the tidal estuary.",
        "https://example.test/harbour-tariff",
        1.6,
    ),
)


def prepare_candidate(repo: Path, sequence: int, *, recovery: bool):
    config.REPO_ROOT = repo
    common.STATE_ROOT = repo / "state"
    common.PUBLIC_ROOT = repo / "frontend/public/digest"
    common.VAR_ROOT = repo / "backend/var/run"
    binding_rel = Path("backend/var/story-services-binding.json")
    (repo / binding_rel).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(binding_source, repo / binding_rel)
    service = digest_publish.StoryServicesClient.from_binding_file(
        repo,
        binding_rel,
        config_dir=root / "config",
        service_root=root,
        allow_ephemeral_loopback=True,
    )

    items_dir = common.VAR_ROOT / stamp / "items"
    items_dir.mkdir(parents=True, exist_ok=True)
    planned_items = []
    for number, (section, source_id, title, text, url, score_val) in enumerate(STORIES, start=1):
        url_key = derive_url_key(url)
        item_id = f"article-{number:016d}"
        article_obj = Article(
            version=Article.schema_version(),
            item_id=item_id,
            url_key=url_key,
            canonical_url=url,
            source_id=source_id,
            tier=1,
            section_id=section,
            tags=[],
            title=title,
            rank_score=score_val,
            published_at=appeared,
            fetched_at=appeared,
            text=text,
            status=ArticleStatus.OK,
            extractor_version="test",
            sanitizer_version="test",
        )
        summary_obj = Summary(
            version=Summary.schema_version(),
            item_id=item_id,
            url_key=url_key,
            title=title,
            summary=text,
            output_digest=derive_output_digest(text, title=title),
            model_id="test-model",
            generated_at=appeared,
            status=SummaryStatus.OK,
        )
        write(items_dir / f"{item_id}.article.json", article_obj.to_json())
        write(items_dir / f"{item_id}.summary.json", summary_obj.to_json())
        planned_items.append(
            PlannedItem(
                item_id=item_id,
                url_key=url_key,
                canonical_url=url,
                source_id=source_id,
                tier=1,
                rank_score=score_val,
                published_at=appeared,
                time_source=TimeSource.FEED,
            )
        )

    run = RunPlan(
        date=stamp,
        run_id=f"{stamp}-{sequence}",
        generated_at=appeared,
        rank_version="selected-articles-2026-12-11",
        shards=1,
        items=planned_items,
    )
    identity = WriterIdentity(
        run_id=run.run_id,
        attempt=1,
        job=ServerJob.ASSEMBLE,
        shard=0,
        producer="test",
        git_sha=git(repo, "rev-parse", "HEAD").strip(),
    )
    if recovery:
        digest_recover.assemble_outputs(
            repo,
            run,
            source=SourceRun(
                id=sequence,
                run_attempt=1,
                head_sha=identity.git_sha,
                path=".github/workflows/digest.yml",
                status="completed",
                conclusion="success",
                run_started_at=appeared,
            ),
            identity=identity,
            settings=settings,
            story_service=service,
        )
    else:
        with (
            completed_writes.collect() as writes,
            digest_publish.story_day_context(repo, stamp, settings, service) as context,
        ):
            stage_assemble(
                run,
                settings=settings,
                commit_sha=identity.git_sha,
                writer_identity=identity,
                clustering=context,
            )
        publication_evidence.save(repo, identity, "assemble", writes)

    rows = ledger.load_days(
        repo / "state",
        LedgerName.STORY_CLUSTERS,
        digest_assemble.accepted_days(day, config_dir=settings.config_dir),
        model=StoryClustersRow,
    )
    assert len(rows) == 1 and rows[0].observation_revision == 1
    row = rows[0]
    request = digest_publish.request_for(
        repo=repo,
        identity=identity,
        date=stamp,
        plan=run,
        source_commit=identity.git_sha,
        story_service=service,
        settings=settings,
    )
    (cluster_draft_path,) = [
        name for name in request.writes
        if name.startswith(digest_assemble.story_clusters_scope(stamp) + "/")
    ]
    digest_snapshot = DigestDay.read(
        assemble.day_dir(repo / "frontend/public/digest", stamp) / "digest.json"
    )
    return request, row, cluster_draft_path, digest_snapshot


pending_loser, loser_row, loser_draft_path, loser_day = prepare_candidate(loser, 101, recovery=False)
accepted_winner, winner_row, _, winner_day = prepare_candidate(winner, 102, recovery=True)

assert [c.cluster_id for c in loser_row.active.clusters] != [
    c.cluster_id for c in winner_row.active.clusters
]
assert digest_publish.deliver(winner, accepted_winner).status is Status.LANDED

config.REPO_ROOT = loser
common.STATE_ROOT = loser / "state"
common.PUBLIC_ROOT = loser / "frontend/public/digest"
common.VAR_ROOT = loser / "backend/var/run"
loser_result = digest_publish.deliver(loser, pending_loser)
assert loser_result.status is Status.LANDED and loser_result.prepared, loser_result

remote = Repository(origin, git_dir=origin)
assert remote.entry("main", loser_draft_path) is None

restart = work / "restart"
git(work, "clone", "--quiet", str(origin), str(restart))
revisions = ledger.load_days(
    restart / "state",
    LedgerName.STORY_CLUSTERS,
    digest_assemble.accepted_days(day, config_dir=settings.config_dir),
    model=StoryClustersRow,
)
assert [r.observation_revision for r in revisions] == [1, 2]
settled = revisions[-1]
assert settled.active.clusters == winner_row.active.clusters
assert settled.lifecycle == winner_row.lifecycle

final_day = DigestDay.read(
    assemble.day_dir(restart / "frontend/public/digest", stamp) / "digest.json"
)
projection_summary = [
    {
        "item_id": item.item_id,
        "same_story_as": item.same_story_as,
        "also_covered_by": item.also_covered_by,
        "also_ran_earlier": [e.model_dump(mode="json") for e in item.also_ran_earlier],
    }
    for item in final_day.items
]
winner_projection = [
    {
        "item_id": item.item_id,
        "same_story_as": item.same_story_as,
        "also_covered_by": item.also_covered_by,
        "also_ran_earlier": [e.model_dump(mode="json") for e in item.also_ran_earlier],
    }
    for item in winner_day.items
]
assert projection_summary == winner_projection
assert [lead.model_dump(mode="json") for lead in final_day.leads] == [
    lead.model_dump(mode="json") for lead in winner_day.leads
]
assert len(final_day.leads) == 3

top_scope = digest_assemble.top_stories_scope(stamp)
top_paths = git(
    origin, "--git-dir", str(origin), "diff", "--name-only", loser_result.base, "main", "--", top_scope
).splitlines()
assert len(top_paths) == 1
top_rows = ledger.load([restart / top_paths[0]], model=SelectedTopStoryRow)
assert any(r.run_id == f"{stamp}-101" for r in top_rows)

run_scope = digest_assemble.selection_run_scope(stamp)
run_paths = git(
    origin, "--git-dir", str(origin), "diff", "--name-only", loser_result.base, "main", "--", run_scope
).splitlines()
assert len(run_paths) == 1
run_rows = ledger.load([restart / run_paths[0]], model=SelectionRunRow)
assert any(r.run_id == f"{stamp}-101" and r.selection_mode == "api" for r in run_rows)

print(json.dumps({
    "status": "ok",
    "observation_revision": settled.observation_revision,
    "folded_items": sum(1 for item in final_day.items if item.same_story_as is not None),
    "leads": [lead.item_id for lead in final_day.leads],
}))
`;

test("loser conflict rebuild adopts winner UUID, reuses cached vectors, and projects identical fields and leads", async () => {
  await mkdir(join(ROOT, "backend/var"), { recursive: true });
  const workDir = await mkdtemp(join(ROOT, "backend/var/pub-race-"));
  const clusterPort = await reserveEphemeralPort();
  const topStoriesPort = await reserveEphemeralPort();
  const baseSettings = await loadClusterSettings(SETTINGS_PATH);
  const customSettingsPath = join(workDir, "cluster-settings.json");
  await writeFile(
    customSettingsPath,
    JSON.stringify({
      ...baseSettings,
      host: {
        ...baseSettings.host,
        listener: {
          ...baseSettings.host.listener,
          port: clusterPort,
        },
      },
    }),
  );

  const eventsFile = join(workDir, "cluster-events.jsonl");
  const eventsFd = openSync(eventsFile, "w");
  let spawnedClusterPid = 0;
  let capturedBindingPath = "";
  let capturedLease = "";

  try {
    const { exitCode, value } = await ownStoryServices({
      root: ROOT,
      settingsFile: customSettingsPath,
      runId: "2026-12-11-race",
      attempt: 1,
      topStoriesPort,
      clusterStderr: eventsFd,
      execute: async services => {
        spawnedClusterPid = services.cluster.pid;
        capturedBindingPath = services.bindingPath;
        capturedLease = services.binding.lease;
        expect(isProcessAlive(spawnedClusterPid)).toBe(true);

        const pythonExe = process.env.IDHAZH_PYTHON ?? "python";
        const driverFile = join(workDir, "race_driver.py");
        await writeFile(driverFile, PYTHON_RACE_DRIVER);
        const proc = Bun.spawn([pythonExe, driverFile], {
          cwd: ROOT,
          stdin: new TextEncoder().encode(JSON.stringify({
            root: ROOT,
            work: workDir,
            binding_path: services.bindingPath,
          })),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        if (code !== 0) {
          throw new Error(`Python race driver exited ${code}:\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
        }
        return JSON.parse(stdout.trim().split("\n").at(-1)!) as {
          status: string;
          observation_revision: number;
          folded_items: number;
          leads: string[];
        };
      },
    });
    closeSync(eventsFd);

    expect(exitCode).toBe(0);
    expect(value?.status).toBe("ok");
    expect(value?.observation_revision).toBe(2);
    expect(value?.folded_items).toBe(2);
    expect(value?.leads).toHaveLength(3);
    expect(isProcessAlive(spawnedClusterPid)).toBe(false);
    await expect(readFile(capturedBindingPath, "utf8")).rejects.toThrow();

    const rawEvents = await readFile(eventsFile, "utf8");
    expect(rawEvents).not.toContain(capturedLease);
    expect(rawEvents).not.toContain("Central bank raises benchmark interest rate");
    expect(rawEvents).not.toContain("https://example.test/rate-hike-one");
    const completedEvents = rawEvents
      .trim()
      .split("\n")
      .map(line => JSON.parse(line) as { type: string; data: { phase: string; vector_cache_hits?: number } })
      .filter(event => event.type === "cluster-stories.request" && event.data.phase === "completed");
    const assembleCompletedEvents = completedEvents.filter(
      event => typeof event.data.vector_cache_hits === "number",
    );
    const recordCompletedEvents = completedEvents.filter(
      event => event.data.vector_cache_hits === undefined,
    );
    // 3 assemble-story-day and 3 record-story-clusters calls: loser initial, winner initial, loser conflict rebuild!
    expect(assembleCompletedEvents.length).toBeGreaterThanOrEqual(3);
    expect(recordCompletedEvents.length).toBeGreaterThanOrEqual(3);
    expect(assembleCompletedEvents.at(-1)!.data.vector_cache_hits!).toBeGreaterThan(0);
  } finally {
    try { closeSync(eventsFd); } catch { /* already closed */ }
    await rm(workDir, { recursive: true, force: true });
  }
});
