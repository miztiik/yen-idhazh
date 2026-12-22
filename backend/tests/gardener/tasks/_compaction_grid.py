"""Which cases does the grid that holds the TypeScript compaction decisions to the Python ones ask?

Every case is generated here as a literal, so nothing is read from a file (CLAUDE.md section 12), and the same case
goes to Python and to TypeScript. A family is one decision: the marks, the periods a wake chooses, what a first day
run looks back over, which years expire, where an absent index is looked for, how raw days are told apart, the idle
word, what fits a download budget, an index from its entries and what a pass took.

Each family is asked three ways: the cases the Python tests name, each one a case of its own; a product over the calendar
edges (month ends, leap days, a year end, a January, the first and last day of a month, a century that is no leap
year) wherever the family is small enough; and a seeded draw over the larger families, stratified by wake and
declaration so no wake or declaration is left out. The draw is seeded, so a failure names a case that comes back.
"""

from __future__ import annotations

import random
from datetime import date, timedelta
from typing import Any, Final

SEED: Final = 20261222

#: The wakes the grid asks on: month and year ends, leap days, the 45th, 63rd and 93rd day after a period ends, and a century.
TODAYS: Final = (
    "2026-01-01", "2026-01-31", "2026-02-28", "2026-03-01", "2026-03-17", "2026-03-18", "2026-04-30", "2026-06-30",
    "2026-07-01", "2026-10-04", "2026-11-14", "2026-11-15", "2026-12-31", "2027-01-01", "2027-01-15", "2027-02-15",
    "2027-03-04", "2027-03-05", "2027-04-04", "2027-04-05", "2028-02-28", "2028-02-29", "2028-03-01", "2030-01-01",
    "2030-01-02", "2031-01-01", "2032-02-29", "2032-03-05", "2100-02-28", "2100-03-01",
)

BASE_POLICY: Final[dict[str, Any]] = {
    "kind": "compaction", "lifecycle_status": "active", "window": {"unit": "forever"}, "dry_run": False,
    "max_deletes_per_run": None, "owns": ["state/raw/visual-prunes", "state/compact/visual-prunes"],
    "ledger": "visual-prunes", "daily_keep_days": 45, "monthly_window": {"unit": "forever"},
    "month_deletes_dry_run": False, "monthly_keep_days": None, "yearly_keep_months": None,
    "yearly_prune_enable": False, "max_periods_per_run": 8, "max_raw_files_per_period": 2000,
    "compact_after_days": 1, "prune_refusal": None,
}


def policy(**changed: Any) -> dict[str, Any]:
    """A declaration whose monthly window keeps every month, with these keys changed."""
    return {**BASE_POLICY, **changed}


#: Declarations that differ in every knob a decision reads. Each packs years only where the contract's waits allow it.
POLICIES: Final = (
    policy(),
    policy(compact_after_days=2, max_periods_per_run=3),
    policy(daily_keep_days=31, max_periods_per_run=1, lookback=1),
    policy(daily_keep_days=31, monthly_keep_days=63),
    policy(monthly_keep_days=93, max_periods_per_run=3, lookback=4),
    policy(monthly_keep_days=93, compact_after_days=5, dry_run=True, month_deletes_dry_run=True),
    policy(daily_keep_days=31, monthly_keep_days=63, max_periods_per_run=2, lookback=3),
    policy(daily_keep_days=60, monthly_keep_days=93, compact_after_days=3),
)

#: What a declaration may say about expiring years: never, 36 months, 12, 37 and 1, one at a time or several.
EXPIRY_POLICIES: Final = tuple(
    policy(monthly_keep_days=93, yearly_keep_months=keep, yearly_prune_enable=enable, max_periods_per_run=cap)
    for keep, enable, cap in (
        (None, False, 8), (36, True, 8), (36, True, 1), (36, True, 2), (36, False, 8), (12, True, 8), (37, True, 3), (1, True, 8),
    )
)


