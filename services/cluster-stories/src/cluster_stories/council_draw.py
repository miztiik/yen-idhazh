"""Pass one dated Council draw at a time to the job's owned HTTP services."""

import argparse
import signal
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from types import FrameType
from typing import BinaryIO, Literal

from pydantic import Field

from cluster_stories.declare_contracts import (
    Contract,
    DrawStoryPairsRequest,
    DrawStoryPairsResult,
    RecipeIdentity,
)
from cluster_stories.load_settings import (
    identify_recipe,
    load_recipe,
    load_settings,
    resolve_config,
)
from cluster_stories.own_services import ClusterClient, own_cluster
from cluster_stories.read_encoder import read_encoder_binding

SETTINGS_FILE = "config/cluster-stories/settings.json"


class DrawDescription(Contract):
    kind: Literal["recipe"] = "recipe"
    recipe: RecipeIdentity
    window_hours: float = Field(gt=0, allow_inf_nan=False)
    merge_floor: float = Field(ge=0, le=1)
    cosine_weight: float = Field(ge=0, le=1)
    pair_budget: int = Field(gt=0)


class DrawReply(Contract):
    kind: Literal["draw"] = "draw"
    result: DrawStoryPairsResult


class DrawRefused(Contract):
    kind: Literal["refused"] = "refused"
    code: Literal["INVALID_DRAW_REQUEST", "DRAW_FAILED", "REPLY_TOO_LARGE"]


class StopBridge(BaseException):
    """Unwind the owned process contexts before exiting on a job cancellation."""


def write_frame(output: BinaryIO, frame: Contract, max_bytes: int) -> bool:
    payload = frame.model_dump_json().encode("utf-8")
    if len(payload) > max_bytes:
        return False
    output.write(payload + b"\n")
    output.flush()
    return True


def run_bridge(root: Path, encoder_binding: Path, source: BinaryIO, output: BinaryIO) -> None:
    settings_file = resolve_config(root, SETTINGS_FILE)
    settings = load_settings(settings_file)
    recipe = load_recipe(root, settings)
    binding = read_encoder_binding(root, recipe.encoder_preset_file, encoder_binding)
    expected = identify_recipe(recipe, binding.encoder)
    response_limit = settings.max_response_bytes
    request_limit = settings.host.listener.max_body_bytes
    description = DrawDescription(
        recipe=expected,
        window_hours=recipe.window_hours,
        merge_floor=recipe.policy.floor_min,
        cosine_weight=recipe.policy.cosine_weight,
        pair_budget=recipe.draw.pair_budget,
    )
    if not write_frame(output, description, response_limit):
        raise ValueError("Council recipe exceeds the bridge frame bound")
    client: ClusterClient | None = None
    with ExitStack() as stack:
        while frame := source.readline(request_limit + 2):
            if not frame.endswith(b"\n") or len(frame) > request_limit + 1:
                write_frame(output, DrawRefused(code="INVALID_DRAW_REQUEST"), response_limit)
                return
            try:
                request = DrawStoryPairsRequest.model_validate_json(frame)
                if (
                    len(request.articles) > settings.max_articles
                    or len(request.articles) * (len(request.articles) - 1) // 2 > settings.max_pairs
                    or len(request.model_dump_json().encode("utf-8")) > request_limit
                ):
                    raise ValueError("Council draw exceeds the committed request bound")
            except ValueError:
                write_frame(output, DrawRefused(code="INVALID_DRAW_REQUEST"), response_limit)
                continue
            try:
                if client is None:
                    deadline = time.monotonic() + settings.startup_timeout_ms / 1000
                    client = stack.enter_context(
                        own_cluster(root, settings_file, encoder_binding, deadline=deadline)
                    )
                    if client.expected != expected:
                        raise ValueError("Council draw recipe changed after admission")
                result = client.draw(request)
            except Exception:
                write_frame(output, DrawRefused(code="DRAW_FAILED"), response_limit)
                if client is None or client.expected != expected:
                    return
                continue
            if not write_frame(output, DrawReply(result=result), response_limit):
                write_frame(output, DrawRefused(code="REPLY_TOO_LARGE"), response_limit)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--encoder-binding", type=Path, required=True)
    args = parser.parse_args()

    def stop(_signum: int, _frame: FrameType | None) -> None:
        # A second interrupt must not split the owned cluster cleanup.
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        raise StopBridge

    try:
        signal.signal(signal.SIGINT, stop)
        signal.signal(signal.SIGTERM, stop)
        run_bridge(args.root, args.root / args.encoder_binding, sys.stdin.buffer, sys.stdout.buffer)
    except StopBridge:
        return 130
    except (Exception, BaseExceptionGroup):
        sys.stderr.write('{"event":"council_cluster_bridge_failed"}\n')
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
