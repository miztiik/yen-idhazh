"""Read current model settings separately from the weight facts recorded by past runs."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Annotated, Any, ClassVar, Final, Literal

from pydantic import Field, model_validator

from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    Model,
    Slug,
)
from idhazh.contracts.knobs.removed import refuse_a_removed_knob

COMPANION_PATH_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*(?:/[A-Za-z0-9][A-Za-z0-9._-]*)*$"
MODEL_REPOSITORY_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._-]*$"
WEIGHTS_FILE_PATTERN: Final = r"^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$"
NATIVE_FLAG_PATTERN: Final = r"^--?[A-Za-z0-9][A-Za-z0-9-]*$"

#: The key llama-server itself reads to switch reasoning, so it cannot vary per
#: model: the server parses `chat_template_kwargs.enable_thinking` as a boolean,
#: its `--reasoning on|off` flag sets the same key, and it passes
#: `enable_thinking` to every chat template it renders. A template that names
#: its switch otherwise sets that variable in `chat_template_kwargs`.
THINKING_SWITCH_KEY: Final = "enable_thinking"


class PresetCompanion(Model):
    """A source in an active preset; file identities belong to run evidence."""

    repo: str = Field(pattern=MODEL_REPOSITORY_PATTERN)
    file: str = Field(pattern=COMPANION_PATH_PATTERN)
    flag: str | None = Field(default=None, pattern=NATIVE_FLAG_PATTERN)


class ModelEntry(Model):
    """The Python read projection of the native active preset, never a launch record."""

    id: Slug
    repo: str = Field(pattern=MODEL_REPOSITORY_PATTERN)
    file: str = Field(pattern=WEIGHTS_FILE_PATTERN)
    quantisation: str = Field(pattern=r"^[A-Za-z0-9._-]+$")
    hf_base_repo: str | None = Field(default=None, pattern=MODEL_REPOSITORY_PATTERN)
    server: dict[
        Annotated[str, Field(pattern=NATIVE_FLAG_PATTERN)], str | bool | int | float | None,
    ]
    companion_files: tuple[PresetCompanion, ...] = ()

    arch: str = Field(
        min_length=1,
        description=(
            "The architecture name inside the GGUF - its `general.architecture` key, "
            "which reads `qwen35` for the weights this entry names. Required and with "
            "no default: an entry that inherits the incumbent's architecture claims "
            "something nobody checked. It is what a person reads when they want to know "
            "which family a committed entry belongs to, and it names the family in a "
            "refusal when a rule cannot read this model's template."
        ),
    )
    status: Literal["active", "retired"] = Field(
        default="active",
        description="Whether this preset can launch a server. Retired presets remain readable.",
    )
    thinking_close: str | None = Field(
        default=None,
        min_length=1,
        description=(
            "What this model writes to close its reasoning block. It is also this preset's "
            "own declaration that reasoning is wanted: with no `summarizer_reasoning`, every "
            "digest request sets llama-server's `enable_thinking` to whether this is "
            "declared. `summarizer_reasoning` `off` stops the digest thinking though this is "
            "declared, and `on` is refused where it is not. Rendered completions stop their "
            "first span here; Digest summary chat uses the runtime's template to close "
            "reasoning within one request. It is declared rather than derived because a "
            "generation prompt never contains the closing marker."
        ),
    )
    chat_template_kwargs: dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "Additional template variables, sent unchanged during template derivation "
            "and chat requests. It must not repeat `enable_thinking`, llama-server's own "
            "reasoning switch, which thinking_close decides unless the stage's own "
            "reasoning setting does. A template that names its switch differently sets it "
            "here, and that model then runs only at the setting written."
        ),
    )
    reasoning_delimiters: tuple[
        Annotated[str, Field(min_length=1)], Annotated[str, Field(min_length=1)]
    ] | None = Field(
        default=None,
        description=(
            "An explicit opening and closing pair for legacy inline reasoning. Null "
            "means no inline parser. Runtime reasoning_content and separate reasoning "
            "spans need no delimiter pair."
        ),
    )
    sampling: dict[str, Any] = Field(
        description=(
            "What decides which token is drawn, spelled exactly as the request body "
            "spells it - `temperature`, `top_k`, `min_p`, `repeat_penalty`. Sent whole "
            "and never translated, so naming one more sampler is a key here and no "
            "edit anywhere else, and a key this runtime does not accept is refused at "
            "request time with the key named. A sampling value cannot reach the "
            "command line because the argv builder reads only the block above."
        ),
    )
    request_timeout_minutes: float = Field(
        gt=0.0,
        description=(
            "How long one POST may wait for an answer. Required, because llama-server "
            "has no default that bounds it and this project multiplies it by sixty. It "
            "sits beside the sampling block rather than inside it: it is how long the "
            "client waits, so it never goes on the wire, and a key in the block that "
            "is splatted into a request body would be sent to the server."
        ),
    )

    @model_validator(mode="after")
    def _the_reasoning_switch_has_one_owner(self) -> ModelEntry:
        """Only `thinking_close` or a stage's setting sets the switch, never a variable."""
        if THINKING_SWITCH_KEY in self.chat_template_kwargs:
            raise ValueError(
                f"chat_template_kwargs repeats {THINKING_SWITCH_KEY!r}; "
                "thinking_close decides that switch unless the stage's own reasoning "
                "setting does"
            )
        return self

    @model_validator(mode="after")
    def _model_paths_do_not_collide(self) -> ModelEntry:
        paths = {self.file.lower(), *(item.file.lower() for item in self.companion_files)}
        if len(paths) != len(self.companion_files) + 1 or any(
            parent in paths for path in paths for parent in _parent_paths(path)
        ):
            raise ValueError("model asset paths must be distinct and cannot contain one another")
        return self

    @model_validator(mode="before")
    @classmethod
    def _a_removed_settings_knob_is_refused_by_name(cls, data: Any) -> Any:
        """A config file is refused by name; recorded model references are unaffected."""
        return refuse_a_removed_knob("models.<role>", data, SUPERSEDED_ENTRY_NAMES)