def day_after(day: str, count: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=count)).isoformat()


def days(first: str, last: str) -> list[str]:
    return [day_after(first, step) for step in range((date.fromisoformat(last) - date.fromisoformat(first)).days + 1)]


def month_after(month: str, count: int) -> str:
    total = int(month[:4]) * 12 + int(month[5:7]) - 1 + count
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def months(first: str, last: str) -> list[str]:
    span = (int(last[:4]) * 12 + int(last[5:7])) - (int(first[:4]) * 12 + int(first[5:7]))
    return [month_after(first, step) for step in range(span + 1)]


def entry(
    covers: str, *, state: str = "packed", rows: int = 1, lost_days: tuple[str, ...] = (), set_aside: int = 0,
    sha: str | None = None,
) -> dict[str, Any]:
    packed = state == "packed"
    return {
        "covers": covers, "rows": rows if packed else 0, "bytes": rows * 10 if packed else 0, "state": state,
        "lost_days": list(lost_days), "set_aside": set_aside, "file_sha256": sha if packed else None,
    }


# --- the marks ---------------------------------------------------------------------------------------------------


def marks_cases() -> list[dict[str, Any]]:
    """Every combination of a few indexes, and the seven cases of the Python marks test."""
    found: list[dict[str, Any]] = []
    named: tuple[tuple[list[str], list[str], list[str], str | None], ...] = (
        ([], [], [], None), (["2026-09-01", "2026-09-02"], [], [], None), (["2026-09-01", "2026-09-02"], ["2026-08"], [], None),
        ([], ["2026-08", "2026-09"], [], None), ([], ["2028-02"], [], None), ([], [], ["2025"], None),
        (["2026-02-03"], ["2026-01"], ["2025"], None),
    )
    for number, (daily, monthly, yearly, expired) in enumerate(named):
        found.append({"id": f"marks-named-{number}", "daily": daily, "monthly": monthly, "yearly": yearly, "expired_through": expired})
    dailies: tuple[list[str], ...] = (
        [], ["2026-09-01", "2026-09-02"], ["2026-02-03"], ["2028-02-29"], ["2026-12-31"], ["2026-01-01", "2026-01-31"],
    )
    monthlies: tuple[list[str], ...] = (
        [], ["2026-08"], ["2028-02"], ["2026-08", "2026-09"], ["2026-12"], ["2025-12", "2026-01"], ["2100-02"], ["2026-04"],
    )
    yearlies: tuple[list[str], ...] = ([], ["2025"], ["2024", "2025"], ["2028"])
    for a, daily in enumerate(dailies):
        for b, monthly in enumerate(monthlies):
            for c, yearly in enumerate(yearlies):
                for expired in (None, "2024", "2026", "2027"):
                    found.append({
                        "id": f"marks-{a}-{b}-{c}-{expired}", "daily": daily, "monthly": monthly, "yearly": yearly,
                        "expired_through": expired,
                    })
    return found


# --- the choice ----------------------------------------------------------------------------------------------------

#: How many days before the wake the newest entry sits: the edges of the waits (1, 2, 5, 31, 45, 46, 63, 93) and between.
AGES: Final = (1, 2, 3, 5, 10, 16, 30, 31, 32, 45, 46, 47, 60, 63, 64, 76, 93, 94, 100, 150, 200, 400)


