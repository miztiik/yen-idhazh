"""How is a failure described, or a workflow command escaped, without quoting fetched text?"""

from __future__ import annotations

import sys
from types import TracebackType
from typing import Final, NamedTuple

_PACKAGE: Final = __name__.partition(".")[0]
_DATA_ESCAPES: Final = (("%", "%25"), ("\r", "%0D"), ("\n", "%0A"))
_PROPERTY_ESCAPES: Final = (*_DATA_ESCAPES, (":", "%3A"), (",", "%2C"))


class Cause(NamedTuple):
    """An exception's type and deepest place in this package, never its text."""

    error: str | None
    where: str | None


def cause_of(failure: BaseException | None) -> Cause:
    """Return an exception's type and deepest package frame without reading its message."""
    if failure is None:
        return Cause(None, None)
    where: str | None = None
    frame = failure.__traceback__
    while frame is not None:
        module = frame.tb_frame.f_globals.get("__name__", "")
        if type(module) is str and (module == _PACKAGE or module.startswith(f"{_PACKAGE}.")):
            where = f"{module}:{frame.tb_lineno}"
        frame = frame.tb_next
    return Cause(type(failure).__name__, where)


def escaped_data(text: str) -> str:
    """Escape workflow command data so it cannot start another command."""
    return _replaced(text, _DATA_ESCAPES)


def escaped_property(text: str) -> str:
    """Escape workflow command properties, including their delimiters."""
    return _replaced(text, _PROPERTY_ESCAPES)


def _replaced(text: str, escapes: tuple[tuple[str, str], ...]) -> str:
    for character, escape in escapes:
        text = text.replace(character, escape)
    return text


_HEADER: Final = "Traceback (most recent call last):"
_CAUSE: Final = "The above exception was the direct cause of the following exception:"
_CONTEXT: Final = "During handling of the above exception, another exception occurred:"
_UNNAMED: Final = "?"
_BARE_MODULES: Final = frozenset({"builtins", "__main__"})


def install_crash_printer() -> None:
    """Install the text-free crash printer without importing application dependencies."""
    sys.excepthook = _print_on_exit


def print_trace(failure: BaseException) -> None:
    """Write exception types and frames to stderr, never messages, paths or source lines."""
    sys.stderr.write("\n".join(_lines(failure)) + "\n")


def _print_on_exit(
    kind: type[BaseException], failure: BaseException, trace: TracebackType | None
) -> None:
    print_trace(failure)


def _lines(failure: BaseException) -> list[str]:
    lines: list[str] = []
    for link, sentence in reversed(_chain(failure)):
        if sentence is not None:
            lines.extend(("", sentence, ""))
        frames = _frames(link.__traceback__)
        if frames:
            lines.append(_HEADER)
        lines.extend(frames)
        lines.append(_type_name(type(link)))
    return lines


def _chain(failure: BaseException) -> list[tuple[BaseException, str | None]]:
    chain: list[tuple[BaseException, str | None]] = []
    seen: set[int] = set()
    link: BaseException | None = failure
    while link is not None:
        seen.add(id(link))
        older: BaseException | None = None
        sentence: str | None = None
        if link.__cause__ is not None:
            older, sentence = link.__cause__, _CAUSE
        elif link.__context__ is not None and not link.__suppress_context__:
            older, sentence = link.__context__, _CONTEXT
        if older is not None and id(older) in seen:
            older, sentence = None, None
        chain.append((link, sentence))
        link = older
    return chain


def _frames(trace: TracebackType | None) -> list[str]:
    frames: list[str] = []
    while trace is not None:
        module = _plain(trace.tb_frame.f_globals.get("__name__"))
        frames.append(f"  {module}:{trace.tb_lineno}")
        trace = trace.tb_next
    return frames


def _type_name(kind: type[BaseException]) -> str:
    module = _plain(kind.__module__)
    return kind.__qualname__ if module in _BARE_MODULES else f"{module}.{kind.__qualname__}"


def _plain(name: object) -> str:
    return name if type(name) is str else _UNNAMED
