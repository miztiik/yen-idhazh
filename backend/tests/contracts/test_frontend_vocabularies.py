"""Do the frontend's two closed sets still hold what their Python enums hold?

The other half of the control that replaced the generator. `SERVER_JOB` decides
which machine rows a console route can place, and `WATCHED_FLAG` decides how
many instruction-set chips a machine card draws. Both are copied by hand into
`frontend/src/lib/console/machine/host-types.ts`, and a member that reached one
side and not the other is silent on the page: an unplaced job drops its row,
and a missing flag draws eleven chips where the probe recorded twelve.

Order is asserted as well as membership. The flag chips are drawn in the order
this array holds, so a reordered copy moves the page without moving a fact.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Final, get_args

import pytest
from support.paths import REPO_ROOT, read_text

from idhazh.contracts.base import ServerJob
from idhazh.contracts.ledgers import LEDGER_SEGMENT_PATTERN, Grain, LedgerLifecycleStatus
from idhazh.contracts.machine_panels import WatchedFlag
from idhazh.contracts.pipeline_tests import TRIAL_STATE_PREFIX
from idhazh.contracts.selected_top_story_row import TopStoryReasonKind
from idhazh.contracts.selection_run_row import TopStoriesSelectionMode

pytestmark = pytest.mark.contract

READER: Final[Path] = (
    REPO_ROOT / "frontend" / "src" / "lib" / "console" / "machine" / "host-types.ts"
)
CATALOG: Final[Path] = REPO_ROOT / "packages" / "common-contracts" / "src" / "ledger-catalog.ts"
TRIAL_STATE: Final[Path] = CATALOG.with_name("declare-trial-state-dirname.ts")

#: The two enums, by the name the frontend gives each one.
VOCABULARIES: Final[dict[str, tuple[str, ...]]] = {
    "SERVER_JOB": tuple(member.value for member in ServerJob),
    "WATCHED_FLAG": tuple(member.value for member in WatchedFlag),
}


def members(text: str, name: str) -> tuple[str, ...]:
    """What the frontend's `export const <name> = [...] as const;` holds, in order."""
    found = re.search(rf"export const {name} = \[(.*?)\] as const;", text, re.DOTALL)
    assert found, f"{READER.name} no longer declares {name} as a frozen array"
    return tuple(value for _, value in re.findall(r"""(['"])(.*?)\1""", found[1]))


@pytest.mark.parametrize("name", sorted(VOCABULARIES))
def test_the_frontend_copy_holds_exactly_the_enum_s_members(name: str) -> None:
    assert members(read_text(READER), name) == VOCABULARIES[name], (
        f"{name} in {READER.name} has drifted from the Python enum it copies. "
        "Change both, or neither."
    )


def test_frontend_catalog_vocabularies_match_registry_contract() -> None:
    source = read_text(CATALOG)
    assert members(source, "LEDGER_GRAINS") == tuple(member.value for member in Grain)
    assert members(source, "LEDGER_LIFECYCLE_STATUSES") == tuple(
        member.value for member in LedgerLifecycleStatus
    )
    pattern = re.search(r"""export const LEDGER_SEGMENT_PATTERN = (['"])(.*?)\1;""", source)
    assert pattern is not None
    assert pattern[2] == LEDGER_SEGMENT_PATTERN


def test_top_stories_reader_names_the_producer_vocabularies() -> None:
    source = read_text(
        REPO_ROOT / "frontend" / "src" / "lib" / "console" / "model" / "top-stories-rows.ts"
    )
    assert members(source, "TOP_STORIES_SELECTION_MODES") == get_args(TopStoriesSelectionMode)
    assert members(source, "TOP_STORY_REASON_KINDS") == get_args(TopStoryReasonKind)


def test_typescript_files_trial_runs_under_the_producer_s_folder() -> None:
    found = re.search(r'export const TRIAL_STATE_DIRNAME = "([^"]*)";', read_text(TRIAL_STATE))
    assert found is not None, f"{TRIAL_STATE.name} no longer declares the trial folder"
    assert found[1] == TRIAL_STATE_PREFIX
