"""Does the real commit loop keep both writers' named publication entries?"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
from dataclasses import replace
from pathlib import Path

import pytest
from fixture_git import command as fixture_git_command
from gardener._garden import an_origin, git, quiet_git, write
from support.paths import CONFIG_DIR, FIXTURES_DIR, REPO_ROOT, read_text

from idhazh import assemble, completed_writes, config, ledger, rank
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import ServerJob, derive_output_digest, derive_url_key
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.run_manifest import RunManifest
from idhazh.contracts.run_plan import PlannedItem, RunPlan, SelectedInputBinding, VerticalPlan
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
from utilities import digest_publish, publication_evidence
from utilities.publication_conflict import capture_publication_delta, replay_publication_delta
from utilities.publication_request import IntegrityError
from utilities.publish_to_repo import Status

from ._harness import _run_commit_script, _write

pytestmark = pytest.mark.workflow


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
    ledger.persist(
        common.STATE_ROOT, [plan], ledger=LedgerName.DIGEST_RUN_PLAN, covers=plan.date,
        identity=identity.model_copy(update={"job": ServerJob.PLAN, "producer": "stages.plan"}),
    )
    (item,) = plan.items
    items = common.VAR_ROOT / plan.date / "items"
    text = f"{item.title}: the agency announced its findings after consulting local utilities."
    labels: dict[str, object] = (
        {"vertical": item.vertical, "source_url": item.source_url, "carried_by": item.carried_by}
        if item.vertical else {"section_id": None, "tags": []}
    )
    article = Article.model_validate({
        "version": Article.schema_version(), "item_id": item.item_id, "url_key": item.url_key,
        "canonical_url": item.canonical_url, "source_id": item.source_id, "tier": item.tier,
        "rank_score": item.rank_score, "status": ArticleStatus.OK, "text": text,
        "word_count": len(text.split()), "fetched_at": plan.generated_at,
        "extractor_version": "recorded", "sanitizer_version": "recorded", **labels,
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
    pytest.param(True, None, id="append-to-legacy-day"),
    pytest.param(True, "url", id="legacy-repeat"),
    pytest.param(True, "capacity", id="legacy-day-full"),
])
def test_selected_candidate_checks_published_addresses_and_day_capacity(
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
    earlier = "2026-10-08"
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
    checksum = hashlib.sha256(result.stdout).hexdigest()
    plan = RunPlan(
        version=RunPlan.schema_version(), run_id=f"{day}-10", date=day, generated_at=now,
        shards=1, items=[item], selected_input=SelectedInputBinding(
            producer_sha=base, attempt=1, config_sha256=checksum, artifact_sha256=checksum,
            rank_version=derived["rank"],
        ),
    )
    settings = config.load(CONFIG_DIR)
    if conflict == "capacity":
        run = type(settings.app.run).model_validate(
            settings.app.run.model_dump() | {"safety_ceiling_per_day": len(plan.items)}
        )
        settings = replace(settings, app=settings.app.model_copy(update={"run": run}))
    identity = _complete_digest(repo, plan, settings, commit=base)
    request = digest_publish.request_for(repo=repo, identity=identity, date=day, settings=settings)

    rival = tmp_path / "rival"
    git(tmp_path, "clone", "--quiet", str(origin), str(rival))
    url = selected if conflict == "url" else distinct
    url_key = derive_url_key(url)
    legacy: RunPlan | None = None
    if same_day:
        feed = settings.sources.feeds[0]
        legacy_vertical = "world"
        legacy_item = PlannedItem(
            item_id=rank.item_id(legacy_vertical, url_key), url_key=url_key, canonical_url=url,
            source_url=url, source_id=feed.id, tier=feed.tier, rank_score=1.0,
            title="Legacy agency report", vertical=legacy_vertical,
        )
        legacy = RunPlan(
            version=RunPlan.schema_version(), run_id=f"{day}-9", date=day, generated_at=now,
            shards=1, items=[legacy_item], verticals=[
                VerticalPlan(id=legacy_vertical, considered=1, planned=1, eligible_feeds=1)
            ],
        )
        with monkeypatch.context() as legacy_checkout:
            _use_digest_checkout(rival, legacy_checkout)
            legacy_identity = _complete_digest(rival, legacy, settings, commit=base)
            prior = digest_publish.deliver(rival, digest_publish.request_for(
                repo=rival, identity=legacy_identity, date=day, settings=settings,
            ))
            assert prior.status is Status.LANDED, prior
    else:
        row = PublishedRow(
            version=PublishedRow.schema_version(), url_key=url_key, published_on=earlier,
            item_id=item.item_id if conflict == "url" else derived["ids"][1],
        )
        ledger.append_published(
            rival / "state", earlier, [row],
            identity=identity.model_copy(update={"run_id": f"{earlier}-3"}),
        )
        git(rival, "add", "state")
        git(rival, "commit", "--quiet", "-m", "record another published resource")
        git(rival, "push", "--quiet", "origin", "main")

    rival_tip = git(origin, "rev-parse", "main").strip()
    git(repo, "fetch", "--quiet", "origin", "main")
    git(repo, "update-ref", "refs/worktree/publication-input-state", rival_tip)
    if conflict:
        with pytest.raises(IntegrityError):
            digest_publish.request_for(repo=repo, identity=identity, date=day, settings=settings)
    else:
        digest_publish.request_for(repo=repo, identity=identity, date=day, settings=settings)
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
    if legacy is not None:
        (legacy_item,) = legacy.items
        expected[legacy_item.item_id] = legacy_item.canonical_url
        previous = DigestDay.from_json(git(origin, "show", f"{rival_tip}:{published}/digest.json"))
        (original,) = previous.items
        new_runs = {ref.run_id: ref.n for ref in digest.runs}
        held = next(row for row in digest.items if row.item_id == original.item_id)
        assert held == original.model_copy(update={"introduced_by_run": new_runs[legacy.run_id]})
        fragment = assemble.fragment_path(Path("state"), date=day, run_id=legacy.run_id).as_posix()
        assert git(origin, "rev-parse", f"main:{fragment}") == git(
            origin, "rev-parse", f"{rival_tip}:{fragment}"
        )
        manifest = RunManifest.from_json(git(origin, "show", f"main:{published}/run.json"))
        assert {row.run_id: (row.n, row.rank_version) for row in manifest.runs} == {
            legacy.run_id: (new_runs[legacy.run_id], rank.RANK_VERSION),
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
