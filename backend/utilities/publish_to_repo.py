"""How does exact completed work land on fresh main without changing a checkout?"""

from __future__ import annotations

import dataclasses
import hashlib
import logging
import random
import subprocess
import time
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

from pydantic import PositiveInt, TypeAdapter

from utilities.publication_git import INVOCATION_DEADLINE, Repository
from utilities.publication_identity import (
    PublicationIdentityError,
    git_identity_env,
    load_publication_identity,
)
from utilities.publication_request import (
    Entry,
    IntegrityError,
    PublicationRequest,
    contains,
    safe_file,
)
from utilities.push_retry import PushRetry

_VERIFICATION_SECONDS = 30
LOG = logging.getLogger(__name__)


def _optional_candidate(
    git: Repository, base: str, mandatory: PublicationRequest, entries: dict[str, Entry],
) -> tuple[PublicationRequest, dict[str, Entry]]:
    """Attach independently verified private output without changing mandatory evidence."""
    if mandatory.optional_prepare is None:
        return mandatory, entries
    previous_deadline = git.deadline
    deadline_token = None
    try:
        deadline = INVOCATION_DEADLINE.get()
        if deadline is not None:
            settings = TypeAdapter(dict[str, object]).validate_json(
                (git.repo / "config/corpus-harvester/harvest-corpus.json").read_bytes()
            )
            reserve = TypeAdapter(PositiveInt).validate_python(settings.get("operation_timeout_ms"))
            cutoff = deadline - reserve / 1000
            if time.monotonic() >= cutoff:
                LOG.warning("Optional corpus group dropped: publication cutoff reached")
                return mandatory, entries
            git.deadline = cutoff
            deadline_token = INVOCATION_DEADLINE.set(cutoff)
        group = mandatory.optional_prepare(base)
        if group is None:
            return mandatory, entries
        optional = group.request
        if optional.source_tip != base or optional.identity != mandatory.identity:
            raise IntegrityError("optional publication identity or parent differs")
        if (set(optional.writes) | set(optional.deletions)) & (
            set(mandatory.writes) | set(mandatory.deletions)
        ):
            raise IntegrityError("optional publication overlaps mandatory evidence")
        optional.validate(group.root)
        git.prime(base, set(optional.writes) | set(optional.deletions))
        _unchanged_evidence(git, optional)
        held: dict[str, Entry] = {}
        for path, write in optional.writes.items():
            data = safe_file(group.root, path, exists=True).read_bytes()
            if hashlib.sha256(data).hexdigest() != write.sha256:
                raise IntegrityError("optional bytes changed", (path,))
            oid = git.git("hash-object", "-w", "--stdin", data=data).strip()
            held[path] = Entry(write.mode, oid)
        if _stale(git, base, optional, held):
            raise IntegrityError("optional baseline differs")
        return dataclasses.replace(
            mandatory,
            writes={**mandatory.writes, **optional.writes},
            deletions={**mandatory.deletions, **optional.deletions},
        ), {**entries, **held}
    except (ValueError, OSError, RuntimeError, subprocess.TimeoutExpired):
        LOG.warning("Optional corpus group refused; mandatory digest remains unchanged")
        return mandatory, entries
    finally:
        git.deadline = previous_deadline
        if deadline_token is not None:
            INVOCATION_DEADLINE.reset(deadline_token)


class Status(StrEnum):
    LANDED = "landed"
    ALREADY_ON_MAIN = "already-on-main"
    NO_CHANGES = "no-changes"
    STALE = "stale"
    LOST = "lost"
    INTEGRITY_REFUSED = "integrity-refused"
    REFUSED = "refused"
    PREPARATION_FAILURE = "preparation-failure"


@dataclass(frozen=True, slots=True)
class PublicationResult:
    status: Status
    candidate: str | None = None
    base: str | None = None
    observed_tip: str | None = None
    push_count: int = 0
    refusal_paths: tuple[str, ...] = ()
    prepared: bool = False
    detail: str = ""

    @property
    def exit_code(self) -> int:
        if self.status is Status.INTEGRITY_REFUSED:
            return 2
        return (
            0
            if self.status
            in {
                Status.LANDED,
                Status.ALREADY_ON_MAIN,
                Status.NO_CHANGES,
            }
            else 1
        )


