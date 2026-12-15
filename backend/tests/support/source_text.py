"""The fence markers the cleaner declares, for the tests that read a prompt's structure.

A hand copy for test code only. Production never names the fence: `untrusted_block`
asks the cleaner for it. `test_source_text_binding.py` asks a real listener for its
declaration and fails when either side moves.
"""

from __future__ import annotations

from typing import Final

FENCE_OPEN: Final = "<<<UNTRUSTED_SOURCE_TEXT>>>"
FENCE_CLOSE: Final = "<<<END_UNTRUSTED_SOURCE_TEXT>>>"
