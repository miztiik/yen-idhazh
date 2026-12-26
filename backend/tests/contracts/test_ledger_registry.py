"""The registry names every ledger and holds every address and ownership rule.

The family checks sit beside them. A family is one top-level folder under
`state/` and carries the lifecycle status, so each refusal below is a registry
that would give one folder two answers.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Final

import pytest
from pydantic import ValidationError

from idhazh.contracts.base import ServerJob
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import Grain, LedgerEntry, LedgersConfig
from idhazh.ledger_registry import REGISTRY_FILENAME, STATE_DIRNAME, registry_entries
from idhazh.telemetry.traces import committed_trace_path, committed_trace_relpath

pytestmark = pytest.mark.contract

REPO_ROOT: Final = Path(__file__).resolve().parents[3]
REGISTRY: Final = REPO_ROOT / "config" / REGISTRY_FILENAME

A_DAY: Final = "2026-09-18"
STATE: Final = Path(STATE_DIRNAME)

#: What each builder answered before the registry existed: the POSIX form, the
#: path under a state root named `state`, and the whole-tree directory a reader
#: walks. `None` where the old module offered no such function.
#:
#: Computed from the native declaration in
#: `packages/ledger-file-writer/src/declare-ledger-settlement.ts` by reading those
#: functions, so a row here is the old answer rather than a reading of it.
#:
AT_THE_BASE: Final[dict[str, tuple[str | None, str | None, str | None]]] = {
    "SEEN": ("state/seen/2026/09/18.csv", "state/seen/2026/09/18.csv", "state/seen"),
    "FEED_HEALTH": (
        "state/feed-health/2026/09/18",
        "state/feed-health/2026/09/18",
        "state/feed-health",
    ),
    "ITEM_HEALTH": (
        "state/item-health/2026/09/18",
        "state/item-health/2026/09/18",
        "state/item-health",
    ),
    "HOST_FINGERPRINT": (
        "state/host-fingerprint/2026/09/18",
        "state/host-fingerprint/2026/09/18",
        "state/host-fingerprint",
    ),
    "SUMMARY_QUALITY_EVALS": (
        "state/scores/2026/09/18",
        "state/scores/2026/09/18",
        "state/scores",
    ),
    "PUBLISHED": (
        "state/published/2026/09/18.csv",
        "state/published/2026/09/18.csv",
        "state/published",
    ),
    "COUNTERFACTUAL_SCORES": (
        "state/counterfactual-scores/2026/09/18",
        "state/counterfactual-scores/2026/09/18",
        "state/counterfactual-scores",
    ),
    # The three below were never in the old ledger module. Each row is what its
    # owning module built before the registry took its address: the trace day
    # directory and the trace root from `telemetry.traces` and `retention`, the
    # record and its root from `day_metrics`, and the day's blocks and their root
    # from `assemble` and `retention`.
    "TRACES": (
        "state/traces/2026/09/18",
        "state/traces/2026/09/18",
        "state/traces",
    ),
    "DAY_METRICS": (
        "state/day-metrics/2026/09/18.json",
        "state/day-metrics/2026/09/18.json",
        "state/day-metrics",
    ),
    "DIGEST_FRAGMENTS": (
        "state/digest-fragments/2026/09/18",
        "state/digest-fragments/2026/09/18",
        "state/digest-fragments",
    ),
}

#: What the trace and digest-fragment maintainers built for one fixed writer on `A_DAY`,
#: file name included, read by calling the maintainer's own function before it was
#: pointed at the registry.
A_RUN: Final = "2026-09-18-35786586868"
OWNER_BUILT_AT_THE_BASE: Final[dict[str, str]] = {
    "trace": "state/traces/2026/09/18/2026-09-18-1-1-work-00.jsonl",
}

#: The period each grain is asked for, so one table drives every builder check.
COVERS: Final[dict[Grain, str]] = {
    Grain.DAY_FILE: A_DAY,
    Grain.DAY_TREE: A_DAY,
}

#: The ledgers that file under `state/raw/` and `state/compact/` through the door.
#: They have no registry address now - the three registry builders refuse them by
#: name - so they have no row above. The gardener was never a CSV tree; the feed
#: retirements and the cleanup record were, and the one-shot migration that moved
#: them spells where they sat.
ENTRIES: Final = registry_entries(LedgersConfig.from_json(REGISTRY.read_text(encoding="utf-8")))
THROUGH_THE_DOOR: Final = frozenset(
    member for member, entry in ENTRIES.items() if entry.grain is Grain.RAW_AND_COMPACT
)
#: Every ledger the registry still builds an address for: one flat file, a day
#: file, a day folder or a stamped file, none of them CSV.
REGISTRY_ADDRESSED: Final = [member for member in LedgerName if member not in THROUGH_THE_DOOR]


def _registry_path(root: Path, member: LedgerName, covers: str) -> Path:
    entry = ENTRIES[member]
    path = root.joinpath(*entry.prefix)
    if entry.grain in {Grain.DAY_FILE, Grain.DAY_TREE}:
        path = path.joinpath(*covers.split("-"))
    if entry.suffix is not None:
        path = path.with_name(f"{path.name}{entry.suffix}")
    return path


def _registry_relpath(member: LedgerName, covers: str) -> str:
    return _registry_path(Path(STATE_DIRNAME), member, covers).as_posix()


def _registry_tree_root(root: Path, member: LedgerName) -> Path:
    return root.joinpath(*ENTRIES[member].prefix)


def a_registry(families: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """The committed registry as a payload, with its family list optionally replaced."""
    held: dict[str, Any] = json.loads(REGISTRY.read_text(encoding="utf-8"))
    if families is not None:
        held["families"] = families
    return held


def committed_families() -> list[dict[str, Any]]:
    """The family list as the file holds it."""
    families: list[dict[str, Any]] = a_registry()["families"]
    return families


def a_family(name: str) -> dict[str, Any]:
    """One committed family, as the file holds it."""
    return next(family for family in committed_families() if family["name"] == name)


def without(*names: str) -> list[dict[str, Any]]:
    """The committed families, less the ones named."""
    return [family for family in committed_families() if family["name"] not in names]


def test_the_committed_registry_loads_and_names_each_ledger() -> None:
    """The file the build reads passes the registry's own ledger checks."""
    LedgersConfig.from_json(REGISTRY.read_text(encoding="utf-8"))


