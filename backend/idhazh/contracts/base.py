"""Shared base types for every persisted shape.

This module is the bottom of the dependency graph: it imports nothing from
`idhazh` outside `idhazh.contracts` (CLAUDE.md section 4). It owns the
`version` date-stamp, the in-schema `changelog`, the invariant that the two
cannot fall out of step, the canonical JSON serialization, and the JSON Schema a
contract computes for itself on demand (CLAUDE.md section 10).
"""

from __future__ import annotations

import json
import re
from typing import Annotated, Any, ClassVar, Final, Self

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    StringConstraints,
    model_validator,
)

JSON_SCHEMA_DIALECT: Final = "https://json-schema.org/draft/2020-12/schema"

# A schema version is a date-stamp, extended to the minute or second when more
# than one revision lands on the same day (CLAUDE.md section 10).
SCHEMA_VERSION_PATTERN: Final = r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$"
DATE_PATTERN: Final = r"^\d{4}-\d{2}-\d{2}$"
# UTC, second precision, no offset spelling. A payload timestamp leaves the
# process as text, so it is pinned as text: one spelling means a re-serialized
# payload is byte-identical to the one that was read.
TIMESTAMP_PATTERN: Final = r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$"
SLUG_PATTERN: Final = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
# `<vertical>-<id>`: the reader-facing item address. The trailing field is
# derived from the address hash, not from a rank position, so the same article
# keeps the same id across every run of the day.
#
# Two branches, and this pattern only ever gains one. Decimal digits are what
# every day published before 2026-09-12 carries, and a published day is frozen -
# so the old branch stays for as long as those days do. Sixteen Crockford base32
# symbols are what a run writes now: the alphabet without `i`, `l`, `o` and `u`,
# which is a subset of the slug alphabet, so the id is still a slug.
ITEM_ID_PATTERN: Final = r"^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$"
# `<YYYY-MM-DD>-<execution>`: the run address. Readable, sortable, free of
# hashes, and unique per execution - the trailing field is the CI run id on
# anything the pipeline produced, and a count of the day's runs only on a
# developer machine, which cannot race itself. It used to be that count
# everywhere, and two overlapping runs read the same answer out of it.
RUN_ID_PATTERN: Final = r"^\d{4}-\d{2}-\d{2}-[0-9]+$"
URL_PATTERN: Final = r"^https?://[^\s\"'<>\\]+$"
SHA256_PATTERN: Final = r"^[0-9a-f]{64}$"
# A full git commit. Nothing shorter is a pin: an abbreviation can become
# ambiguous as a repository grows, and a branch or a tag is re-pointed.
COMMIT_SHA_PATTERN: Final = r"^[0-9a-f]{40}$"
# Relative, POSIX-separated, minimal reconstructable form (CLAUDE.md section 2).
# Spelled as an explicit segment grammar rather than with negative lookahead,
# because the regex engine behind the contracts has no look-around. Each segment
# needs one non-dot character, which is what rules out `.` and `..`; the segment
# alphabet is what rules out a leading `/`, a drive letter and a backslash.
_PATH_SEGMENT: Final = r"[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*"
REL_PATH_PATTERN: Final = rf"^{_PATH_SEGMENT}(?:/{_PATH_SEGMENT})*$"

#: Lowercase identity token for generic pipeline and task names. It checks the
#: spelling, not membership in a repository-owned workflow list.
JOB_NAME_PATTERN: Final = r"^[a-z][a-z0-9_-]*$"
JobName = Annotated[
    str,
    StringConstraints(min_length=1, max_length=64, pattern=JOB_NAME_PATTERN),
]
TaskName = JobName

SchemaVersion = Annotated[str, StringConstraints(pattern=SCHEMA_VERSION_PATTERN)]
DateStamp = Annotated[str, StringConstraints(pattern=DATE_PATTERN)]
Timestamp = Annotated[str, StringConstraints(pattern=TIMESTAMP_PATTERN)]
Slug = Annotated[str, StringConstraints(pattern=SLUG_PATTERN)]
ItemId = Annotated[str, StringConstraints(pattern=ITEM_ID_PATTERN)]
RunId = Annotated[str, StringConstraints(pattern=RUN_ID_PATTERN)]
Url = Annotated[str, StringConstraints(pattern=URL_PATTERN, max_length=2048)]
Sha256 = Annotated[str, StringConstraints(pattern=SHA256_PATTERN)]
RelPath = Annotated[str, StringConstraints(pattern=REL_PATH_PATTERN, max_length=512)]

_STEM_PATTERN: Final = re.compile(SLUG_PATTERN)