def _parent_paths(path: str) -> tuple[str, ...]:
    parts = path.split("/")
    return tuple("/".join(parts[:index]) for index in range(1, len(parts)))


#: The entry keys a person may no longer write, and where each one went. Each is
#: refused by name rather than by "extra inputs are not permitted", which tells
#: an operator nothing about where their number went.
#:
#: `inference` held one typed block that both named llama-server's flags under
#: this project's own spellings and carried the request values. The file now
#: spells the flags as the binary spells them, so nineteen keys that existed to
#: be translated have no translation left to do.
#:
#: `turns` was a hand-transcribed copy of the model's own chat template. The
#: server reads those markers off the template it renders through, so there is
#: nothing left for a person to write down and nothing to point them at.
#:
#: `request` named the envelope rather than the setting, and held the client's
#: own timeout beside three values that go on the wire. The wire values are the
#: `sampling` block and the timeout is a field of its own.
#:
#: `thinking_kwarg` named the template variable that switches reasoning. That
#: variable is llama-server's own `enable_thinking` for every model, so nothing
#: replaces it; a template that names its switch differently sets it in
#: `chat_template_kwargs`.
SUPERSEDED_ENTRY_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "inference": "models.<role>.server and models.<role>.sampling",
        "request": "models.<role>.sampling and models.<role>.request_timeout_minutes",
        "draft": "models.<role>.companion_files and models.<role>.server",
        "turns": "",
        "thinking_kwarg": "",
        "revision": "",
        "sha256": "",
        "byte_count": "",
        "declared_for": "",
    }
)


#: The `models` keys this block used to carry. `inference` held a single
#: settings block that both roles were served on, so a swap of either entry
#: inherited numbers measured against the other. There is no lift onto the
#: entries, because the lift IS the inheritance: it would hand a swapped entry
#: the previous weights' numbers and raise nothing. `visual_planner` and its
#: older spelling `route` named the retired small model; the summarizer's calls
#: replaced it, so nothing answers for them. `summarize` named the
#: slot after the job rather than after what fills it, and a slot holds a model
#: (`CLAUDE.md` section 1a).
SUPERSEDED_MODELS_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "inference": "models.<role>.server",
        "summarize": "models.summarizer",
        "route": "",
        "visual_planner": "",
    }
)


class ModelsConfig(Contract):
    """Read the selected model's settings without using its source to fetch weights."""

    __schema_stem__: ClassVar[str] = "models-config"
    __require_explicit_version__: ClassVar[bool] = True
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-22",
            change="Active settings name sources without selecting immutable model bytes.",
            why="The native serving owner observes and verifies the files for each run.",
        ),
        ChangelogEntry(
            version="2026-12-21",
            change="`thinking_kwarg` is removed; the switch is llama-server's `enable_thinking`.",
            why="The server defines that key, so a per-model declaration only copied it.",
        ),
        ChangelogEntry(
            version="2026-12-06",
            change="Model entries can be retired without deleting their presets.",
            why="Only server launch is blocked; existing presets default to active.",
        ),
        ChangelogEntry(
            version="2026-11-08",
            change="Companion files accept safe relative POSIX paths, preserving subdirectories.",
            why="See docs/concepts/config/model-file.md for companion path compatibility.",
        ),
        ChangelogEntry(
            version="2026-09-23T01:00",
            change="The slot is `summarizer`; a file still naming the verb is refused.",
            why="A slot holds a model, so its name is a noun.",
        ),
        ChangelogEntry(
            version="2026-09-21",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    version: Literal["2026-12-22"]
    summarizer: ModelEntry

    @model_validator(mode="before")
    @classmethod
    def _a_removed_key_is_refused_by_name(cls, data: Any) -> Any:
        return refuse_a_removed_knob("models", data, SUPERSEDED_MODELS_NAMES)