def stories(rng: random.Random, today: str) -> dict[str, Any]:
    """A ledger as a pass might find it, built backward from the wake so its marks sit at distances the rules care about."""
    wake = date.fromisoformat(today)
    daily: list[str] = []
    if rng.random() < 0.75:
        last = wake - timedelta(days=rng.choice(AGES))
        daily = days((last - timedelta(days=rng.choice((0, 1, 4, 19, 39)))).isoformat(), last.isoformat())
    monthly: list[str] = []
    if rng.random() < 0.5:
        last_month = month_after(today[:7], -rng.choice((1, 2, 3, 4, 5, 12, 14, 15, 16)))
        monthly = months(month_after(last_month, -rng.choice((0, 1, 5, 13))), last_month)
    yearly: list[str] = []
    if rng.random() < 0.3:
        last_year = wake.year - rng.choice((1, 2, 3))
        yearly = [str(last_year - back) for back in reversed(range(rng.choice((1, 2, 3))))]
    raw_days: list[str] = []
    if rng.random() < 0.55:
        raw_days = sorted({(wake - timedelta(days=rng.choice((*AGES, 0, 7, 20)))).isoformat() for _ in range(rng.randint(1, 5))})
    return {
        "daily": daily, "monthly": monthly, "yearly": yearly, "raw_days": raw_days,
        "expired_through": str(wake.year - rng.choice((3, 4, 5))) if rng.random() < 0.1 else None,
    }


def operator_ranges(rng: random.Random, today: str) -> list[str] | None:
    """No range most of the time; otherwise months around the wake, whole years, and now and then a range that runs backward."""
    luck = rng.random()
    if luck < 0.5:
        return None
    if luck < 0.62:
        year = int(today[:4]) - rng.choice((0, 1, 2, 3))
        return [f"{year}-01", f"{year}-12"]
    first = month_after(today[:7], -rng.choice((0, 1, 2, 3, 4, 6, 14)))
    last = month_after(first, rng.choice((0, 0, 1, 2, 11, 12)))
    return [last, first] if luck > 0.97 else [first, last]