def test_explorer_catalog_derives_eligible_names_from_registry_order() -> None:
    payload = a_registry()
    families = list(reversed(payload["families"]))
    selected = {
        LedgerName.ITEM_HEALTH.value,
        LedgerName.FEED_INGEST_PLAN_SELECTED_ARTICLES.value,
    }
    for family in families:
        for entry in family["ledgers"]:
            entry["publish_to_data_explorer"] = entry["name"] in selected

    registry = LedgersConfig.model_validate(payload | {"families": families})
    assert registry.data_explorer_ledgers == (
        LedgerName.ITEM_HEALTH,
        LedgerName.FEED_INGEST_PLAN_SELECTED_ARTICLES,
    )


@pytest.mark.parametrize("value", [None, 0, 1, "true", "false", [], {}])
def test_explorer_consent_refuses_non_boolean_values(value: Any) -> None:
    payload = a_registry()
    payload["families"][0]["ledgers"][0]["publish_to_data_explorer"] = value
    with pytest.raises(ValidationError, match="publish_to_data_explorer"):
        LedgersConfig.model_validate(payload)


def test_explorer_consent_has_no_default() -> None:
    payload = a_registry()
    del payload["families"][0]["ledgers"][0]["publish_to_data_explorer"]
    with pytest.raises(ValidationError, match="publish_to_data_explorer"):
        LedgersConfig.model_validate(payload)


def test_explorer_consent_refuses_non_compact_grains() -> None:
    payload = a_registry()
    for family in payload["families"]:
        for entry in family["ledgers"]:
            if entry["grain"] != Grain.RAW_AND_COMPACT:
                entry["publish_to_data_explorer"] = True
    with pytest.raises(ValidationError, match="not raw-and-compact"):
        LedgersConfig.model_validate(payload)


@pytest.mark.parametrize("status", ["paused", "retired"])
def test_explorer_consent_is_independent_of_family_lifecycle(status: str) -> None:
    payload = a_registry()
    payload["families"][0]["lifecycle_status"] = status
    payload["families"][0]["ledgers"][0]["publish_to_data_explorer"] = True
    held = LedgersConfig.model_validate(payload).families[0].ledgers[0]
    assert held.publish_to_data_explorer is True


