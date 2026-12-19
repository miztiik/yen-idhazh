"""What bounds a route that grows every time a run publishes?"""

from __future__ import annotations

import subprocess
from datetime import date, timedelta
from hashlib import sha256
from typing import Final

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, read_text

from idhazh import config
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.file_envelope import Period
from idhazh.contracts.knobs.gardener import CompactionPolicy, DaysWindow, MonthsWindow
from idhazh.contracts.knobs.page_weight import PageWeightConfig
from idhazh.contracts.knobs.windows import months_a_window_can_touch
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, EntryState
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.ledgers import LedgersConfig
from idhazh.ledger import door_folders
from idhazh.ledger.paths import is_planner_ledger

pytestmark = pytest.mark.contract

#: Where the published ledgers sit in the build, as a payload key names them.
LEDGERS: Final = "state/"
LEDGER_REGISTRY: Final = "config/ledgers.json"

#: The most days one calendar month holds. A month is absorbed whole, so a day
#: index holds between `daily_keep_days` and this many entries more.
LONGEST_MONTH_DAYS: Final = 31

#: The committed scores day index grown to 62 entries from its own row counts and
#: sizes, at gzip -5, measured 2026-09-30 through Python 3.14's zlib-ng on Windows.
#: The index the ceilings are checked against must weigh at least this, or they
#: would be checked against one lighter than a real index.
REAL_DAY_INDEX_AT_62_ENTRIES: Final = 662


def index_key(ledger: LedgerName) -> str:
    """The payload key that bounds the indexes under one registered prefix."""
    return f"{LEDGERS}compact/{'/'.join(door_folders(ledger))}/index/"


def an_index(
    ledger: LedgerName, period: Period, entries: int, *,
    include_coverage: bool = False
) -> bytes:
    """An index of `entries` entries, written the way the compaction writes one.

    The row counts and sizes differ from entry to entry, four and six digits wide,
    because repeated values gzip to almost nothing and would make a ceiling look
    safer than it is. Planner entries also carry independent file digests.
    """
    first = date(2026, 1, 1)
    covers = [
        (first + timedelta(days=step)).isoformat()
        if period is Period.DAILY
        else f"{first.year + step // 12}-{step % 12 + 1:02d}"
        for step in range(entries)
    ]
    planner = is_planner_ledger(ledger)
    return (
        CompactIndex.from_period_entries(
            ledger=ledger,
            period=period,
            entries=[
                CompactEntry(covers=cover, rows=0, bytes=0, state=EntryState.EMPTY)
                if include_coverage and step % 2 else CompactEntry(
                    covers=cover,
                    rows=1_000 + step * 7_919 % 9_000,
                    bytes=100_000 + step * 104_729 % 900_000,
                    file_sha256=sha256(cover.encode("ascii")).hexdigest() if planner else None,
                )
                for step, cover in enumerate(covers)
            ],
        )
        .to_json()
        .encode("ascii")
    )


def gzipped(data: bytes) -> int:
    """Use the bundle gate's Node gzip, not the platform-dependent Python compressor."""
    result = subprocess.run(
        [
            "node",
            "-e",
            "const {gzipSync}=require('node:zlib');"
            "const {readFileSync}=require('node:fs');"
            "process.stdout.write(String(gzipSync(readFileSync(0),{level:5}).length));",
        ],
        input=data,
        capture_output=True,
        check=True,
    )
    return int(result.stdout)


def months_kept(policy: CompactionPolicy) -> int:
    """The most month files a monthly window keeps at once."""
    window = policy.monthly_window
    if isinstance(window, MonthsWindow):
        return window.value
    if isinstance(window, DaysWindow):
        return months_a_window_can_touch(window.value)
    if policy.monthly_keep_days is not None:
        return 12 + months_a_window_can_touch(policy.monthly_keep_days)
    raise AssertionError("a published ledger needs a finite month window or yearly packing")


@pytest.mark.parametrize("keep_days", [93, 180, 367])
def test_yearly_packing_bounds_month_files_while_every_row_is_kept(keep_days: int) -> None:
    declared = CompactionPolicy.model_validate_json(
        read_text(CONFIG_DIR / "gardener" / "compact-summary-quality-evals.json")
    )
    policy = CompactionPolicy.model_validate(
        declared.model_dump() | {"monthly_keep_days": keep_days}
    )
    assert policy.monthly_keep_days == keep_days
    assert months_a_window_can_touch(keep_days) == {93: 5, 180: 7, 367: 14}[keep_days]