def choose_cases(rng: random.Random) -> list[dict[str, Any]]:
    """The cases of the Python choice tests, then a draw for every wake and declaration."""
    found: list[dict[str, Any]] = []

    def case(label: str, today: str, held: dict[str, Any], operator: list[str] | None = None, changes: dict[str, Any] | None = None) -> None:
        found.append({
            "id": f"choose-named-{label}", "policy": policy(**(changes or {})), "today": today, "operator_range": operator,
            "daily": [], "monthly": [], "yearly": [], "raw_days": [], "expired_through": None, "marks": None, **held,
        })

    first_day = "2026-09-12"
    for label, first, last in (
        ("counterfactual-scores", "2026-09-01", "2026-10-01"), ("feed-health", "2026-08-01", "2026-10-01"),
        ("summary-quality-evals", "2026-08-01", "2026-09-30"),
    ):
        case(f"{label}-on-the-day", "2026-10-04", {"daily": days(first, last)})
        case(f"{label}-later", "2026-11-20", {"daily": days(first, last)})
    for today in ("2026-11-14", "2026-11-15"):
        case(f"a-month-closes-45-days-on-{today}", today, {"daily": days(first_day, "2026-10-01")})
    for last in ("2026-09-30", "2026-09-29"):
        case(f"the-daily-mark-reaches-{last}", "2026-12-01", {"daily": days("2026-09-01", last)})
    case("the-cap-cuts-the-span", "2027-06-01", {"daily": days("2026-01-01", "2026-12-31")}, changes={"max_periods_per_run": 3})
    case("the-span-starts-after-the-monthly-mark", "2027-01-01", {"daily": days("2026-09-01", "2026-10-31"), "monthly": ["2026-08"]})
    case("nothing-indexed", "2027-01-01", {})
    for number, (operator, today) in enumerate((
        (["2026-10", "2026-10"], "2027-01-01"), (["2026-10", "2026-10"], "2026-11-01"), (["2026-07", "2026-08"], "2027-01-01"),
        (["2026-09", "2026-09"], "2027-01-01"),
    )):
        case(f"month-range-{number}", today, {"daily": days("2026-09-01", "2026-11-30"), "monthly": ["2026-08"]}, operator)
    case("new-days-to-the-cap", "2026-10-04", {"daily": days(first_day, "2026-09-16")}, changes={"max_periods_per_run": 8})
    case("new-days-to-the-newest-due-day", "2026-10-04", {"daily": days(first_day, "2026-09-28")})
    case("a-mark-on-the-newest-due-day", "2026-10-04", {"daily": days(first_day, "2026-10-02")})
    case("a-first-run", "2026-10-04", {"raw_days": ["2026-05-10", "2026-08-12", "2026-09-20"]}, changes={"lookback": 2})
    case("a-first-run-with-nothing-in-reach", "2026-10-04", {"raw_days": ["2026-05-10"]}, changes={"lookback": 2})
    for number, (operator, today) in enumerate((
        (["2026-10", "2026-10"], "2026-12-20"), (["2026-10", "2026-10"], "2026-09-18"), (["2026-07", "2026-08"], "2026-12-20"),
        (["2026-09", "2026-09"], "2026-12-20"),
    )):
        case(f"day-range-{number}", today, {"daily": days(first_day, "2026-09-16")}, operator, {"max_periods_per_run": 31})
    for number, (through, bounded) in enumerate((
        ("2026-09-16", None), ("2026-09-03", None), (None, None), ("2026-10-02", ["2026-09", "2026-09"]),
        ("2026-09-03", ["2026-09", "2026-09"]), ("2026-09-16", ["2026-10", "2026-10"]),
    )):
        case(f"rerun-span-{number}", "2026-10-04", {"daily": days("2026-09-01", through) if through else []}, bounded)
    packs = {"daily_keep_days": 31, "monthly_keep_days": 63}
    for today in ("2027-03-04", "2027-03-05"):
        case(f"a-year-is-ready-on-{today}", today, {"monthly": months("2026-01", "2027-01")}, changes=packs)
    for number, limited in enumerate((None, ["2026-01", "2026-12"])):
        case(f"a-year-waits-{number}", "2027-06-01", {"monthly": months("2026-01", "2026-12")}, limited, packs)
    case("a-ledger-that-began-in-may", "2027-03-05", {"monthly": months("2026-05", "2027-01")}, changes=packs)
    case("years-after-the-yearly-mark", "2032-03-05", {"monthly": months("2027-01", "2032-01"), "yearly": ["2026"]}, changes={**packs, "max_periods_per_run": 2})
    case("no-year-indexed", "2027-03-05", {}, changes=packs)
    case("a-declaration-that-packs-no-year", "2028-01-01", {"monthly": months("2026-01", "2027-01")})
    for number, operator in enumerate((
        ["2026-01", "2026-12"], ["2026-01", "2027-03"], ["2026-11", "2026-12"], ["2026-02", "2026-11"], ["2027-01", "2027-12"],
        ["2025-01", "2025-12"],
    )):
        case(f"year-range-{number}", "2028-06-01", {"monthly": months("2026-01", "2028-01")}, operator, packs)
    # A mark a step stored stays where it is, whatever the entries left in the indexes say.
    case(
        "stored-marks-after-a-month-left-the-index", "2027-03-01",
        {"daily": days("2026-11-01", "2026-11-30"), "marks": {"daily": "2026-11-30", "monthly": "2026-10", "yearly": None}},
    )
    case(
        "a-stored-year-mark-with-no-month-entry", "2029-06-01",
        {"marks": {"daily": "2028-12-31", "monthly": "2028-12", "yearly": "2026"}}, changes=packs,
    )
    for number, today in enumerate(TODAYS):
        for position, changes in enumerate(POLICIES):
            for step in range(8):
                held = stories(rng, today)
                held["marks"] = rng.choice(MARK_PAIRS) if rng.random() < 0.08 else None
                found.append({
                    "id": f"choose-{number}-{position}-{step}", "policy": changes, "today": today, "operator_range": operator_ranges(rng, today), **held,
                })
    return found