def test_a_ledger_with_no_entry_stops_the_build_naming_it() -> None:
    """The refusal that replaces the hand-coded set, proved able to fire.

    A ledger left out of the old Python set was a directory the trial-tree
    cleanup silently emptied. Here it is a payload that will not validate, and the
    message names the ledger an operator has to add.
    """
    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(a_registry(without(LedgerName.ITEM_HEALTH.value)))

    assert "no entry for item-health" in str(refusal.value)


#: The two ledgers that hold the judge's pair verdicts and the history of its two thresholds.
PAIR_AND_THRESHOLD_LEDGERS: Final = (
    LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS,
    LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY,
)


def test_task_performance_files_under_its_own_prefix_and_opts_into_the_explorer() -> None:
    member = LedgerName.TASK_PERFORMANCE
    held = ENTRIES[member]
    registry = LedgersConfig.from_json(REGISTRY.read_text(encoding="utf-8"))

    assert held.grain is Grain.RAW_AND_COMPACT
    assert held.prefix == (member.value,)
    assert member in registry.data_explorer_ledgers


@pytest.mark.parametrize("member", PAIR_AND_THRESHOLD_LEDGERS, ids=lambda m: m.value)
def test_a_judge_ledger_files_inside_its_family_and_offers_itself_to_the_explorer(
    member: LedgerName,
) -> None:
    held = ENTRIES[member]

    assert (held.grain, held.prefix, held.publish_to_data_explorer) == (
        Grain.RAW_AND_COMPACT,
        ("content-similarity-judge", member.value),
        True,
    )
    registry = LedgersConfig.from_json(REGISTRY.read_text(encoding="utf-8"))
    assert member in registry.data_explorer_ledgers


@pytest.mark.parametrize("member", PAIR_AND_THRESHOLD_LEDGERS, ids=lambda m: m.value)
def test_a_registry_copy_missing_one_of_these_entries_is_refused_naming_it(
    member: LedgerName,
) -> None:
    """The oracle for a ledger's registration: drop its one entry and the build will not load."""
    judge = a_family("content-similarity-judge")
    remaining = [held for held in judge["ledgers"] if held["name"] != member.value]
    assert len(remaining) == len(judge["ledgers"]) - 1, "the family never listed this ledger"

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(
            a_registry([{**judge, "ledgers": remaining}, *without("content-similarity-judge")])
        )

    assert f"no entry for {member.value}" in str(refusal.value)


def test_a_ledger_named_twice_stops_the_build_naming_it() -> None:
    """Two entries for one ledger are two answers, and nothing chooses between them."""
    seen = a_family(LedgerName.SEEN.value)
    doubled = {**seen, "ledgers": [*seen["ledgers"], dict(seen["ledgers"][0])]}

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(a_registry([doubled, *without(LedgerName.SEEN.value)]))

    assert "seen has more than one entry" in str(refusal.value)


def test_an_entry_for_no_ledger_is_refused_by_the_name_it_carries() -> None:
    """The other half of the bijection: a name nobody declared."""
    seen = a_family(LedgerName.SEEN.value)
    invented = {
        **seen,
        "ledgers": [*seen["ledgers"], {**seen["ledgers"][0], "name": "a-ledger-nobody-declared"}],
    }

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(a_registry([invented, *without(LedgerName.SEEN.value)]))

    assert "a-ledger-nobody-declared" in str(refusal.value)


def test_a_family_named_twice_stops_the_build_naming_it() -> None:
    """Two lists for one folder would give that folder two statuses.

    The judge's ledgers split across two families of one name, so every
    ledger is still listed exactly once and only the family repeats.
    """
    judge = a_family("content-similarity-judge")
    halves = [
        {**judge, "ledgers": judge["ledgers"][:1]},
        {**judge, "ledgers": judge["ledgers"][1:]},
    ]

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(a_registry([*halves, *without("content-similarity-judge")]))

    assert "family content-similarity-judge is listed more than once" in str(refusal.value)


def test_a_ledger_listed_in_two_families_stops_the_build_naming_both() -> None:
    """A ledger in two families takes two statuses, and nothing chooses between them."""
    health = a_family(LedgerName.FEED_HEALTH.value)
    widened = {
        **health,
        "ledgers": [*health["ledgers"], dict(a_family(LedgerName.SEEN.value)["ledgers"][0])],
    }

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(a_registry([widened, *without(LedgerName.FEED_HEALTH.value)]))

    assert "seen is listed in families feed-health and seen" in str(refusal.value)


