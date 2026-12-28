"""What format and compression does a ledger use, and where does the explorer read?

`format` is what a file is written as when its caller names none. The two
compressions are one per tier: snappy for a raw file, which every reader opens
without a plugin and which compaction reads once, and zstd for a compact file,
which is smaller and is read by this project alone. `archive_base_url` names the
optional public repository prefix the data explorer can use for packed files,
and `live_base_url`, `live_branch`, and `live_max_tail_days` govern the optional
ephemeral live snapshot branch that serves uncompacted intraday Parquet files.

`engine_extension_repository` is read by the site build alone: it is
where the query engine that reads these files downloads its add-ons, and the one
origin for that the page's `connect-src` admits.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Final

from pydantic import Field, ValidationInfo, field_validator

from idhazh.contracts.base import Model


class Format(StrEnum):
    """Which container a ledger file is: columnar parquet, or JSON lines a person can read."""

    PARQUET = "parquet"
    JSON = "json"


class Compression(StrEnum):
    """How a file's rows were compressed when it was written.

    `none` is what a JSON-lines file records, because it is written as plain
    text; it is also a legal parquet setting, which writes the rows uncompressed.
    The key says what was done to the file, never what the config asked for.
    """

    SNAPPY = "snappy"
    ZSTD = "zstd"
    NONE = "none"


#: Characters Git refuses inside any branch ref name (`git-check-ref-format`).
_FORBIDDEN_BRANCH_CHARS: Final = "~^:?*[\\"
#: Substrings Git refuses anywhere inside a branch ref name.
_FORBIDDEN_BRANCH_SEQUENCES: Final = ("..", "@{", "//")
#: Protected main branch spellings that live snapshot publishing must never target.
_REFUSED_LIVE_BRANCHES: Final = frozenset({"main", "refs/heads/main"})


class LedgerConfig(Model):
    """The format and compression a ledger file is written with, and what a browser may read."""

    format: Format = Field(
        default=Format.PARQUET,
        description=(
            "What a ledger file is written as when its caller names no format. Parquet "
            "is the format the project is moving `state/` to; JSON lines stays "
            "available for a payload a person reads in a pull request."
        ),
    )
    compression_raw: Compression = Field(
        default=Compression.SNAPPY,
        description=(
            "How a parquet file under `state/raw/` compresses its rows. Snappy is what "
            "every reader supports without a plugin, and a raw file is small and read "
            "once by the compaction."
        ),
    )
    compression_compact: Compression = Field(
        default=Compression.ZSTD,
        description=(
            "How a parquet file under `state/compact/` compresses its rows. zstd is "
            "about 2.2 times smaller than snappy at a thousand rows, and a compact file "
            "is read by this project alone."
        ),
    )
    archive_base_url: str = Field(
        default="",
        description=(
            "The public https prefix for the explorer's current registry and compact files. "
            "Empty intentionally selects site fixtures; a non-empty value is the sole source, "
            "joins the page's connect-src origins and is fetched by the page, never handed "
            "to the engine."
        ),
    )
    live_base_url: str = Field(
        default="",
        description=(
            "Optional public https prefix for the live telemetry snapshot branch. Empty "
            "disables live intraday reads on a fresh clone; a non-empty value carries no "
            "trailing slash, whitespace, quote, query, or fragment."
        ),
    )
    live_branch: str = Field(
        default="live-telemetry",
        description=(
            "Orphan Git branch name published with ephemeral live intraday Parquet snapshots. "
            "Must be a valid Git branch name and never `main` or `refs/heads/main`."
        ),
    )
    live_max_tail_days: int = Field(
        default=7,
        ge=1,
        le=31,
        description=(
            "Maximum number of uncompacted UTC days scanned per ledger after `compact_through` "
            "when building a live telemetry snapshot."
        ),
    )
    engine_extension_repository: str = Field(
        default="https://extensions.duckdb.org",
        description=(
            "Where the query engine downloads an add-on the first time a query needs "
            "one - the parquet reader is one, about 3.2 MB. DuckDB's own host is the "
            "engine's default. The engine is told this address and the page's "
            "`connect-src` admits its origin, so one edit moves both; the engine "
            "checks each add-on's signature before it loads it."
        ),
    )

    @field_validator("engine_extension_repository", "archive_base_url", "live_base_url")
    @classmethod
    def _browser_reachable_prefix_is_https(cls, value: str, info: ValidationInfo) -> str:
        """An absolute `https://` prefix with no trailing slash, whitespace or quote.

        The engine appends `/<version>/<platform>/<name>` and writes the value into
        a `SET` statement; the archive keeper appends `/state/compact/...` and the
        live snapshot reader appends `/state/live/index.json` or daily Parquet paths. A
        trailing slash or quote breaks the address or the statement instead of
        failing the build here.
        """
        field = info.field_name or "ledger prefix"
        optional = field in ("archive_base_url", "live_base_url")
        if optional and value == "":
            return value
        host = (
            value.removeprefix("https://").split("/", 1)[0]
            if value.startswith("https://")
            else ""
        )
        if not value.startswith("https://") or not host:
            hint = " is empty or begins with https://" if optional else " begins with https://"
            raise ValueError(f"ledger.{field}{hint}")
        if value.endswith("/"):
            raise ValueError(f"ledger.{field} carries no trailing slash")
        if any(character.isspace() or character in "?#'\"" for character in value):
            raise ValueError(
                f"ledger.{field} carries no whitespace, quote, query or fragment"
            )
        return value

    @field_validator("live_branch")
    @classmethod
    def _live_branch_is_a_valid_non_main_branch(cls, value: str) -> str:
        """Refuse empty, malformed, control-bearing, or `main`-targeting branch names."""
        if not value:
            raise ValueError("ledger.live_branch must not be empty")
        if value.lower() in _REFUSED_LIVE_BRANCHES:
            raise ValueError("ledger.live_branch must not target main or refs/heads/main")
        if value in ("@", "HEAD") or value.startswith("-"):
            raise ValueError(f"ledger.live_branch {value!r} is not a valid Git branch name")
        if any(ord(ch) <= 0x20 or ord(ch) == 0x7F or ch.isspace() for ch in value):
            raise ValueError("ledger.live_branch carries no whitespace or control characters")
        if any(seq in value for seq in _FORBIDDEN_BRANCH_SEQUENCES) or any(
            ch in value for ch in _FORBIDDEN_BRANCH_CHARS
        ):
            raise ValueError(f"ledger.live_branch {value!r} contains forbidden Git ref syntax")
        if value.startswith("/") or value.endswith("/"):
            raise ValueError("ledger.live_branch must not begin or end with /")
        for segment in value.split("/"):
            if (
                not segment
                or segment.startswith(".")
                or segment.endswith(".")
                or segment.endswith(".lock")
            ):
                raise ValueError(f"ledger.live_branch {value!r} has an invalid path segment")
        return value