def first_run_cases() -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for number, today in enumerate(TODAYS):
        for position, changes in enumerate(POLICIES):
            for mark in (None, "2026-09-01"):
                for operator in (None, ["2026-05", "2026-06"], ["2026-06", "2026-05"], ["2028-02", "2028-03"]):
                    found.append({
                        "id": f"first-run-{number}-{position}-{mark}-{operator}", "policy": changes, "today": today, "operator_range": operator,
                        "daily_mark": mark,
                    })
    return found


STEPS: Final = ("none", "mark", "oldest-indexed", "operator-range", "oldest-raw-day", "keep-line")


def idle_cases() -> list[dict[str, Any]]:
    """Every combination of what each step started from, with a range named and without."""
    found: list[dict[str, Any]] = []
    for operator in (None, ["2026-09", "2026-10"]):
        for drops in (None, "none", "mark"):
            for years in (None, "none", "mark"):
                for months_step in STEPS:
                    for days_step in STEPS:
                        found.append({
                            "id": f"idle-{operator}-{drops}-{years}-{months_step}-{days_step}", "operator_range": operator,
                            "drops": drops, "years": years, "months": months_step, "days": days_step,
                        })
    return found


# --- expiry, the rebuild and the raw days ---------------------------------------------------------------------------

YEAR_SETS: Final[tuple[list[str], ...]] = (
    [], ["2026"], ["2026", "2027"], ["2024", "2025", "2026"], ["2025", "2027"],
    [str(year) for year in range(2020, 2029)], ["2023"],
)


def expiry_cases(rng: random.Random) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []

    def case(label: str, today: str, years: list[str], operator: list[str] | None = None, changes: dict[str, Any] | None = None) -> None:
        found.append({
            "id": f"expiry-named-{label}", "policy": {**EXPIRY_POLICIES[1], **(changes or {})}, "today": today, "years": years,
            "operator_range": operator,
        })

    for today in ("2029-12-31", "2030-01-01"):
        case(f"boundary-{today}", today, ["2026", "2027"])
    case("expiry-off", "2030-01-01", ["2026", "2027"], changes={"yearly_prune_enable": False})
    case("dry-run", "2030-01-01", ["2026", "2027"], changes={"dry_run": True})
    case("longer-keep", "2030-01-01", ["2026", "2027"], changes={"yearly_keep_months": 37})
    case("range-skips-an-older-year", "2031-01-01", ["2026", "2027"], ["2027-01", "2027-12"])
    case("range-holds-both", "2031-01-01", ["2026", "2027"], ["2026-01", "2027-12"])
    case("cap-one", "2030-01-01", ["2024", "2025", "2026"], changes={"max_periods_per_run": 1})
    case("cap-one-after-two", "2030-01-01", ["2025", "2026"], changes={"max_periods_per_run": 1})
    case("cap-one-after-three", "2030-01-01", ["2026"], changes={"max_periods_per_run": 1})
    case("none-left", "2030-01-01", [], changes={"max_periods_per_run": 1})
    today_pool = (*TODAYS, "2028-12-31", "2029-01-01", "2029-12-31", "2030-12-31", "2031-12-31", "2033-01-01")
    for number in range(150):
        today = rng.choice(today_pool)
        years = rng.choice(YEAR_SETS)
        operator = None if rng.random() < 0.5 else operator_ranges(rng, today) or [f"{years[0] if years else 2026}-01", "2027-12"]
        found.append({
            "id": f"expiry-{number}", "policy": rng.choice(EXPIRY_POLICIES), "today": today, "years": years, "operator_range": operator,
        })
    return found


MARK_PAIRS: Final[tuple[dict[str, str | None], ...]] = (
    {"daily": None, "monthly": None, "yearly": None}, {"daily": "2026-09-30", "monthly": "2026-09", "yearly": None},
    {"daily": "2026-08-31", "monthly": "2026-08", "yearly": None}, {"daily": "2027-12-31", "monthly": "2027-12", "yearly": "2027"},
    {"daily": "2026-12-31", "monthly": "2026-12", "yearly": "2026"}, {"daily": "2028-02-10", "monthly": "2028-01", "yearly": "2027"},
    {"daily": "2020-01-31", "monthly": "2020-01", "yearly": "2019"}, {"daily": "2026-10-02", "monthly": None, "yearly": None},
)