def test_yearly_packing_waits_until_the_next_january_is_absorbed_and_one_wake_passes() -> None:
    declared = CompactionPolicy.model_validate_json(
        read_text(CONFIG_DIR / "gardener" / "compact-summary-quality-evals.json")
    ).model_dump()
    payload = declared | {
        "daily_keep_days": 45,
        "monthly_window": {"unit": "forever"},
        "monthly_keep_days": 76,
    }
    with pytest.raises(ValidationError, match="set at least 77"):
        CompactionPolicy.model_validate(payload)
    accepted = CompactionPolicy.model_validate(payload | {"monthly_keep_days": 77})
    assert accepted.monthly_keep_days == 77


def test_no_page_number_names_a_route_that_grows_when_a_run_publishes() -> None:
    """This test was the opposite of itself until 2026-09-10, and the inversion is
    the point.

    It used to insist `/archive/` and the three `/console/` routes each carried a
    byte number, on the argument that an unnamed route grows unwatched. What
    actually happened is that those four numbers moved when the pipeline
    published rather than when anybody wrote code, so the gate fired on ordinary
    publishing and the recorded answer was always a bigger number - `/archive/`
    twice in one day on 2026-08-26. Meanwhile `/console/` drifted to 7.2 times
    the page it bounded and stood there four days with the build green. A number
    that cannot tell correct from far-too-loose is not an instrument.

    **The property those numbers were a proxy for is asserted directly**, by
    `frontend/tests/payload-weight.spec.ts`: no document that does not render a
    day may contain a day payload marker. That is the one regression this surface
    has ever had - a layout inlining a day, 313,300 gzipped bytes on 2026-08-26 -
    and the marker check returns the same verdict whatever the archive holds.

    So the assertion is now on absence. `/404` stays, because it
    passes the test in the name: it moves only when a person edits source, never
    when a run appends a day. Maintainer ruling, 2026-09-10.
    """
    committed = AppConfig.from_json(read_text(CONFIG_DIR / "idhazh.json"))
    ceilings = committed.page_weight.ceilings_bytes

    assert PageWeightConfig().ceilings_bytes == {}, "the model default must stay empty"
    assert ceilings["/404"] > 0
    for route in ("/archive/", "/console/", "/console/model/", "/console/machine/"):
        assert route not in ceilings, (
            f"{route} has a byte number again. Its weight moves when the pipeline "
            "publishes, so the number has to move too, and the only way past it is to "
            "type a bigger one - which is what got these four deleted. The regression "
            "worth catching here is a day payload inlined by a layout, and "
            "frontend/tests/payload-weight.spec.ts asserts that directly."
        )


