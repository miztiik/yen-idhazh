"""Initialize or upgrade publication.json from explicitly named files."""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path
from typing import Final

from pydantic import TypeAdapter

from idhazh.atomic_write import write_atomic
from idhazh.contracts.base import RelPath, StalePayloadError
from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.publication_inventory import (
    LegacyPublicationInventory,
    PublicationEntry,
    PublicationInventory,
)

# A published protocol filename, shared with the static build's reader.
PUBLICATION_FILENAME: Final = "publication.json"
_RELATIVE_PATH: Final = TypeAdapter(RelPath)


def read_inventory(public_root: Path) -> PublicationInventory:
    """Read one named file; never infer missing history from a directory."""
    path = public_root / PUBLICATION_FILENAME
    if not path.is_file():
        raise FileNotFoundError(
            "publication.json is missing; initialize it with "
            "python -m utilities.publication_inventory --public-root <root> "
            "--seed <named-inventory.json>. Use --empty only for a new fixture tree."
        )
    try:
        return PublicationInventory.read(path)
    except StalePayloadError as error:
        raise ValueError(
            "publication.json needs a named-file migration; run "
            "python -m utilities.publication_inventory --public-root <root> --upgrade"
        ) from error


def initialize_inventory(
    public_root: Path, *, seed: PublicationInventory, state_root: Path | None = None
) -> PublicationInventory:
    """Install an explicit named-input migration, refusing to overwrite an inventory."""
    target = public_root / PUBLICATION_FILENAME
    if target.exists():
        raise FileExistsError("publication.json already exists; update it through its writer")
    missing = [
        entry.path
        for entry in seed.entries
        if entry.root == "public" and not (public_root / entry.path).is_file()
    ]
    if missing:
        raise FileNotFoundError(f"seed names missing public files: {', '.join(missing)}")
    state_names = [entry.path for entry in seed.entries if entry.root == "state"]
    if state_names:
        if state_root is None:
            raise ValueError("state_root is required for named state files")
        missing_state = [name for name in state_names if not (state_root / name).is_file()]
        if missing_state:
            raise FileNotFoundError(f"seed names missing state files: {', '.join(missing_state)}")
    write_atomic(target, seed.to_json())
    return seed


def initialize_from_paths(
    public_root: Path,
    *,
    paths: Iterable[str],
    state_root: Path | None = None,
    state_paths: Iterable[str] = (),
) -> PublicationInventory:
    """Measure an explicit public-root-relative list to seed every named historical day."""
    names = sorted({_RELATIVE_PATH.validate_python(name) for name in paths})
    days: set[str] = set()
    entries = []
    for name in names:
        if name == PUBLICATION_FILENAME:
            raise ValueError("publication.json cannot inventory itself")
        path = public_root / name
        count = 0
        if name.startswith("digest/") and name.endswith("/digest.json"):
            day = DigestDay.read(path)
            if name != f"digest/{day.date.replace('-', '/')}/digest.json":
                raise ValueError(f"named digest path does not match its UTC day: {name}")
            days.add(day.date)
            count = len(day.items)
        entries.append(PublicationEntry(path=name, bytes=path.stat().st_size, items=count))
    state_names = sorted({_RELATIVE_PATH.validate_python(name) for name in state_paths})
    if state_names and state_root is None:
        raise ValueError("state_root is required for named state files")
    if state_root is not None:
        entries.extend(
            PublicationEntry(
                root="state", path=name, bytes=(state_root / name).stat().st_size, items=0
            )
            for name in state_names
        )
    seed = PublicationInventory(
        version=PublicationInventory.schema_version(),
        dates=sorted(days, reverse=True),
        entries=entries,
        total_bytes=sum(entry.bytes for entry in entries if entry.root == "public"),
        total_items=sum(entry.items for entry in entries if entry.root == "public"),
    )
    return initialize_inventory(public_root, seed=seed, state_root=state_root)


def upgrade_inventory(public_root: Path, *, state_root: Path | None = None) -> PublicationInventory:
    """Migrate the legacy named inventory by reading only its explicit file list."""
    target = public_root / PUBLICATION_FILENAME
    legacy = LegacyPublicationInventory.model_validate_json(target.read_text(encoding="utf-8"))
    entries = []
    digests = {f"digest/{day.replace('-', '/')}/digest.json" for day in legacy.dates}
    public_names = [name for name in legacy.files if not name.startswith("state/")]
    state_names = sorted(
        set(legacy.state_files).union(
            name.removeprefix("state/") for name in legacy.files if name.startswith("state/")
        )
    )
    for name in public_names:
        path = public_root / name
        count = 0
        if name in digests:
            count = len(DigestDay.read(path).items)
        entries.append(PublicationEntry(path=name, bytes=path.stat().st_size, items=count))
    if state_names and state_root is None:
        raise ValueError("state_root is required for named state files")
    if state_root is not None:
        entries.extend(
            PublicationEntry(
                root="state", path=name, bytes=(state_root / name).stat().st_size, items=0
            )
            for name in state_names
        )
    inventory = PublicationInventory(
        version=PublicationInventory.schema_version(),
        dates=legacy.dates,
        entries=entries,
        total_bytes=sum(entry.bytes for entry in entries if entry.root == "public"),
        total_items=sum(entry.items for entry in entries if entry.root == "public"),
    )
    write_atomic(target, inventory.to_json())
    return inventory