def rebuild_cases(rng: random.Random) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    named: tuple[tuple[str, str, dict[str, Any], list[str] | None, str, dict[str, str | None]], ...] = (
        ("years-2028-03-04", "2028-03-04", {"daily_keep_days": 31, "monthly_keep_days": 63}, None, "2026", MARK_PAIRS[0]),
        ("years-2028-03-03", "2028-03-03", {"daily_keep_days": 31, "monthly_keep_days": 63}, None, "2026", MARK_PAIRS[0]),
        ("months-2027-12-16", "2027-12-16", {}, None, "2026", MARK_PAIRS[0]),
        ("months-after-a-year", "2027-12-16", {"daily_keep_days": 31, "monthly_keep_days": 63}, None, "2026", MARK_PAIRS[4]),
        ("days-from-the-monthly-mark", "2026-10-04", {}, None, "2026", {"daily": None, "monthly": "2026-08", "yearly": None}),
        ("days-no-range", "2026-10-04", {"lookback": 2}, None, "2026", MARK_PAIRS[0]),
        ("days-range-further-back", "2026-10-04", {"lookback": 2}, ["2026-05", "2026-05"], "2026", MARK_PAIRS[0]),
        ("days-range-inside", "2026-10-04", {"lookback": 2}, ["2026-09", "2026-09"], "2026", MARK_PAIRS[0]),
        ("days-before-the-first-ledger-year", "2026-01-10", {"lookback": 2}, None, "2026", MARK_PAIRS[0]),
        ("first-day-of-the-ledger", "2026-03-18", {}, None, "2026", MARK_PAIRS[0]),
        ("the-day-before", "2026-03-17", {}, None, "2026", MARK_PAIRS[0]),
    )
    for label, today, changes, operator, first_year, marks in named:
        found.append({
            "id": f"rebuild-named-{label}", "policy": policy(**changes), "today": today, "operator_range": operator,
            "first_ledger_year": first_year, "marks": marks,
        })
    for number in range(300):
        today = rng.choice(TODAYS)
        found.append({
            "id": f"rebuild-{number}", "policy": rng.choice(POLICIES), "today": today, "operator_range": operator_ranges(rng, today),
            "first_ledger_year": rng.choice(("2026", "2025", "2027", "2020", "2028")), "marks": rng.choice(MARK_PAIRS),
        })
    return found