def test_a_ledger_outside_its_familys_folder_stops_the_build_naming_it() -> None:
    """A family is the folder its ledgers sit in, so a ledger filed elsewhere is refused.

    A ledger moved into another family's list would sit under the wrong status.
    """
    judge = a_family("content-similarity-judge")
    traces = a_family("traces")["ledgers"][0]
    moved = {**judge, "ledgers": [*judge["ledgers"], dict(traces)]}

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(
            a_registry([moved, *without("content-similarity-judge", "traces")])
        )

    assert (
        "traces sits at state/traces/ and is listed in family content-similarity-judge"
    ) in str(refusal.value)


def test_a_ledger_with_no_folder_is_refused() -> None:
    """Every family is a folder under `state/`, so no ledger sits loose at its top."""
    judge = a_family("content-similarity-judge")
    loose = [{**judge["ledgers"][0], "prefix": []}, *judge["ledgers"][1:]]

    with pytest.raises(ValidationError, match="has no prefix, so its files would sit loose"):
        LedgersConfig.model_validate(
            a_registry([{**judge, "ledgers": loose}, *without("content-similarity-judge")])
        )


def test_a_member_named_for_the_wrong_place_stops_the_build_naming_it() -> None:
    """The name rule, proved able to fire by filing one ledger inside another family.

    `day-metrics` moves under the judge's folder, so every other rule still holds
    and `LedgerName.DAY_METRICS` becomes the one name that no longer says where
    it sits. It is a ledger the registry still builds an address for: a ledger
    filed under the two roots is refused first for a prefix that is not its name.
    """
    judge = a_family("content-similarity-judge")
    metrics = a_family(LedgerName.DAY_METRICS.value)["ledgers"][0]
    nested = {**metrics, "prefix": ["content-similarity-judge", LedgerName.DAY_METRICS.value]}
    widened = {**judge, "ledgers": [*judge["ledgers"], nested]}

    with pytest.raises(ValidationError) as refusal:
        LedgersConfig.model_validate(
            a_registry(
                [widened, *without("content-similarity-judge", LedgerName.DAY_METRICS.value)]
            )
        )

    assert "LedgerName.DAY_METRICS should be CONTENT_SIMILARITY_JUDGE_DAY_METRICS" in str(
        refusal.value
    )


@pytest.mark.parametrize("member", REGISTRY_ADDRESSED, ids=lambda m: m.value)
def test_a_ledger_sits_where_it_sat_before_the_registry(member: LedgerName) -> None:
    """Path parity, extension included, against the module git holds at the base."""
    old_relpath, old_path, _ = AT_THE_BASE[member.name]
    covers = COVERS[ENTRIES[member].grain]

    if old_path is not None:
        assert _registry_path(STATE, member, covers).as_posix() == old_path
    if old_relpath is not None:
        assert _registry_relpath(member, covers) == old_relpath


@pytest.mark.parametrize("member", REGISTRY_ADDRESSED, ids=lambda m: m.value)
def test_a_day_tree_root_is_where_it_was(member: LedgerName) -> None:
    """Tree-root parity, the nested trees included."""
    _, _, old_root = AT_THE_BASE[member.name]

    assert old_root is not None
    assert _registry_tree_root(STATE, member).as_posix() == old_root


def test_the_two_forms_of_one_address_agree() -> None:
    """`path` and `relpath` are the same answer, so neither can drift alone."""
    root = Path("anywhere")
    for member in REGISTRY_ADDRESSED:
        covers = COVERS[ENTRIES[member].grain]
        under = _registry_path(root, member, covers).relative_to(root).as_posix()
        assert _registry_relpath(member, covers) == f"{STATE_DIRNAME}/{under}"