def _matches(
    git: Repository, tip: str, request: PublicationRequest, entries: dict[str, Entry]
) -> bool:
    for path in set(entries) | set(request.deletions):
        git.parents_safe(tip, path)
    return all(git.entry(tip, path) == entry for path, entry in entries.items()) and all(
        git.entry(tip, path) is None for path in request.deletions
    )


def _unchanged_evidence(git: Repository, request: PublicationRequest) -> None:
    for path, write in request.writes.items():
        git.parents_safe(write.baseline_tip or request.source_tip, path)
        if git.entry(write.baseline_tip or request.source_tip, path) != write.baseline:
            raise IntegrityError("write baseline is not the declared source entry", (path,))
    for path, delete in request.deletions.items():
        git.parents_safe(request.source_tip, path)
        if git.entry(request.source_tip, path) != delete.baseline:
            raise IntegrityError("delete baseline is not the declared source entry", (path,))


def _stale(
    git: Repository, tip: str, request: PublicationRequest, entries: dict[str, Entry]
) -> tuple[str, ...]:
    stale: list[str] = []
    for path, write in request.writes.items():
        current = git.entry(tip, path)
        git.parents_safe(tip, path)
        if current is not None and current.mode != write.mode:
            raise IntegrityError("target mode is not a plain data file", (path,))
        if write.immutable:
            if current is not None and current != entries[path]:
                raise IntegrityError("immutable identity already contains different bytes", (path,))
        elif current != write.baseline:
            stale.append(path)
    for path, delete in request.deletions.items():
        git.parents_safe(tip, path)
        current = git.entry(tip, path)
        if current is not None and current.mode != delete.baseline.mode:
            raise IntegrityError("deletion target mode changed", (path,))
        if current != delete.baseline:
            stale.append(path)
    return tuple(sorted(stale))


def _verify_preparation(
    original: PublicationRequest, prepared: PublicationRequest, base: str
) -> None:
    if (
        prepared.identity != original.identity
        or prepared.message != original.message
        or prepared.source_tip != base
        or prepared.write_permissions != original.write_permissions
        or prepared.delete_permissions != original.delete_permissions
    ):
        raise IntegrityError("preparation changed identity or authority")
    scopes = original.preparation_scopes
    for path in set(original.writes) | set(prepared.writes):
        before, after = original.writes.get(path), prepared.writes.get(path)
        if (before is not None and before.immutable) or not any(
            contains(scope, path) for scope in scopes
        ):
            if (
                before is None
                or after is None
                or (before.sha256, before.mode, before.immutable)
                != (after.sha256, after.mode, after.immutable)
            ):
                raise IntegrityError("preparation changed completed artifact", (path,))
            if not before.immutable and before.baseline != after.baseline:
                raise IntegrityError("preparation rebased an undeclared mutable target", (path,))
    for path in set(original.deletions) | set(prepared.deletions):
        if not any(contains(scope, path) for scope in scopes):
            old_delete, new_delete = original.deletions.get(path), prepared.deletions.get(path)
            if old_delete is None or new_delete != old_delete:
                raise IntegrityError("preparation changed completed deletion", (path,))


