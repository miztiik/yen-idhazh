"""Reapply one commit's named publication changes after an inventory conflict."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

from idhazh.contracts.digest_day import DigestDay
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.publication import record_files, record_state_files
from utilities.publication_git import Repository
from utilities.publication_inputs import materialize
from utilities.publication_request import PublicationRequest, Write, safe_file

PUBLICATION_INVENTORY_PATH = "frontend/public/publication.json"


@dataclass(frozen=True)
class PublicationDelta:
    """The entries and UTC days changed by one committed inventory update."""

    public_paths: tuple[str, ...]
    state_paths: tuple[str, ...]
    dates: tuple[str, ...]
    remove_dates: tuple[str, ...]


def capture_publication_delta(before: str, after: str) -> PublicationDelta:
    """Compare two validated inventories without discovering any data files."""
    previous = PublicationInventory.model_validate_json(before)
    current = PublicationInventory.model_validate_json(after)
    old_entries = {(entry.root, entry.path): entry for entry in previous.entries}
    new_entries = {(entry.root, entry.path): entry for entry in current.entries}
    changed = {
        key
        for key in old_entries.keys() | new_entries.keys()
        if old_entries.get(key) != new_entries.get(key)
    }
    return PublicationDelta(
        public_paths=tuple(sorted(path for root, path in changed if root == "public")),
        state_paths=tuple(sorted(path for root, path in changed if root == "state")),
        dates=tuple(sorted(set(current.dates) - set(previous.dates))),
        remove_dates=tuple(sorted(set(previous.dates) - set(current.dates))),
    )


def replay_publication_delta(
    public_root: Path, state_root: Path, delta: PublicationDelta
) -> None:
    """Measure only this commit's named files through the production writers."""
    item_counts: dict[str, int] = {}
    for name in delta.public_paths:
        parts = name.split("/")
        if (
            len(parts) == 5
            and parts[0] == "digest"
            and parts[4] == "digest.json"
            and (public_root / name).is_file()
        ):
            day = DigestDay.read(public_root / name)
            expected = f"digest/{day.date.replace('-', '/')}/digest.json"
            if name != expected:
                raise ValueError(f"named digest path does not match its UTC day: {name}")
            item_counts[name] = len(day.items)
    if delta.public_paths or delta.dates or delta.remove_dates:
        record_files(
            public_root,
            dates=delta.dates,
            paths=delta.public_paths,
            item_counts=item_counts,
            remove_dates=delta.remove_dates,
        )
    if delta.state_paths:
        record_state_files(public_root, state_root, paths=delta.state_paths)


def prepare_inventory_replay(
    repo: Path, original: PublicationRequest,
) -> Callable[[str, PublicationRequest], PublicationRequest]:
    """Reapply only the named changes from one completed inventory update."""
    inventory = PUBLICATION_INVENTORY_PATH
    git = Repository(repo)
    entry = git.entry(original.writes[inventory].baseline_tip or original.source_tip, inventory)
    before = (
        git.blob(entry.oid).decode()
        if entry
        else PublicationInventory(version=PublicationInventory.schema_version(), dates=[]).to_json()
    )
    delta = capture_publication_delta(
        before, safe_file(repo, inventory, exists=True).read_text(encoding="utf-8")
    )
    named = tuple(f"frontend/public/{path}" for path in delta.public_paths) + tuple(
        f"state/{path}" for path in delta.state_paths
    )
    scratch_root = repo / "backend" / "var" / "publication"

    def replay(base: str, active: PublicationRequest) -> PublicationRequest:
        scratch_root.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix="inventory-", dir=scratch_root) as temporary:
            scratch = Path(temporary)
            materialize(git, base, (inventory,), scratch)
            for path in active.writes:
                if path != inventory:
                    target = safe_file(scratch, path, exists=False)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(safe_file(repo, path, exists=True).read_bytes())
            unchanged = tuple(path for path in named if path not in active.writes)
            materialize(git, base, unchanged, scratch)
            replay_publication_delta(scratch / "frontend" / "public", scratch / "state", delta)
            data = (scratch / inventory).read_bytes()
        safe_file(repo, inventory, exists=True).write_bytes(data)
        writes = {
            path: (
                replace(write, baseline=git.entry(base, path), baseline_tip=base)
                if write.immutable or path == inventory
                else replace(write, baseline_tip=write.baseline_tip or active.source_tip)
            )
            for path, write in active.writes.items()
        }
        writes[inventory] = Write(sha256(data).hexdigest(), git.entry(base, inventory))
        return replace(active, source_tip=base, writes=writes)

    return replay
