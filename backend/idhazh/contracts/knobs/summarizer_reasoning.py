"""How does the digest's optional `summarizer_reasoning` change whether its model thinks?"""

from __future__ import annotations

from typing import Final

from idhazh.contracts.knobs.reasoning import ReasoningOn, ReasoningSetting

#: What a `summarizer_reasoning` that carries a budget is refused with. The TypeScript copy,
#: `SUMMARIZER_BUDGET_REFUSAL` in `packages/common-contracts/src/declare-summarizer-reasoning.ts`,
#: spells it the same, and a test in each language holds the two equal.
BUDGET_REFUSAL: Final = (
    "summarizer_reasoning takes no budget_tokens: the digest does not cap thinking separately, "
    "and sampling.max_tokens in the model file bounds the whole reply. Leave budget_tokens out."
)

NULL_REFUSAL: Final = (
    "summarizer_reasoning is left out to let the model preset decide whether the digest "
    "thinks; null is not a second spelling of that"
)


def refuse_what_the_digest_cannot_take(setting: ReasoningSetting | None, *, written: bool) -> None:
    """The shared vocabulary minus a budget, and minus a null that would stand for absent.

    `written` says whether the config spelled the key at all, which a default does not: only a
    null the config wrote is refused, because absent is the one spelling of no override.

    The digest's reply is bounded as a whole by the model file's `sampling.max_tokens`, so a
    cap on the thinking alone has nothing to bound separately. A budget is refused by name
    instead of being sent: a setting that says one thing while the requests do another is the
    defect, and nothing downstream would show it.
    """
    if setting is None:
        if written:
            raise ValueError(NULL_REFUSAL)
        return
    if isinstance(setting, ReasoningOn) and setting.budget_tokens is not None:
        raise ValueError(BUDGET_REFUSAL)


def choose_digest_thinking_close(
    reasoning: ReasoningSetting | None, *, thinking_close: str | None, declared_by: str
) -> str | None:
    """The marker the digest's reply closes its thinking with, or None where the run does not think.

    Absent `reasoning` leaves the decision to the preset, exactly as before the setting
    existed: the run thinks when the preset declares `thinking_close`. `off` drops the marker
    and `on` keeps it. `on` against a preset that declares none is refused by name rather
    than run with thinking off. `declared_by` names that preset in the refusal.

    The marker is returned rather than a flag because it already is the one fact every
    reader of a run's thinking turns on: it is the reply opening's choice, the envelope's
    digest, and the room a reply budget reserves for closing the reasoning.
    """
    if reasoning is None:
        return thinking_close
    if reasoning.mode == "off":
        return None
    if thinking_close is None:
        raise ValueError(
            f'The digest sets summarizer_reasoning.mode "on", but {declared_by} declares no '
            "thinking_close, so its model cannot think. Remove summarizer_reasoning, set its "
            'mode "off", or name a preset that declares thinking_close.'
        )
    return thinking_close
