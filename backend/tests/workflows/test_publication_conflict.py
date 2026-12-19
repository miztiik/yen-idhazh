"""Does the real commit loop keep both writers' named publication entries?"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest
from fixture_git import command as fixture_git_command
from gardener._garden import an_origin, git, quiet_git, write
from support.paths import CONFIG_DIR, FIXTURES_DIR, REPO_ROOT, read_text

from idhazh import assemble, completed_writes, config, ledger
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import ServerJob, derive_output_digest, derive_url_key
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_manifest import RunManifest
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.seen import PublishedRow
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.publication import (
    initialize_inventory,
    read_inventory,
    record_day,
    record_files,
    record_month,
    record_state_files,
)
from idhazh.stages import common
from idhazh.stages.assemble import stage_assemble
from utilities import digest_assemble, digest_publish, publication_evidence
from utilities.publication_conflict import capture_publication_delta, replay_publication_delta
from utilities.publication_git import Repository
from utilities.publication_request import IntegrityError
from utilities.publish_to_repo import Status

from ._harness import _run_commit_script, _write

pytestmark = pytest.mark.workflow

#: The scoring name an earlier planner file carried, so the two runs of one day tell apart.
EARLIER_RANK_VERSION = "selected-articles-2026-12-04"


def _git(repo: Path, environment: dict[str, str], *args: str) -> str:
    result = subprocess.run(
        fixture_git_command(
            repo,
            "-c",
            "user.name=miztiik",
            "-c",
            "user.email=miztiik@users.noreply.github.com",
            *args,
        ),
        cwd=repo,
        env=environment,
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout


def _git_environment(tmp_path: Path) -> dict[str, str]:
    home = tmp_path / "home"
    home.mkdir()
    return {
        **{
            name: value
            for name, value in os.environ.items()
            if name not in {"GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY"}
        },
        "HOME": str(home),
        "USERPROFILE": str(home),
        "GIT_TERMINAL_PROMPT": "0",
    }


def _register_day(checkout: Path, day: DigestDay, *, index: bool = False) -> list[str]:
    public_root = checkout / "frontend" / "public"
    relative_dir = f"digest/{day.date.replace('-', '/')}"
    digest = public_root / relative_dir / "digest.json"
    _write(digest, day.to_json())
    _write(digest.with_name("run.json"), "{}\n")
    for item in day.items:
        if item.visual is not None:
            _write(digest.with_name(f"{item.item_id}.json"), "{}\n")
    inventory = record_day(public_root, day)
    if index:
        assemble.rebuild_search_index(
            digest_root=public_root / "digest",
            index_root=public_root / "assist" / "index",
            month=day.date[:7],
        )
        inventory = record_month(public_root, day.date[:7])
    return [
        "frontend/public/publication.json",
        *(f"frontend/public/{entry.path}" for entry in inventory.entries),
    ]


def _use_digest_checkout(repo: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(common, "STATE_ROOT", repo / "state")
    monkeypatch.setattr(common, "PUBLIC_ROOT", repo / "frontend" / "public" / "digest")
    monkeypatch.setattr(common, "VAR_ROOT", repo / "backend" / "var" / "run")


def _complete_digest(
    repo: Path, plan: RunPlan, settings: config.Settings, *, commit: str,
) -> WriterIdentity:
    identity = WriterIdentity(
        run_id=plan.run_id, attempt=1, job=ServerJob.ASSEMBLE, shard=0,
        producer="stages.assemble", git_sha=commit,
    )
    (item,) = plan.items
    items = common.VAR_ROOT / plan.date / "items"
    text = f"{item.title}: the agency announced its findings after consulting local utilities."
    article = Article.model_validate({
        "version": Article.schema_version(), "item_id": item.item_id, "url_key": item.url_key,
        "canonical_url": item.canonical_url, "source_id": item.source_id, "tier": item.tier,
        "rank_score": item.rank_score, "status": ArticleStatus.OK, "text": text,
        "word_count": len(text.split()), "fetched_at": plan.generated_at,
        "extractor_version": "recorded", "sanitizer_version": "recorded",
        "section_id": None, "tags": [],
    })
    summary = Summary(
        version=Summary.schema_version(), item_id=item.item_id, url_key=item.url_key,
        title=item.title, status=SummaryStatus.OK, summary=text,
        output_digest=derive_output_digest(text, title=item.title), model_id="test-model",
        generated_at=plan.generated_at,
    )
    write(items / f"{item.item_id}.article.json", article.to_json())
    write(items / f"{item.item_id}.summary.json", summary.to_json())
    with completed_writes.collect() as evidence:
        stage_assemble(plan, settings=settings, commit_sha=commit)
    publication_evidence.save(repo, identity, "assemble", evidence)
    return identity


@pytest.mark.parametrize(("same_day", "conflict"), [
    pytest.param(False, None, id="distinct-queries"),
    pytest.param(False, "url", id="earlier-repeat"),
    pytest.param(True, None, id="append-to-earlier-run"),
    pytest.param(True, "url", id="earlier-run-repeat"),
    pytest.param(True, "capacity", id="earlier-run-day-full"),
])
def test_selected_candidate_checks_published_addresses_without_a_daily_cap(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, same_day: bool, conflict: str | None,
) -> None:
    quiet_git(tmp_path, monkeypatch)
    origin, repo = an_origin(tmp_path, {
        "config/push-retry.json": read_text(CONFIG_DIR / "push-retry.json"),
        "frontend/public/publication.json": PublicationInventory(
            version=PublicationInventory.schema_version(), dates=[]
        ).to_json(),
    })
    base = git(repo, "rev-parse", "HEAD").strip()
    _use_digest_checkout(repo, monkeypatch)
    day = "2026-10-09"
    earlier_day = "2026-10-08"
    selected = "https://example.test/story?item=one%26variant=two"
    distinct = "https://example.test/story?item=one&variant=two"
    result = subprocess.run(
        ["bun", "--no-install", "--no-env-file", "-e", """
