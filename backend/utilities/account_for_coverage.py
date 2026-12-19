"""Which named inputs did one statistic read, which did it set aside, and why?

A statistic over fewer inputs than it was named reads like a good result, because a short
denominator is quiet. So every statistic carries a `Coverage`: the keys it was named, the keys
it read and the keys it set aside with a reason. `accounts_for_every_input` is false when a key
vanished or appeared, and nothing downstream may print a verdict on a statistic that fails it.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field


@dataclass(frozen=True, slots=True)
class Coverage:
    named: tuple[str, ...]
    covered: tuple[str, ...]
    set_aside: Mapping[str, tuple[str, ...]] = field(default_factory=dict)

    @property
    def complete(self) -> bool:
        """Every named input was read, none set aside."""
        return not any(self.set_aside.values()) and set(self.covered) == set(self.named)

    def accounts_for_every_input(self) -> bool:
        """Each named key was read or set aside exactly once, and nothing else appeared."""
        seen = [*self.covered, *(key for keys in self.set_aside.values() for key in keys)]
        return len(seen) == len(set(seen)) and set(seen) == set(self.named)

    def counts(self) -> dict[str, object]:
        return {
            "named": len(self.named),
            "covered": len(self.covered),
            "set_aside": {reason: len(keys) for reason, keys in self.set_aside.items() if keys},
        }


def describe_shortfall(coverages: Iterable[Coverage]) -> str:
    """Empty when every named input was read; else how many were, and why the rest were not."""
    held = list(coverages)
    named = sum(len(coverage.named) for coverage in held)
    covered = sum(len(coverage.covered) for coverage in held)
    reasons: dict[str, int] = {}
    for coverage in held:
        for reason, keys in coverage.set_aside.items():
            if keys:
                reasons[reason] = reasons.get(reason, 0) + len(keys)
    if covered == named and not reasons:
        return ""
    aside = "".join(f", {count} set aside: {reason}" for reason, count in reasons.items())
    return f"read {covered} of {named} named{aside}"


def cover(
    named: Iterable[str], read: Iterable[str], set_aside: Mapping[str, Iterable[str]] | None = None
) -> Coverage:
    """A coverage in the order the inputs were named, so two statistics over one set agree on it."""
    named_keys = tuple(named)
    read_keys = set(read)
    return Coverage(
        named=named_keys,
        covered=tuple(key for key in named_keys if key in read_keys),
        set_aside={reason: tuple(keys) for reason, keys in (set_aside or {}).items()},
    )