def classify_cases(rng: random.Random) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    named: tuple[tuple[list[str], dict[str, str | None], list[str], list[str]], ...] = (
        (["2026-08-15", "2026-08-20", "2026-09-02"], MARK_PAIRS[1], ["2026-08", "2026-09"], []),
        (["2026-07-10"], {"daily": "2026-10-18", "monthly": "2026-08", "yearly": None}, ["2026-08"], []),
        (["2026-05-04"], {"daily": "2027-03-01", "monthly": "2027-01", "yearly": "2026"}, ["2026-05", "2027-01"], ["2026"]),
        (["2026-08-20"], {"daily": "2026-10-18", "monthly": None, "yearly": None}, [], []),
        (["2026-10-19", "2026-10-25"], {"daily": "2026-10-18", "monthly": "2026-09", "yearly": None}, [], []),
        (["2026-08-20"], {"daily": None, "monthly": None, "yearly": None}, [], []),
    )
    for number, (raw_days, marks, monthly, yearly) in enumerate(named):
        found.append({"id": f"classify-named-{number}", "raw_days": raw_days, "marks": marks, "monthly": monthly, "yearly": yearly})
    pool = [day for month in ("2025-12", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2027-01", "2027-02") for day in (f"{month}-01", f"{month}-15", f"{month}-28")]
    for number in range(900):
        daily = rng.choice((None, "2026-02-10", "2026-09-15", "2026-10-18", "2027-01-31", "2027-03-01"))
        monthly_mark = rng.choice((None, "2025-12", "2026-07", "2026-08", "2026-09", "2027-01"))
        yearly_mark = rng.choice((None, None, "2025", "2026"))
        found.append({
            "id": f"classify-{number}", "raw_days": sorted(rng.sample(pool, rng.randint(0, 9))),
            "marks": {"daily": daily, "monthly": monthly_mark, "yearly": yearly_mark},
            "monthly": sorted(rng.sample(["2025-12", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2027-01"], rng.randint(0, 5))),
            "yearly": sorted(rng.sample(["2025", "2026", "2027"], rng.randint(0, 2))),
        })
    return found


# --- the download budget ---------------------------------------------------------------------------------------------

MIB: Final = 1024 * 1024


def fit_cases(rng: random.Random) -> list[dict[str, Any]]:
    """Folders of files with sizes, periods that each fetch some of the folders, and a budget that may be partly spent."""
    found: list[dict[str, Any]] = []
    for number in range(160):
        names = [f"f{index}" for index in range(rng.randint(1, 6))]
        folders = {name: [rng.choice((0, 1, 100, 400_000, 700_000, MIB // 2, MIB + 1)) for _ in range(rng.randint(0, 3))] for name in names}
        found.append({
            "id": f"fit-{number}", "budget": rng.choice((None, 0, 1000, MIB, MIB, 3 * MIB, 3 * MIB + 100)),
            "folders": folders, "fetched_before": sorted(rng.sample(names, rng.randint(0, min(2, len(names))))),
            "periods": [
                {"id": f"2026-09-{20 + position:02d}", "folders": sorted(rng.sample(names, rng.randint(0, min(3, len(names)))))}
                for position in range(rng.randint(1, 6))
            ],
        })
    return found


# --- an index from its entries, and what a pass took ---------------------------------------------------------------

POOLS: Final = {
    "daily": days("2026-09-01", "2026-09-20"), "monthly": months("2026-01", "2026-12"), "yearly": [str(year) for year in range(2020, 2030)],
}
SHA: Final = "c" * 64


def days_inside(rng: random.Random, covers: str) -> tuple[str, ...]:
    first = f"{covers}-01" if len(covers) == 7 else f"{covers}-01-01"
    span = days(first, day_after(first, 27))
    return tuple(sorted(rng.sample(span, rng.randint(0, 2))))


def entries_for(rng: random.Random, period: str, covers_list: list[str]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for covers in covers_list:
        state = rng.choice(("packed", "packed", "packed", "empty") if period != "daily" else ("packed", "packed", "empty", "lost"))
        lost = () if period == "daily" else days_inside(rng, covers)
        found.append(entry(
            covers, state=state, rows=rng.randint(1, 500), lost_days=lost, set_aside=rng.choice((0, 0, 0, 1, 3)),
            sha=SHA if rng.random() < 0.3 else None,
        ))
    return found


def index_cases(rng: random.Random) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for number in range(300):
        period = rng.choice(("daily", "monthly", "yearly"))
        pool = POOLS[period]
        covers_list = sorted(rng.sample(pool, rng.randint(0, min(8, len(pool)))))
        entries = entries_for(rng, period, covers_list)
        expired = None
        if period == "yearly" and rng.random() < 0.4:
            expired = str(int(covers_list[0]) - rng.randint(1, 3)) if covers_list else "2019"
        found.append({"id": f"index-{number}", "period": period, "entries": entries, "expired_through": expired})
    base = [entry("2026-09-12"), entry("2026-09-13")]
    for label, period, entries, expired in (
        ("rows-on-an-empty-period", "daily", [{**entry("2026-09-12", state="empty"), "rows": 1}], None),
        ("bytes-on-an-empty-period", "daily", [{**entry("2026-09-12", state="empty"), "bytes": 1}], None),
        ("out-of-order", "daily", list(reversed(base)), None),
        ("twice", "daily", [*base, base[1]], None),
        ("a-packed-and-an-empty-of-one-day", "daily", [base[1], entry("2026-09-13", state="empty")], None),
        ("a-month-in-a-daily-index", "daily", [entry("2026-09")], None),
        ("a-month-in-a-yearly-index", "yearly", [entry("2026-09")], None),
        ("a-lost-month", "monthly", [entry("2026-09", state="lost")], None),
        ("lost-days-on-a-daily-entry", "daily", [entry("2026-09-13", lost_days=("2026-09-13",))], None),
        ("an-expiry-on-a-monthly-index", "monthly", [], "2025"),
        ("a-period-at-the-expired-year", "yearly", [entry("2025")], "2025"),
        ("a-lost-day-outside-its-month", "monthly", [entry("2026-09", lost_days=("2026-10-01",))], None),
        ("lost-days-out-of-order", "monthly", [entry("2026-09", lost_days=("2026-09-05", "2026-09-04"))], None),
        ("the-empty-index", "monthly", [], None),
    ):
        found.append({"id": f"index-named-{label}", "period": period, "entries": entries, "expired_through": expired})
    return found


def taken_cases(rng: random.Random) -> list[dict[str, Any]]:
    """A pass's entries before and after: kept, changed, added, taken out and put back as another state."""
    found: list[dict[str, Any]] = []
    for number in range(500):
        before: dict[str, list[dict[str, Any]]] = {}
        after: dict[str, list[dict[str, Any]]] = {}
        for period in ("daily", "monthly", "yearly"):
            pool = POOLS[period][:8]
            held = entries_for(rng, period, sorted(rng.sample(pool, rng.randint(0, 5))))
            before[period] = held
            kept: list[dict[str, Any]] = []
            for each in held:
                luck = rng.random()
                if luck < 0.3:
                    kept.append(each)
                elif luck < 0.4:
                    continue
                elif luck < 0.55:
                    kept.append({**each, "rows": each["rows"] + 1 if each["state"] == "packed" else 0})
                elif luck < 0.65:
                    kept.append({**each, "set_aside": each["set_aside"] + 1})
                elif luck < 0.72 and each["state"] == "packed":
                    kept.append({**each, "file_sha256": SHA})
                elif luck < 0.8 and period != "daily":
                    kept.append({**each, "lost_days": sorted({*each["lost_days"], *days_inside(rng, each["covers"])})})
                else:
                    state = rng.choice(("packed", "empty", "lost") if period == "daily" else ("packed", "empty"))
                    kept.append(entry(each["covers"], state=state, rows=3, lost_days=tuple(each["lost_days"]) if period != "daily" else ()))
            new = [covers for covers in pool if covers not in {each["covers"] for each in held}]
            kept.extend(entries_for(rng, period, sorted(rng.sample(new, rng.randint(0, min(3, len(new)))))))
            after[period] = sorted(kept, key=lambda each: each["covers"])
        found.append({
            "id": f"taken-{number}", "before": before, "after": after,
            "expired_years": sorted(rng.sample(POOLS["yearly"][:4], rng.randint(0, 2))),
            "set_aside_paths": [f"state/raw/visual-prunes/2026/09/0{index}/a.parquet" for index in range(rng.randint(0, 2))],
            "marks": rng.choice(MARK_PAIRS),
        })
    return found


def grid() -> dict[str, list[dict[str, Any]]]:
    """Every family's cases, in an order that does not change between runs."""
    rng = random.Random(SEED)
    return {
        "marks": marks_cases(),
        "choose": choose_cases(rng),
        "first_run_months": first_run_cases(),
        "idle": idle_cases(),
        "expiry": expiry_cases(rng),
        "rebuild": rebuild_cases(rng),
        "classify": classify_cases(rng),
        "fit": fit_cases(rng),
        "index": index_cases(rng),
        "taken": taken_cases(rng),
    }
