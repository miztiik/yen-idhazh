"""Would a reader's browser refuse the day the build was happy with?

A day has two readers and they read different files. `DigestDay` is what the
build opens off disk, and the runner parses it. `DigestView` is the projection
a reader's browser fetches, and a day that is fine on disk can still project to
something the served contract refuses - a story with no key point, say, which
the build never looked at because that story sits past the document's seed.

The projection is asked of the JSON object rather than the model, so a day that
already failed `DigestDay` is still asked this question. Reporting both in one
run is the difference between one fix and two.
"""

from __future__ import annotations

import subprocess

from pydantic import ValidationError

from idhazh import config
from idhazh.contracts.digest_day import CURRENT_LABEL_FIELDS
from idhazh.contracts.digest_view import DigestView
from idhazh.publication_checks.registry import (
    Check,
    CheckResult,
    CheckScope,
    CommittedDay,
    DayContext,
)


def _fault(day: CommittedDay) -> str | None:
    """Check the candidate bytes the runner already read, without reopening the day."""
    items = day.raw.get("items")
    current = isinstance(items, list) and any(
        isinstance(item, dict) and CURRENT_LABEL_FIELDS.intersection(item) for item in items
    )
    try:
        if current:
            projected = subprocess.run(
                ["bun", "run", "--no-install", "scripts/stage-publication.mjs", "--project-day"],
                cwd=config.REPO_ROOT / "frontend",
                input=day.payload,
                capture_output=True,
                check=True,
            )
            view = DigestView.model_validate_json(projected.stdout)
            if view.sections is None:
                raise ValueError("the served day did not project section memberships")
        else:
            DigestView.project(day.raw)
    except ValidationError as error:
        return f"{day.date} fails digest-view.schema.json: {error.error_count()} problems\n{error}"
    except subprocess.CalledProcessError as error:
        return f"{day.date} cannot be projected for serving: staging exited {error.returncode}"
    except OSError as error:
        return f"{day.date} cannot run the staging projector: {error.strerror}"
    except (TypeError, AttributeError, ValueError) as error:
        # A shape nobody anticipated. It still fails, and it still names the day
        # - a stack trace on day three of twelve says neither which day nor why.
        return f"{day.date} cannot be projected for serving: {type(error).__name__}: {error}"
    return None


def _run(ctx: DayContext) -> CheckResult:
    faults = [fault for day in ctx.days if (fault := _fault(day)) is not None]
    return CheckResult(faults=tuple(faults))


CHECK = Check(name="projection", scope=CheckScope.DAY, run=_run)
