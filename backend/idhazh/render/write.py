"""Write a compiled visual's data beside the day that names it.

The file lives next to the payload that references it, so a day is one
directory a reader, a retention pass or a human with a file browser can reason
about without an index.

**One published file per visual since 2026-09-13**, and it is data rather than a
picture: the reader's browser draws the chart and the pipeline never does
(`docs/architecture/publishing/visuals.md`). The SVG writer that stood here is
gone with the renderer.
"""

from __future__ import annotations

import logging
import tempfile
from pathlib import Path
from typing import Final

from idhazh import completed_writes, telemetry
from idhazh.contracts.element import ElementTable
from idhazh.contracts.item_health import ItemStage
from idhazh.contracts.knobs.visuals import VisualsConfig
from idhazh.contracts.visual import VisualPlan
from idhazh.contracts.visual_decision import (
    VisualDecision,
    VisualKind,
    VisualState,
)
from idhazh.render.chart import CompileError, compile_chart
from idhazh.sanitize import sanitize
from idhazh.utc_clock import utc_now

LOG: Final = logging.getLogger("idhazh")

#: What a visual's published data is filed as. It was `.svg` until 2026-09-13,
#: when the drawing moved into the reader's browser and the marks became the
#: only thing the pipeline publishes for a picture.
SUFFIX: Final = ".json"


def asset_relpath(date: str, item_id: str) -> str:
    """`digest/<YYYY>/<MM>/<DD>/<item_id>.json`, POSIX and digest-free.

    The name is the item's own id - the same `<vertical>-<id>` a reader already
    lands on as an anchor - so the path is a function of the item and of
    nothing else. A counter has to be seeded from somewhere, and the only thing
    available to seed it from was the day's directory: two runs of one day read
    that directory before either had pushed, both wrote `energy-03.svg` for
    different items, and the rebase lost the whole day. An identity cannot be
    read from a directory, so no two runs and no two shards can choose one path
    for two stories.

    `digest.json` and `run.json` are the day's own payloads and sit in the same
    directory. Neither can ever collide with one of these: an item id has to end
    in a hyphen and a run of digits or sixteen base32 symbols, so no item is
    called `digest` or `run`.

    Relative to `frontend/public/`, which is what the payload carries and what
    the page appends to its base path.
    """
    year, month, day = date.split("-")
    return f"digest/{year}/{month}/{day}/{item_id}{SUFFIX}"


def write_bytes_atomic(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile("wb", dir=path.parent, delete=False)
    try:
        with handle:
            handle.write(payload)
        Path(handle.name).replace(path)
        completed_writes.record(path, payload)
    except BaseException:
        Path(handle.name).unlink(missing_ok=True)
        raise


def render_planned_visual(
    decision: VisualDecision,
    plan: VisualPlan,
    table: ElementTable,
    *,
    public_root: Path,
    relpath: str,
    visuals: VisualsConfig,
    run_id: str | None = None,
) -> VisualDecision:
    """A validated plan becomes a published data file, or the item stays decided to nothing.

    The whole path in one call: compile the plan over the article's elements,
    write the marks where the day payload will point, and hand back the decision
    carrying them. It exists so the one place a plan turns into a published
    picture is one place rather than three call sites that can each get the
    order wrong, and so no caller has to remember a `try` around the compile.

    **`decision` arrives as the `none` it is.** `VisualDecision` refuses a
    `chart` that carries no spec, and the spec is what this function makes - so
    the item is decided to nothing until a plan compiles, and it is promoted
    through the contract's own validation rather than around it.

    **A plan this build cannot compile stays `none`, and that is the contract's
    ruling rather than a shortcut.** `render_failed` means marks were compiled
    and the file did not land; a plan that never compiled has no spec to record,
    and the shape will not hold one. Which gate refused it is `none_reason`'s to
    say, and the caller sets it.

    **Nothing is drawn here and nothing is drawn anywhere in this repository.**
    The reader's browser draws the chart from 2026-09-13
    ([`docs/architecture/publishing/visuals.md`](../../../docs/architecture/publishing/visuals.md)),
    so the compiled marks are the last thing the pipeline writes for a picture
    and the first thing the drawing code reads.

    **A file that would not land says so.** Until 2026-09-14 this branch
    returned in silence, so a full disk and a planner that correctly found
    nothing to draw reached an operator as the same thing - a story with no
    picture. `run_id` is what names the run in that line; it defaults to empty
    because a fixture builder has no run, and the line is still worth writing
    without one.
    """
    if decision.kind is not VisualKind.NONE:
        raise ValueError("a planned visual starts as an item decided to nothing")
    if plan.type is not None and decision.planned_type is None:
        decision = VisualDecision.model_validate(
            decision.model_dump(mode="json")
            | {"planned_type": plan.type.value, "downgrade_depth": 0}
        )
    try:
        compiled = compile_chart(plan, table, visuals=visuals)
    except CompileError as error:
        return VisualDecision.model_validate(
            decision.model_dump(mode="json") | {"rationale": sanitize(str(error))}
        )
    planned = VisualDecision.model_validate(
        decision.model_dump(mode="json")
        | {
            "kind": VisualKind.CHART.value,
            "none_reason": None,
            "spec": compiled.data.to_json(),
            "alt_text": compiled.alt_text,
            "chart_evidence": compiled.evidence.model_dump(mode="json"),
        }
    )
    try:
        write_bytes_atomic(public_root / relpath, compiled.data.to_json().encode("utf-8"))
    except OSError as error:
        log_render_failed(planned, error=error, run_id=run_id)
        return VisualDecision.model_validate(
            planned.model_dump(mode="json") | {
                "visual_state": VisualState.RENDER_FAILED,
                "failure_detail": f"the data file could not be written: {type(error).__name__}",
            }
        )
    return VisualDecision.model_validate(
        planned.model_dump(mode="json") | {
            "visual_state": VisualState.RENDERED,
            "data_path": relpath,
            "rendered_type": compiled.data.type,
            "marks": len(compiled.data.encoding.quantity),
        }
    )


def log_render_failed(planned: VisualDecision, *, error: OSError, run_id: str | None) -> None:
    """The marks compiled and the file did not land, said out loud.

    `src` is the step that broke rather than the stage the item ends at, which
    is what `ItemStage.VISUAL` is for: the item still publishes, shorter, and
    still leaves a `publish` census row. The two facts an operator needs are
    which item lost its picture and what kind of `OSError` it was - a full disk
    and a read-only tree are two different fixes and the exception class is the
    only thing that separates them.

    `failure_detail` is not carried. It is an `UntrustedLine` by type, and a
    typed exception name and a closed enum value are what may leave the process
    (Guardrail #11).
    """
    LOG.warning(
        "%s",
        telemetry.event(
            ts=utc_now(),
            src=ItemStage.VISUAL,
            run=run_id,
            name=telemetry.EventName.ITEM_VISUAL_FAILED,
            level=telemetry.EventLevel.WARNING,
            ctx={
                "item_id": planned.item_id,
                "url_key": planned.url_key,
                "model_id": planned.model_id,
            },
            data={
                "visual_state": VisualState.RENDER_FAILED.value,
                "error_type": type(error).__name__,
            },
        ),
    )
