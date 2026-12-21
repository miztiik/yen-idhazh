"""The trust boundary's control, crossed exactly once.

Anything the pipeline pulls from the open web is untrusted (Guardrail #11). A
system prompt asking a model to ignore embedded instructions is a request, not
a control - it is written in the same channel as the attack and loses to a
better-worded attack. The controls are the cleaner and the output schema.

The cleaner is one TypeScript module (`packages/common-contracts/src/source-text`)
that the machine listener serves. This module is Python's door to it and holds no
rule of its own: each function below is one call to the listener, and a process with
no listener fails at the call rather than cleaning by a copy of the rules
(`idhazh.source_text_client`). Three guarantees, and nothing else:

- `sanitize` removes the machinery an injection needs: the invisible characters
  that hide it, the chat-control tokens that would end the user's turn, the
  encoded blob that smuggles it past a reader, and the address it would
  exfiltrate to.
- `untrusted_block` is the only way source text is ever handed to a model, and
  the text can never close the fence it sits inside, because the fence markers
  do not survive cleaning.
- `why_a_forged_turn_would_survive` answers, for one rendered turn marker,
  whether the first guarantee reaches it. `idhazh.llm.server` asks it of every
  marker it derives from a model's own template and refuses the run that fails,
  so a model from a family the cleaner does not know stops the run before the
  first article rather than opening a turn boundary on it.

The bounds are structural, not tunable. A knob that weakens the trust boundary is
a knob that gets widened during an incident.
"""

from __future__ import annotations

from functools import cache
from typing import Any, Final

from idhazh.source_text_client import (
    CHECK_TURN_MARKER_PATH,
    CLEAN_SOURCE_TEXT_PATH,
    FENCE_SOURCE_TEXT_PATH,
    GET_SOURCE_TEXT_DECLARATION_PATH,
    SourceTextError,
    ask_source_text,
)

#: What replaces a removed span, so a sentence still reads and a reader can see
#: that something was taken out rather than silently losing it. The cleaner owns
#: these two; `test_source_text_binding.py` asks it for them.
LINK_PLACEHOLDER: Final = "[link]"
BLOB_PLACEHOLDER: Final = "[omitted]"


def _answered(answer: dict[str, Any], field: str, operation: str) -> Any:
    if field not in answer:
        raise SourceTextError(f"{operation}: the answer has no {field!r}")
    return answer[field]


def sanitize(text: str) -> str:
    """Strip what an injection needs, keep what the article says.

    Idempotent: cleaning cleaned text is a no-op, so a defensive second pass at the
    prompt boundary costs nothing and cannot be forgotten.
    """
    cleaned = _answered(
        ask_source_text(CLEAN_SOURCE_TEXT_PATH, {"text": text}), "text", "clean-source-text"
    )
    if not isinstance(cleaned, str):
        raise SourceTextError("clean-source-text: the cleaned text was not a string")
    return cleaned


def untrusted_block(text: str) -> str:
    """The only way source text is ever handed to a model.

    It goes in the user turn, fenced and labelled as data. It never reaches a
    system prompt, and it cannot close the fence: the cleaner removes the markers
    from the text itself, rather than trusting a caller to have cleaned it earlier.
    """
    block = _answered(
        ask_source_text(FENCE_SOURCE_TEXT_PATH, {"text": text}), "block", "fence-source-text"
    )
    if not isinstance(block, str):
        raise SourceTextError("fence-source-text: the block was not a string")
    return block


def why_a_forged_turn_would_survive(marker: str) -> str | None:
    """Why an article writing this turn marker verbatim would still carry it.

    `None` means the cleaner strips it, so a forged turn spelled this way dies at
    extraction. Anything else is the sentence a refusal quotes.

    It answers about one string and knows nothing about where the string came
    from. `idhazh.llm.server` is what asks it, over the markers a model's own
    template really rendered.
    """
    reason = _answered(
        ask_source_text(CHECK_TURN_MARKER_PATH, {"marker": marker}), "reason", "check-turn-marker"
    )
    if reason is not None and not isinstance(reason, str):
        raise SourceTextError("check-turn-marker: the reason was neither text nor null")
    return reason


@cache
def sanitizer_version() -> str:
    """The identity of the cleaner that answers, once per process.

    It is a recorded pipeline input, so a transformation that changed would otherwise
    leave every prior summary looking current. The cleaner derives it from its own
    implementation files and the caller compares it, never parses it.
    """
    identity = _answered(
        ask_source_text(GET_SOURCE_TEXT_DECLARATION_PATH), "identity", "get-source-text-declaration"
    )
    if not isinstance(identity, str) or not identity:
        raise SourceTextError("get-source-text-declaration: the identity was not a string")
    return identity