def publish(
    request: PublicationRequest,
    *,
    repo: Path,
    retry: PushRetry,
    max_pushes: int | None = None,
) -> PublicationResult:
    """One ordinary pusher; retry builds candidates, never replays producer work."""
    git = Repository(repo)
    candidate: str | None = None
    commit_env: dict[str, str] | None = None
    base: str | None = None
    observed: str | None = None
    pushes = 0
    prepared = False
    active = request
    effective = request
    deadline = time.monotonic() + retry.deadline_for(request.identity.task_key)
    git.deadline = deadline
    deadline_token = INVOCATION_DEADLINE.set(deadline)

    def result(status: Status, paths: tuple[str, ...] = (), detail: str = "") -> PublicationResult:
        if status is Status.LANDED and effective is not active and not detail:
            detail = "mandatory output verified; optional outcome not asserted"
        return PublicationResult(status, candidate, base, observed, pushes, paths, prepared, detail)

    try:
        if max_pushes is not None and max_pushes < 1:
            raise IntegrityError("max_pushes must be positive")
        request.validate(repo)
        git.prime(request.source_tip, set(request.writes) | set(request.deletions))
        _unchanged_evidence(git, request)
        if not request.writes and not request.deletions:
            return result(Status.NO_CHANGES)
        entries = git.objects(request)
        while time.monotonic() < deadline and (max_pushes is None or pushes < max_pushes):
            git.deadline = deadline
            observed = git.fetch()
            git.prime(observed, set(active.writes) | set(active.deletions))
            if candidate is not None and _matches(git, observed, active, entries):
                base = base or observed
                return result(Status.LANDED)
            base = observed
            mandatory_entries = git.objects(active)
            mandatory_matches = _matches(git, observed, active, mandatory_entries)
            if mandatory_matches and active.optional_prepare is None:
                return result(Status.LANDED if candidate else Status.ALREADY_ON_MAIN)
            stale = () if mandatory_matches else _stale(git, observed, active, mandatory_entries)
            if (
                active.prepare is not None and not mandatory_matches
                and (observed != active.source_tip or stale)
            ):
                try:
                    fresh = active.prepare(observed, active)
                    _verify_preparation(request, fresh, observed)
                    fresh.validate(repo)
                    git.prime(fresh.source_tip, set(fresh.writes) | set(fresh.deletions))
                    _unchanged_evidence(git, fresh)
                    mandatory_entries = git.objects(fresh)
                    active = fresh
                    prepared = True
                except (ValueError, OSError, RuntimeError, subprocess.TimeoutExpired) as error:
                    if isinstance(error, IntegrityError):
                        return result(Status.INTEGRITY_REFUSED, error.paths, str(error))
                    return result(Status.PREPARATION_FAILURE, detail=str(error))
                if not active.writes and not active.deletions:
                    return result(Status.NO_CHANGES)
                stale = _stale(git, observed, active, mandatory_entries)
            if stale:
                return result(Status.STALE, stale)
            base = observed
            active.validate(repo)
            effective, entries = _optional_candidate(git, base, active, mandatory_entries)
            if effective is active and _matches(git, observed, active, mandatory_entries):
                return result(Status.ALREADY_ON_MAIN)
            if commit_env is None:
                commit_env = git_identity_env(load_publication_identity(repo))
            candidate = git.candidate(base, effective, entries, commit_env=commit_env)
            if time.monotonic() >= deadline:
                break
            pushes += 1
            accepted = git.push(candidate)
            git.deadline = time.monotonic() + _VERIFICATION_SECONDS
            observed = git.fetch()
            git.prime(observed, set(active.writes) | set(active.deletions))
            if _matches(git, observed, active, mandatory_entries):
                return result(Status.LANDED)
            if accepted:
                # A later writer changed the exact operations before verification.
                return result(Status.LOST, detail="accepted candidate is no longer visible")
            remaining = deadline - time.monotonic()
            if remaining > 0 and (max_pushes is None or pushes < max_pushes):
                time.sleep(min(remaining, retry.backoff_seconds(pushes) * random.uniform(0.5, 1.5)))
        observed = git.fetch()
        git.prime(observed, set(active.writes) | set(active.deletions))
        if _matches(git, observed, active, entries):
            return result(Status.LANDED if candidate else Status.ALREADY_ON_MAIN)
        return result(Status.LOST if base is not None and observed != base else Status.REFUSED)
    except IntegrityError as error:
        return result(Status.INTEGRITY_REFUSED, error.paths, str(error))
    except PublicationIdentityError as error:
        return result(Status.PREPARATION_FAILURE, detail=str(error))
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        # A transport error is not proof that a push failed.
        if candidate is not None:
            try:
                git.deadline = time.monotonic() + _VERIFICATION_SECONDS
                observed = git.fetch()
                git.prime(observed, set(active.writes) | set(active.deletions))
                if _matches(git, observed, active, entries):
                    return result(Status.LANDED)
            except (
                OSError,
                RuntimeError,
                ValueError,
                subprocess.TimeoutExpired,
            ) as verification_error:
                return result(Status.REFUSED, detail=f"{error}; verification: {verification_error}")
        return result(
            Status.PREPARATION_FAILURE
            if candidate is None and time.monotonic() < deadline
            else Status.REFUSED,
            detail=str(error),
        )
    finally:
        INVOCATION_DEADLINE.reset(deadline_token)