import { deriveDigestItemId, deriveUrlKey, DIGEST_SELECTED_ARTICLES_VERSION } from './packages/common-contracts/src/index.ts';
const urls = await Bun.stdin.json();
console.log(JSON.stringify({ rank: `selected-articles-${DIGEST_SELECTED_ARTICLES_VERSION}`,
  ids: urls.map(url => deriveDigestItemId(deriveUrlKey(url))) }));
"""],
        cwd=REPO_ROOT, check=True, capture_output=True, timeout=30,
        input=json.dumps([selected, distinct]).encode(),
    )
    derived = json.loads(result.stdout)
    item = PlannedItem(
        item_id=derived["ids"][0], url_key=derive_url_key(selected), canonical_url=selected,
        source_id="recorded-feed", tier=2, rank_score=1.0, title="Grid planning report",
    )
    now = f"{day}T00:00:00Z"
    plan = RunPlan(
        run_id=f"{day}-10", date=day, generated_at=now, rank_version=derived["rank"],
        shards=1, items=[item],
    )
    settings = config.load(CONFIG_DIR)
    identity = _complete_digest(repo, plan, settings, commit=base)
    request = digest_publish.request_for(
        repo=repo, identity=identity, date=day, plan=plan, settings=settings,
    )
    foreign = plan.model_copy(update={
        "items": [item.model_copy(update={"source_id": "foreign-feed"})],
    })
    with pytest.raises(IntegrityError, match="different planned item"):
        digest_assemble.require_selected_candidate(
            Repository(repo), base, foreign, request, settings=settings, scratch=tmp_path / "foreign",
        )

    rival = tmp_path / "rival"
    git(tmp_path, "clone", "--quiet", str(origin), str(rival))
    url = selected if conflict == "url" else distinct
    url_key = derive_url_key(url)
    earlier_run: RunPlan | None = None
    if same_day:
        # Filed under the id of the other spelling, so in the repeat case only the published
        # addresses can say the new run carries a story the day already has.
        feed = settings.sources.feeds[0]
        earlier_item = PlannedItem(
            item_id=derived["ids"][1], url_key=url_key, canonical_url=url, source_id=feed.id,
            tier=feed.tier, rank_score=1.0, title="Earlier agency report",
        )
        earlier_run = RunPlan(
            run_id=f"{day}-9", date=day, generated_at=now, rank_version=EARLIER_RANK_VERSION,
            shards=1, items=[earlier_item],
        )
        with monkeypatch.context() as earlier_checkout:
            _use_digest_checkout(rival, earlier_checkout)
            earlier_identity = _complete_digest(rival, earlier_run, settings, commit=base)
            prior = digest_publish.deliver(rival, digest_publish.request_for(
                repo=rival, identity=earlier_identity, date=day, plan=earlier_run,
                settings=settings,
            ))
            assert prior.status is Status.LANDED, prior
        if conflict == "capacity":
            full_checkout = tmp_path / "full-edition"
            git(tmp_path, "clone", "--quiet", str(origin), str(full_checkout))
            digest_path = (
                full_checkout / "frontend" / "public" / "digest" / day.replace("-", "/")
                / "digest.json"
            )
            digest_name = digest_path.relative_to(full_checkout).as_posix()
            payload = json.loads(digest_path.read_text(encoding="utf-8"))
            original = payload["items"][0]
            for number in range(639):
                copy = original | {
                    "item_id": f"{original.get('vertical') or 'bulk'}-{number:03}",
                    "source_url": f"https://example.test/prior/{number}",
                }
                payload["items"].append(copy)
            payload["runs"][0]["items_added"] = len(payload["items"])
            payload["items_planned"] = len(payload["items"])
            for vertical in payload.get("verticals") or []:
                vertical["count"] = sum(row["vertical"] == vertical["id"] for row in payload["items"])
                if vertical["desk_count"] is not None:
                    vertical["desk_count"] = sum(
                        (row["desk"] or row["vertical"]) == vertical["id"] for row in payload["items"]
                    )
            full = DigestDay.model_validate(payload)
            assert len(full.items) == 640
            write(digest_path, full.to_json())
            git(full_checkout, "add", digest_name)
            git(full_checkout, "commit", "--quiet", "-m", "prepare full candidate edition")
            git(full_checkout, "push", "--quiet", "origin", "main")
    else:
        row = PublishedRow(
            version=PublishedRow.schema_version(), url_key=url_key, published_on=earlier_day,
            item_id=item.item_id if conflict == "url" else derived["ids"][1],
        )
        ledger.append_published(
            rival / "state", earlier_day, [row],
            identity=identity.model_copy(update={"run_id": f"{earlier_day}-3"}),
        )
        git(rival, "add", "state")
        git(rival, "commit", "--quiet", "-m", "record another published resource")
        git(rival, "push", "--quiet", "origin", "main")

    rival_tip = git(origin, "rev-parse", "main").strip()
    git(repo, "fetch", "--quiet", "origin", "main")
    git(repo, "update-ref", "refs/worktree/publication-input-state", rival_tip)
    if conflict == "url":
        with pytest.raises(IntegrityError):
            digest_publish.request_for(
                repo=repo, identity=identity, date=day, plan=plan, settings=settings,
            )
    else:
        digest_publish.request_for(
            repo=repo, identity=identity, date=day, plan=plan, settings=settings,
        )
    if conflict == "capacity":
        assert len(full.items) + len(plan.items) == 641
        return
    # Deliver the request built before the rival published: it must check again and rebuild.
    delivery = digest_publish.deliver(repo, request)
    if conflict:
        assert delivery.status is Status.INTEGRITY_REFUSED, delivery
        assert git(origin, "rev-parse", "main").strip() == rival_tip
        return
    assert delivery.status is Status.LANDED and delivery.prepared, delivery
    published = f"frontend/public/digest/{day.replace('-', '/')}"
    digest = DigestDay.from_json(git(origin, "show", f"main:{published}/digest.json"))
    expected = {item.item_id: selected}
    if earlier_run is not None:
        (earlier_item,) = earlier_run.items
        expected[earlier_item.item_id] = earlier_item.canonical_url
        previous = DigestDay.from_json(git(origin, "show", f"{rival_tip}:{published}/digest.json"))
        (original,) = previous.items
        new_runs = {ref.run_id: ref.n for ref in digest.runs}
        held = next(row for row in digest.items if row.item_id == original.item_id)
        assert held == original.model_copy(
            update={"introduced_by_run": new_runs[earlier_run.run_id]}
        )
        fragment = assemble.fragment_path(
            Path("state"), date=day, run_id=earlier_run.run_id
        ).as_posix()
        assert git(origin, "rev-parse", f"main:{fragment}") == git(
            origin, "rev-parse", f"{rival_tip}:{fragment}"
        )
        manifest = RunManifest.from_json(git(origin, "show", f"main:{published}/run.json"))
        assert {row.run_id: (row.n, row.rank_version) for row in manifest.runs} == {
            earlier_run.run_id: (new_runs[earlier_run.run_id], EARLIER_RANK_VERSION),
            plan.run_id: (new_runs[plan.run_id], derived["rank"]),
        }
    assert {row.item_id: row.source_url for row in digest.items} == expected


def test_replay_updates_and_removes_only_this_runs_named_entries(tmp_path: Path) -> None:
    local_public = tmp_path / "local" / "public"
    local_state = tmp_path / "local" / "state"
    initialize_inventory(
        local_public,
        seed=PublicationInventory(version=PublicationInventory.schema_version(), dates=[]),
    )
    changed = "series/changed.csv"
    removed = "series/removed.csv"
    untouched = "series/untouched.csv"
    state_name = "feed-health/ours.csv"
    remote_state_name = "feed-health/remote.csv"
    _write(local_public / changed, "old\n")
    _write(local_public / removed, "old\n")
    _write(local_public / untouched, "keep\n")
    _write(local_state / state_name, "old\n")
    record_files(local_public, paths=[changed, removed, untouched])
    record_state_files(local_public, local_state, paths=[state_name])
    before = read_inventory(local_public).to_json()

    _write(local_public / changed, "updated bytes\n")
    (local_public / removed).unlink()
    record_files(local_public, paths=[changed, removed])
    _write(local_state / state_name, "updated state\n")
    record_state_files(local_public, local_state, paths=[state_name])
    delta = capture_publication_delta(before, read_inventory(local_public).to_json())

    origin_public = tmp_path / "origin" / "public"
    origin_state = tmp_path / "origin" / "state"
    initialize_inventory(
        origin_public,
        seed=PublicationInventory(version=PublicationInventory.schema_version(), dates=[]),
    )
    _write(origin_public / changed, "old\n")
    _write(origin_public / removed, "old\n")
    _write(origin_public / untouched, "keep\n")
    _write(origin_public / "series/remote.csv", "remote\n")
    _write(origin_state / state_name, "old\n")
    _write(origin_state / remote_state_name, "other writer\n")
    record_files(origin_public, paths=[changed, removed, untouched, "series/remote.csv"])
    record_state_files(origin_public, origin_state, paths=[state_name, remote_state_name])

    _write(origin_public / changed, "updated bytes\n")
    (origin_public / removed).unlink()
    _write(origin_state / state_name, "updated state\n")
    replay_publication_delta(origin_public, origin_state, delta)

    inventory = read_inventory(origin_public)
    public_entries = {entry.path: entry for entry in inventory.entries if entry.root == "public"}
    state_entries = {entry.path: entry for entry in inventory.entries if entry.root == "state"}
    assert set(public_entries) == {changed, untouched, "series/remote.csv"}
    assert set(state_entries) == {state_name, remote_state_name}
    assert public_entries[changed].bytes == len("updated bytes\n")
    assert state_entries[state_name].bytes == len("updated state\n")
    assert inventory.total_bytes == sum(entry.bytes for entry in public_entries.values())
    assert inventory.total_items == 0


def test_two_checkouts_keep_both_real_publication_updates(
    tmp_path: Path,
) -> None:
    environment = _git_environment(tmp_path)
    origin = tmp_path / "origin.git"
    seed = tmp_path / "seed"
    _git(tmp_path, environment, "init", "--bare", "--initial-branch=main", str(origin))
    _git(tmp_path, environment, "clone", str(origin), str(seed))
    _write(seed / ".gitattributes", read_text(REPO_ROOT / ".gitattributes"))
    delivery = {"name": "Fixture Publisher", "email": "fixture-publisher@example.invalid"}
    _write(seed / "config/data-delivery.json", json.dumps(delivery))
    public_root = seed / "frontend" / "public"
    initialize_inventory(
        public_root,
        seed=PublicationInventory(version=PublicationInventory.schema_version(), dates=[]),
    )
    _git(
        seed, environment, "add", ".gitattributes", "config/data-delivery.json",
        "frontend/public/publication.json",
    )
    _git(seed, environment, "commit", "-m", "seed publication inventory")
    _git(seed, environment, "push", "-u", "origin", "main")

    first = tmp_path / "first"
    second = tmp_path / "second"
    _git(tmp_path, environment, "clone", str(origin), str(first))
    _git(tmp_path, environment, "clone", str(origin), str(second))

    fixture = DigestDay.read(FIXTURES_DIR / "contracts" / "digest-day" / "two-runs.json")
    first_paths = _register_day(first, fixture)
    second_day = fixture.model_copy(
        update={"date": "2026-08-22", "generated_at": "2026-08-22T18:22:05Z"}
    )
    second_paths = _register_day(second, second_day)
    settings = {
        "COMMIT_MESSAGE": "register publication files",
        "NOTHING_STAGED_MESSAGE": "nothing staged",
        "PUSH_FAILED_MESSAGE": "push failed",
        "GITHUB_JOB": "assemble",
    }
    first_result = _run_commit_script(first, environment, first_paths, settings)
    second_result = _run_commit_script(second, environment, second_paths, settings)

    assert first_result.returncode == 0, first_result.stderr
    assert second_result.returncode == 0, second_result.stderr
    assert '"prepared": true' in second_result.stdout
    identity = f"{delivery['name']} <{delivery['email']}>"
    assert _git(
        origin, environment, "log", "--format=%an <%ae>", "main", "-2"
    ).splitlines() == [identity, identity]

    payload = _git(origin, environment, "show", "main:frontend/public/publication.json")
    inventory = PublicationInventory.model_validate_json(payload)
    expected_paths = {
        entry.path
        for root in (first / "frontend" / "public", second / "frontend" / "public")
        for entry in read_inventory(root).entries
    }
    public_entries = [entry for entry in inventory.entries if entry.root == "public"]
    assert {entry.path for entry in public_entries} == expected_paths
    assert inventory.dates == sorted((fixture.date, second_day.date), reverse=True)
    assert inventory.total_items == len(fixture.items) + len(second_day.items)
    assert inventory.total_items > 0
    assert inventory.total_bytes == sum(entry.bytes for entry in public_entries)
    assert inventory.total_bytes > 0
    expected_items = {
        f"digest/{day.date.replace('-', '/')}/digest.json": len(day.items)
        for day in (fixture, second_day)
    }
    assert {entry.path: entry.items for entry in public_entries if entry.items} == expected_items
    assert inventory.total_bytes == sum(
        int(_git(origin, environment, "cat-file", "-s", f"main:frontend/public/{entry.path}"))
        for entry in public_entries
    )