# --- a published block of prose ----------------------------------------------
#
# A published summary is one block of prose, and since 2026-09-17 a long one may
# contain paragraph breaks. The separator is a single blank line and
# nothing else, which is what keeps this additive: a payload written before that
# date carries no break at all and is one paragraph, which is what every reader
# already drew for it.
#
# Spelled as a validator rather than a `pattern`, because the charset cannot be
# narrowed here. A summary names people and places the open web spelled, so an
# ASCII pattern would refuse correct text; what this refuses is the control
# characters, which is a different rule and the one that matters. A tab or a
# form feed in a published field breaks a CSV cell and the reader's line box,
# and neither is worth a paragraph break.
PARAGRAPH_BREAK: Final = "\n\n"
#: Every C0 control and DEL except the newline, which the break is made of.
_CONTROL_EXCEPT_NEWLINE: Final = re.compile(r"[\x00-\x09\x0b-\x1f\x7f]")
_BLANK_LINE_RUN: Final = re.compile(r"\n[^\S\n]*\n\s*")


def normalize_prose(raw: str) -> str:
    """Fold what a model wrote into the one shape this field admits.

    This is the writer's half of the rule `Prose` checks, and it is why the
    field handed to a constrained decoder can stay a plain string (Guardrail
    #11 - the sanitizer is the control and the prompt is untrusted text like
    any other).

    A lone newline rejoins its lines, because a model that wrapped its prose at
    some width meant one paragraph. A run of blank lines is one break.
    Preserve every nonempty paragraph.
    """
    text = _CONTROL_EXCEPT_NEWLINE.sub(" ", raw.replace("\r\n", "\n").replace("\r", "\n"))
    blocks = [" ".join(block.split()) for block in _BLANK_LINE_RUN.split(text)]
    kept = [block for block in blocks if block]
    if not kept:
        return ""
    return PARAGRAPH_BREAK.join(kept)


def _published_prose(value: Any) -> Any:
    """Fold a stored block into the canonical shape, and refuse nothing.

    This is the read-side migration the paragraph break needs (CLAUDE.md section
    10), and it is a fold rather than a check because a check would have been a
    release blocker. Measured 2026-09-17 over the 9,989 summaries in
    `frontend/public/digest`: none holds a control character, but **three end on
    a space and six carry a lone newline** a run published before anything asked
    about paragraph shape. Refusing those nine would make today's build unable to
    read days yesterday's build wrote.

    What the fold costs, stated rather than implied: for those nine the text a
    reader gets differs from the bytes on disk by one space. HTML already
    collapsed both, so no published page changes; what changes is that every
    reader of this field now gets one shape instead of three.

    A non-string passes through untouched, so Pydantic raises its own type error
    rather than this raising a confusing one about whitespace.
    """
    if not isinstance(value, str):
        return value
    return normalize_prose(value)


#: A published block of prose: printable text, paragraphs separated by one blank
#: line. Used by every surface that carries a summary a reader will see.
Prose = Annotated[str, BeforeValidator(_published_prose)]


def canonical_json(payload: Any) -> str:
    """The one serialization every persisted payload uses.

    Sorted keys and a fixed indent so a re-serialized payload is byte-identical
    to the one that was read, and so a diff shows a changed value rather than a
    reshuffled dict.
    """
    return json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=True) + "\n"


def _one_line(record: Any) -> str:
    """One record, no newline in it. The space after the colon is the only one kept."""
    return json.dumps(record, sort_keys=True, ensure_ascii=True, separators=(",", ": "))


def _record_lines(
    value: Any, indent: str, record_lists: frozenset[str] | None = None, key: str | None = None
) -> str:
    """`canonical_json`'s layout, except that a list of objects is one object a line."""
    step = indent + "  "
    if isinstance(value, dict):
        if not value:
            return "{}"
        pairs = (
            f"{step}{json.dumps(name, ensure_ascii=True)}: "
            f"{_record_lines(value[name], step, record_lists, name)}"
            for name in sorted(value)
        )
        return "{\n" + ",\n".join(pairs) + f"\n{indent}}}"
    if isinstance(value, list):
        if not value:
            return "[]"
        records = (record_lists is None or key in record_lists) and all(
            isinstance(item, dict) for item in value
        )
        items = (
            step + (_one_line(item) if records else _record_lines(item, step, record_lists))
            for item in value
        )
        return "[\n" + ",\n".join(items) + f"\n{indent}]"
    return json.dumps(value, ensure_ascii=True)


def records_json(payload: Any, *, record_lists: frozenset[str] | None = None) -> str:
    """The same serialization with each record on one line.

    Sorted keys, ASCII-escaped, one trailing newline and the same two-space
    indent, exactly as `canonical_json` - so a file that is read and re-written
    is still byte-identical and a diff still shows a changed value rather than
    a reshuffled dict. The one thing that moves is where the newlines go: a
    list of objects is written one object a line, and everything else is
    unchanged.

    When `record_lists` is supplied, only lists under those keys use one line
    per object. Outer days, runs and model settings can then remain expanded.

    A payload uses this when a person curates it by hand and its entries are
    records of a dozen short fields that are read together or not at all. A
    feed in `config/sources.json` is one such record; at one field a line the
    215 of them are 2,391 lines, so comparing two feeds means scrolling past
    everything they agree on and adding one is a twelve-line diff. On one line
    a record the whole record is in view and the diff is one line per feed
    changed. Every other payload keeps the field-a-line layout, because a
    payload a program writes is reviewed by reading down a single record.
    """
    return _record_lines(payload, "", record_lists) + "\n"


