"""Split authored text into expected text-analysis sentence spans."""

import re

from idhazh.ask_text_analysis import Sentence


def sentences_of(text: str) -> tuple[Sentence, ...]:
    return tuple(
        Sentence(found.group(), found.start(), found.end())
        for found in re.finditer(r"\S(?:.*?\S)?(?:[.!?](?=\s|$)|$)", text, re.DOTALL)
    )