def test_the_committed_config_caps_what_a_cold_console_load_fetches() -> None:
    """Active payload ceilings fit the retained cold-load bound.

    The retired telemetry ceiling has no term in the sum. Native index and
    registry ceilings remain checked independently.
    """
    committed = AppConfig.from_json(read_text(CONFIG_DIR / "idhazh.json"))
    weight = committed.page_weight
    payloads = weight.payload_ceilings_bytes

    assert PageWeightConfig().payload_ceilings_bytes == {}, "the model default must stay empty"
    assert PageWeightConfig().cold_console_load_bytes == 0, "the model default must stay empty"

    assert "telemetry/" not in payloads, "retired projections must not retain a ceiling"
    for path in ("console/band.json",):
        assert path in payloads, (
            f"{path} is fetched by a reader's browser and has no ceiling - the bundle "
            "gate cannot fail a file nobody named, so this one would grow unwatched"
        )

    assert LEDGER_REGISTRY in payloads, (
        "the data explorer fetches config/ledgers.json, so it needs its own payload "
        "ceiling even though a cold opening of /console/ does not fetch it"
    )
    assert payloads[LEDGER_REGISTRY] >= 2 * gzipped((CONFIG_DIR / "ledgers.json").read_bytes())

    # The worst case a run of N consecutive days can land in, because February is
    # the shortest month there is. Mirrors the arithmetic in bundle-gate.mjs: a key
    # naming a file counts once, a key naming a directory of month shards once a
    # month the window touches, and a key under `state/` not at all, because no
    # cold opening of `/console/` fetches a published ledger.
    window = committed.console.default_window_days
    months_touched = 1 + -(-(window - 1) // 28)
    worst = sum(
        ceiling * (months_touched if path.endswith("/") else 1)
        for path, ceiling in payloads.items()
        if not path.startswith(LEDGERS) and path != LEDGER_REGISTRY
    )
    assert weight.cold_console_load_bytes >= worst, (
        "a cold load of every payload sitting exactly on its own ceiling is already "
        f"over cold_console_load_bytes ({worst} against "
        f"{weight.cold_console_load_bytes}) - the two gates contradict each other"
    )
    assert {
        path for path in payloads if not path.startswith(LEDGERS) and path != LEDGER_REGISTRY
    } == {"console/band.json"}, "no monthly public projection remains in the cold-load sum"


def test_every_published_ledger_bounds_its_indexes_at_twice_their_longest() -> None:
    """A browser reads a published ledger's indexes first, and config sets their length.

    A day index holds at most `daily_keep_days` plus 31 entries, because a month
    is absorbed whole, and a month index at most the months `monthly_window`
    keeps. So each published ledger's index key has to be at least twice the
    heavier of the two at that length. Raising `daily_keep_days` without raising
    the key fails here, in the commit that raised it, rather than in the gate on
    some later pull request.
    """
    committed = AppConfig.from_json(read_text(CONFIG_DIR / "idhazh.json"))
    ledgers = LedgersConfig.from_json(read_text(CONFIG_DIR / "ledgers.json")).data_explorer_ledgers
    payloads = committed.page_weight.payload_ceilings_bytes
    tasks = config.load_gardener(CONFIG_DIR).tasks

    bounded = sorted(path for path in payloads if path.startswith(LEDGERS))
    assert bounded == sorted(index_key(ledger) for ledger in ledgers), (
        "every explorer-enabled ledger has one payload key for its index directory, and no "
        "other ledger has one: a ledger without a key ships indexes no gate weighs, and "
        "a key for a ledger without consent names nothing in the build"
    )
    for ledger in ledgers:
        policy = tasks.get(config.compaction_task(ledger))
        assert isinstance(policy, CompactionPolicy), (
            f"{ledger.value} is enabled for the explorer and no compaction task writes its indexes"
        )
        days = policy.daily_keep_days + LONGEST_MONTH_DAYS
        months = months_kept(policy)
        heaviest = max(
            gzipped(an_index(ledger, period, size, include_coverage=mixed))
            for period, size in ((Period.DAILY, days), (Period.MONTHLY, months))
            for mixed in (False, True)
        )
        assert payloads[index_key(ledger)] >= 2 * heaviest, (
            f"{index_key(ledger)} is capped at {payloads[index_key(ledger)]} bytes, and "
            f"its day index can hold {days} entries, {heaviest} bytes at gzip -5. The "
            "cap is at least twice that, so raise it with the knob that grew the index"
        )


def test_the_index_the_ceilings_are_checked_against_weighs_what_a_real_one_does() -> None:
    """A made-up index that gzips better than a real one would pass a cap that is too low."""
    assert (
        gzipped(an_index(LedgerName.SUMMARY_QUALITY_EVALS, Period.DAILY, 62))
        >= REAL_DAY_INDEX_AT_62_ENTRIES
    )


def test_a_page_ceiling_bounds_a_route_and_bounds_it_above_zero() -> None:
    """A ceiling of zero passes nothing and a key that is not a route bounds nothing."""
    with pytest.raises(ValueError, match="above zero"):
        PageWeightConfig(ceilings_bytes={"/404": 0})
    with pytest.raises(ValueError, match="is not a route"):
        PageWeightConfig(ceilings_bytes={"404": 2475})


def test_a_payload_ceiling_bounds_a_path_in_the_build() -> None:
    """The leading slash is what tells the two objects apart.

    A route ceiling has one and a payload ceiling does not, so a number typed
    into the wrong object is refused by shape here rather than discovered later
    as a gate quietly checking nothing.
    """
    with pytest.raises(ValueError, match="above zero"):
        PageWeightConfig(payload_ceilings_bytes={"telemetry/": 0})
    with pytest.raises(ValueError, match="is a route, not a path"):
        PageWeightConfig(payload_ceilings_bytes={"/telemetry/": 500_000})
    with pytest.raises(ValueError, match="not a relative POSIX path"):
        PageWeightConfig(payload_ceilings_bytes={"telemetry\\2026-09.csv": 500_000})
    with pytest.raises(ValueError, match="not a relative POSIX path"):
        PageWeightConfig(payload_ceilings_bytes={"../telemetry/": 500_000})