def test_the_owners_build_the_paths_they_built_before() -> None:
    """Each maintainer now composes its address from the registry, and lands on the same bytes.

    The parity table above holds each ledger's directory. This holds the whole
    file name as well, because a maintainer mints a name inside that directory
    and the name is where a writer and a reader would part company.
    """
    built = {
        "trace": committed_trace_path(
            STATE, run_id="2026-09-18-1", attempt=1, job=ServerJob.WORK, shard=0
        ),
    }
    spelled = {
        "trace": committed_trace_relpath(
            run_id="2026-09-18-1", attempt=1, job=ServerJob.WORK, shard=0
        ),
    }

    assert {what: where.as_posix() for what, where in built.items()} == OWNER_BUILT_AT_THE_BASE
    for what, relpath in spelled.items():
        assert relpath == OWNER_BUILT_AT_THE_BASE[what]


@pytest.mark.parametrize(
    ("grain", "suffix"),
    [
        (Grain.DAY_FILE, ".json"),
        (Grain.DAY_TREE, None),
        (Grain.RAW_AND_COMPACT, None),
    ],
)
def test_a_grain_accepts_its_suffix_and_refuses_the_other_shape(
    grain: Grain, suffix: str | None
) -> None:
    """Construct each valid shape and make its suffix rule refuse an edit."""
    payload = {
        "name": LedgerName.ITEM_HEALTH,
        "grain": grain,
        "prefix": ("item-health",),
        "publish_to_data_explorer": False,
        "suffix": suffix,
    }
    entry = LedgerEntry.model_validate(payload)
    assert entry.suffix == suffix

    wrong_suffix = ".json" if suffix is None else None
    with pytest.raises(ValidationError, match=r"suffix must be"):
        LedgerEntry.model_validate(payload | {"suffix": wrong_suffix})


def test_a_ledger_under_the_two_roots_has_no_suffix_address() -> None:
    """Raw-and-compact entries carry a prefix and leave their physical file name to the writer."""
    assert {
        LedgerName.GARDENER,
        LedgerName.FEED_RETIREMENTS,
        LedgerName.VISUAL_PRUNES,
    } <= THROUGH_THE_DOOR
    for member in sorted(THROUGH_THE_DOOR):
        assert ENTRIES[member].grain is Grain.RAW_AND_COMPACT
        assert ENTRIES[member].suffix is None


def test_a_door_ledger_that_is_its_own_family_keeps_its_own_prefix() -> None:
    """A self-family ledger stays at `<root>/<name>/`, not a nested spelling."""
    gardener = a_family(LedgerName.GARDENER.value)
    moved = {**gardener, "ledgers": [{**gardener["ledgers"][0], "prefix": ["gardener", "x"]}]}

    with pytest.raises(ValidationError, match="is its own family"):
        LedgersConfig.model_validate(a_registry([moved, *without(LedgerName.GARDENER.value)]))


def test_a_nested_door_ledger_prefix_must_end_with_its_value() -> None:
    """The envelope keeps the ledger value, so the folder ends with that value too."""
    judge = a_family("content-similarity-judge")
    verdicts = next(
        held
        for held in judge["ledgers"]
        if held["name"] == LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS.value
    )
    moved = {
        **judge,
        "ledgers": [
            *[held for held in judge["ledgers"] if held is not verdicts],
            {**verdicts, "prefix": ["content-similarity-judge", "deep"]},
        ],
    }

    with pytest.raises(ValidationError, match="not pair-verdicts"):
        LedgersConfig.model_validate(a_registry([moved, *without("content-similarity-judge")]))


def test_only_the_trace_and_the_digest_fragment_file_as_a_day_directory() -> None:
    """The two day directories are named, so a third is a decision rather than an accident.

    A trace is JSON lines and a run's block of a day is one JSON file, so
    neither has rows for a settlement key to repeat: both are day directories a
    writer files into. A third day directory fails here until somebody decides
    what settles its rows.
    """
    day_directories = {
        member for member, entry in ENTRIES.items() if entry.grain is Grain.DAY_TREE
    }

    assert day_directories == {LedgerName.TRACES, LedgerName.DIGEST_FRAGMENTS}


def test_an_entry_that_walks_out_of_state_is_refused() -> None:
    """A prefix segment is one directory name, so a config cannot address a parent."""
    seen = a_family(LedgerName.SEEN.value)
    escaping = {**seen, "ledgers": [{**seen["ledgers"][0], "prefix": ["..", "elsewhere"]}]}

    with pytest.raises(ValidationError, match="it never leaves state/"):
        LedgersConfig.model_validate(a_registry([escaping, *without(LedgerName.SEEN.value)]))
