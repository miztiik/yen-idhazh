"""Which committed model preset may this Council invocation serve for a judge?"""

import hashlib
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path

from idhazh import config
from idhazh.contracts.council_invocation import SelectedJudge, SelectedModel
from idhazh.contracts.knobs.council import CouncilConfig, JudgeRefusalError
from idhazh.contracts.knobs.models import ServerOverrides


@dataclass(frozen=True, slots=True)
class VerifiedModel:
    """A selected model and the launch flags read from the same checkout."""

    selection: SelectedModel
    server_overrides: ServerOverrides


_ADMITTED: ContextVar[tuple[Path, VerifiedModel] | None] = ContextVar(
    "admitted_council_model", default=None,
)


def _resolve_model(council: CouncilConfig, judge_id: str) -> VerifiedModel | None:
    source = config.load_judge_model_source(council, judge_id)
    models_file = source.models_file
    if models_file is None:
        return None
    root = council.config_dir
    assert root is not None
    try:
        preset = (root / models_file).read_bytes()
        entry = config.parse_models(
            models_file, preset.decode("utf-8"), server_overrides=source.server_overrides,
        ).summarizer
        if entry.sha256 is None or entry.revision is None:
            raise ValueError("a judge's model requires pinned weights")
        return VerifiedModel(
            selection=SelectedModel(
                models_file=models_file,
                preset_sha256=hashlib.sha256(preset).hexdigest(),
                model_id=entry.id,
                weights_sha256=entry.sha256,
            ),
            server_overrides=source.server_overrides,
        )
    except (OSError, ValueError) as error:
        raise JudgeRefusalError(judge_id, f"config/{models_file} is refused") from error


def bind_model(council: CouncilConfig, judge_id: str) -> SelectedModel | None:
    bound = _resolve_model(council, judge_id)
    return bound.selection if bound is not None else None


def verify_model(council: CouncilConfig, judge: SelectedJudge) -> VerifiedModel | None:
    bound = _resolve_model(council, judge.tenant)
    if judge.model != (bound.selection if bound is not None else None):
        raise JudgeRefusalError(judge.tenant, "selected model differs from its committed preset")
    return bound


@contextmanager
def use_model(root: Path | None, model: VerifiedModel | None) -> Iterator[None]:
    if model is not None and root is None:
        raise ValueError("a selected model requires its committed config root")
    token = _ADMITTED.set((root, model) if root is not None and model is not None else None)
    try:
        yield
    finally:
        _ADMITTED.reset(token)


def load_admitted_settings() -> config.Settings:
    admitted = _ADMITTED.get()
    if admitted is None:
        raise ValueError("this Council shard has no admitted model")
    root, verified = admitted
    model = verified.selection
    settings = config.load(
        root, models_file=model.models_file, server_overrides=verified.server_overrides,
    )
    if not any(
        digest.path == f"config/{model.models_file}" and digest.sha256 == model.preset_sha256
        for digest in settings.digests
    ):
        raise ValueError("the judge's loaded preset differs from the admitted model")
    return settings
