"""Which server flag spellings name the same setting in the pinned runtime?"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cache
from importlib.resources import files
from types import MappingProxyType
from typing import Any, Final

from idhazh.contracts.knobs.models import ServerOverrides

# These are existing recorded keys, not preferred spellings for runtime argv.
SETTING_KEYS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "n_ctx": "--ctx-size",
        "n_batch": "--batch-size",
        "n_ubatch": "--ubatch-size",
        "n_threads": "--threads",
        "n_parallel": "-np",
        "load_mode": "-lm",
    }
)

DIGESTED_FLAGS: Final = (
    "-ctk",
    "-ctv",
    "-fa",
    "-np",
    "-tb",
    "-cms",
    "-ctxcp",
    "-cram",
    "--cache-prompt",
    "--no-cache-prompt",
    "-sps",
    "--jinja",
    "--no-jinja",
    "--reasoning-preserve",
    "--no-reasoning-preserve",
)

# The resource is the pinned binary's specification, bound to the pin by a test.
RECORDED_SERVER_HELP: Final = "b12359-llama-server-help.txt"
OWNED_NATIVE_FLAGS: Final = frozenset({
    "--host", "--port", "-m", "--model", "-a", "--alias", "-mu", "--model-url",
    "-hf", "-hfr", "--hf-repo", "--models-dir", "--models-preset",
    "--context-shift", "--no-context-shift",
})
_CONSUMED_FLAGS: Final = frozenset((*SETTING_KEYS.values(), *DIGESTED_FLAGS))
_DECLARATION: Final = re.compile(
    r"^(-{1,2}[A-Za-z0-9][A-Za-z0-9-]*(?:,\s*-{1,2}[A-Za-z0-9][A-Za-z0-9-]*)*)"
)


@dataclass(frozen=True)
class _ServerOption:
    flags: tuple[str, ...]
    takes_value: bool


@dataclass(frozen=True)
class ServerFlagContract:
    aliases: Mapping[str, tuple[str, ...]]
    exclusive: tuple[tuple[str, ...], ...]
    options: Mapping[str, _ServerOption]

    def interpret(self, server: Mapping[str, Any]) -> dict[str, Any]:
        """Return recorded keys without changing any supplied spelling or value."""
        for switches in self.exclusive:
            supplied = [flag for flag in switches if flag in server]
            if len(supplied) > 1:
                raise ValueError(f"opposing server switches: {', '.join(supplied)}")
        recorded: dict[str, Any] = {}
        for key, aliases in self.aliases.items():
            supplied = [flag for flag in aliases if flag in server]
            if len(supplied) > 1:
                raise ValueError(f"multiple spellings for {key}: {', '.join(supplied)}")
            if supplied:
                recorded[key] = server[supplied[0]]
        return recorded


def parse_server_help(text: str, consumed: frozenset[str]) -> ServerFlagContract:
    """Read option declarations, never prose or guessed polarity."""
    aliases: dict[str, tuple[str, ...]] = {}
    exclusive: list[tuple[str, ...]] = []
    declarations: list[_ServerOption] = []
    options: dict[str, _ServerOption] = {}
    occurrences: Counter[str] = Counter()
    for line in text.splitlines():
        declaration = _DECLARATION.match(line)
        if declaration is None:
            continue
        flags = tuple(flag.strip() for flag in declaration[1].split(","))
        remainder = line[declaration.end():]
        takes_value = remainder.startswith(" ") and not remainder.startswith("  ")
        declarations.append(_ServerOption(flags, takes_value))
        occurrences.update(flags)
    for option in declarations:
        flags = option.flags
        keys = consumed.intersection(flags)
        named = ", ".join(flags)
        if any(occurrences[flag] != 1 for flag in flags):
            if keys:
                raise ValueError(f"ambiguous server-help declaration: {named}")
            continue
        options.update((flag, option) for flag in flags)
        if not keys:
            continue
        if option.takes_value:
            if len(keys) != 1:
                raise ValueError(f"ambiguous server-help aliases: {named}")
            aliases[next(iter(keys))] = flags
        else:
            # Help groups opposing bare switches on one line, not just aliases.
            if keys != set(flags):
                raise ValueError(f"unsupported bare server-help aliases: {named}")
            aliases.update((key, (key,)) for key in flags)
            if len(flags) > 1:
                exclusive.append(flags)
    missing = consumed.difference(aliases)
    if missing:
        raise ValueError(f"server help declares no consumed flags: {', '.join(sorted(missing))}")
    return ServerFlagContract(
        MappingProxyType(aliases), tuple(exclusive), MappingProxyType(options),
    )


def read_recorded_server_help() -> str:
    return files("idhazh.llm").joinpath(RECORDED_SERVER_HELP).read_text(encoding="ascii")


@cache
def _recorded_flag_contract() -> ServerFlagContract:
    return parse_server_help(read_recorded_server_help(), _CONSUMED_FLAGS)


def interpret_server_flags(server: Mapping[str, Any]) -> dict[str, Any]:
    return _recorded_flag_contract().interpret(server)


def _overridden_spellings(
    overrides: ServerOverrides, *, protected: frozenset[str],
) -> dict[str, str]:
    contract = _recorded_flag_contract()
    recorded = contract.interpret(overrides)
    spellings: dict[str, str] = {}
    for flag, value in overrides.items():
        option = contract.options.get(flag)
        if option is None:
            raise ValueError(f"server_overrides: {flag} is unknown or ambiguous")
        if protected.intersection(option.flags):
            raise ValueError(f"server_overrides: {flag} is owned by the native launcher")
        if flag in spellings:
            raise ValueError(f"server_overrides: {spellings[flag]} and {flag} conflict")
        if option.takes_value != (value is not None):
            expected = "requires an argument" if option.takes_value else "must be a bare switch"
            raise ValueError(f"server_overrides: {flag} {expected}")
        spellings.update((spelling, flag) for spelling in option.flags)
    for key, minimum in ((SETTING_KEYS["n_ctx"], 1), ("-cram", -1)):
        if key in recorded:
            value_text = str(recorded[key])
            if not re.fullmatch(r"-?[0-9]+", value_text) or int(value_text) < minimum:
                raise ValueError(f"server_overrides: {key} must be an integer >= {minimum}")
    return spellings


def merge_server_overrides(
    preset: Mapping[str, Any], overrides: ServerOverrides, *, companion_flags: frozenset[str],
) -> dict[str, Any]:
    """Replace equivalent options in place; append new options in declared order."""
    spellings = _overridden_spellings(overrides, protected=OWNED_NATIVE_FLAGS | companion_flags)
    effective: dict[str, Any] = {}
    for flag, value in preset.items():
        replacement = spellings.get(flag)
        if replacement is None:
            effective[flag] = value
        else:
            effective[replacement] = overrides[replacement]
    effective.update(overrides)
    return effective