class Model(BaseModel):
    """Base for nested shapes: strict, and closed to unknown keys."""

    model_config = ConfigDict(extra="forbid", validate_default=True, frozen=False)


def without_retired_keys(data: Any, *keys: str) -> Any:
    """Drop named retired keys from an incoming payload, and nothing else.

    The read-side migration `CLAUDE.md` section 10 owes when a field leaves a
    shape whose older payloads are never rewritten. `extra="forbid"` above is
    what makes it necessary: a key the model no longer declares is refused
    rather than ignored, so a frozen published day stops parsing the day the
    field goes.

    **Named keys only, and that is the whole of the design.** A helper that
    filtered the payload down to the model's own fields would pass every test a
    named popper passes and silently turn `extra="forbid"` into `extra="ignore"`
    for the model it sits on - every future misspelling in every hand-written
    fixture would then parse, carrying none of the value it was meant to carry.
    For the same reason this is a plain function a model opts into rather than a
    validator on `Model` or `Contract`: inherited, it would open all fifty
    contracts to a key only two of them ever held.

    It returns a new mapping. A `mode="before"` validator is handed the caller's
    own dict, so popping in place would take the key out from under a caller
    that still holds it.
    """
    if not isinstance(data, dict):
        return data
    if not any(key in data for key in keys):
        return data
    return {name: value for name, value in data.items() if name not in keys}


class ChangelogEntry(Model):
    """One recorded change to a persisted shape."""

    version: SchemaVersion
    change: str
    why: str


class Contract(Model):
    """Base for a top-level persisted document.

    A subclass declares `__schema_stem__` and `__changelog__` (newest entry
    first). The stem is the document's stable published key: the fixture map and
    the console payload inventory both address a shape by it, so it survives a
    rename of the Python class. The document's `version` defaults to the newest
    changelog entry but accepts an older date-stamp, so a payload written by an
    earlier run still validates and a read-side migration has something to
    branch on. A contract can keep an older default when expanding readers
    ahead of writers, or require a version when unstamped input never existed.
    """

    __schema_stem__: ClassVar[str] = ""
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = ()
    __require_explicit_version__: ClassVar[bool] = False

    version: SchemaVersion

    @classmethod
    def __pydantic_init_subclass__(cls, **kwargs: Any) -> None:
        super().__pydantic_init_subclass__(**kwargs)
        stem = cls.__schema_stem__
        if not _STEM_PATTERN.fullmatch(stem):
            raise TypeError(f"{cls.__name__}.__schema_stem__ must be a slug, got {stem!r}")
        if not cls.__changelog__:
            raise TypeError(f"{cls.__name__}.__changelog__ must carry at least one entry")
        versions = [entry.version for entry in cls.__changelog__]
        if versions != sorted(versions, reverse=True) or len(set(versions)) != len(versions):
            raise TypeError(f"{cls.__name__}.__changelog__ must be newest-first and distinct")

    @model_validator(mode="before")
    @classmethod
    def _stamp_missing_version(cls, data: Any) -> Any:
        if cls.__require_explicit_version__:
            return data
        if isinstance(data, dict) and "version" not in data:
            return {**data, "version": cls._unstamped_version()}
        return data

    @classmethod
    def _unstamped_version(cls) -> str:
        return cls.schema_version()

    @classmethod
    def schema_version(cls) -> str:
        return cls.__changelog__[0].version

    @classmethod
    def schema_filename(cls) -> str:
        return f"{cls.__schema_stem__}.schema.json"

    @classmethod
    def json_schema(cls) -> dict[str, Any]:
        """This contract's JSON Schema, computed on demand (`CLAUDE.md` section 1a)."""
        schema = cls.model_json_schema()
        if not cls.__require_explicit_version__:
            # The validator supplies the stamp on read, so the schema declares its default.
            schema["properties"]["version"]["default"] = cls._unstamped_version()
            required = [name for name in schema.get("required", []) if name != "version"]
            if required:
                schema["required"] = required
            else:
                schema.pop("required", None)
        # `$id` is the stem's filename form rather than a URL, so a reader handed
        # this schema identifies it offline with nothing to 404.
        schema["$schema"] = JSON_SCHEMA_DIALECT
        schema["$id"] = cls.schema_filename()
        schema["version"] = cls.schema_version()
        schema["changelog"] = [entry.model_dump(mode="json") for entry in cls.__changelog__]
        return schema

    @classmethod
    def schema_text(cls) -> str:
        return canonical_json(cls.json_schema())

    @classmethod
    def from_json(cls, text: str) -> Self:
        return cls.model_validate_json(text)

    def to_json(self) -> str:
        return canonical_json(self.model_dump(mode="json"))
