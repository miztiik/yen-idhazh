"""Why does recovery refuse one retained input?

Each reason names one cause and carries the sentence an operator reads, so a caller or a test
matches the cause and never the wording. The subject of a refusal - a file, an artifact, an
inventory key - travels in `paths` and is appended to the message.
"""

from __future__ import annotations

from enum import StrEnum

from utilities.publication_request import IntegrityError


class RefusalReason(StrEnum):
    """One cause a retained recovery input is refused, valued by its operator-facing sentence."""

    # The platform's own listings and downloads.
    RUN_ID_NOT_POSITIVE = "source run must be a positive platform run ID"
    PLATFORM_LIST_MISSING = "platform response has no list for the requested inventory"
    PAGINATION_ENDED_EARLY = "platform pagination ended before its declared count"
    ARTIFACT_EXPIRED_FOREIGN_OR_AMBIGUOUS = "source artifacts are expired, foreign or ambiguous"
    NO_PLANNER_ARTIFACT = "source run has no retained planner article-text artifact"
    ANOTHER_SOURCE_RUN = "platform returned another source run"
    CHECKSUM_DIFFERS_FROM_DIGEST = "downloaded artifact checksum differs from platform digest"

    # One downloaded archive.
    NOT_A_ZIP_ARCHIVE = "source artifact is not a readable ZIP archive"
    UNSAFE_OR_DUPLICATE_FILE = "artifact contains an unsafe or duplicate file"
    CORRUPT_FILE_BYTES = "source artifact has corrupt file bytes"

    # The planner's selected-articles file.
    NO_SELECTED_ARTICLES_FILE = "planner artifact has no selected-articles.json"
    SELECTED_ARTICLES_UNUSABLE = "planner selected-articles file cannot be used"

    # The saved worker output.
    UNDISPATCHED_SHARD_ARTIFACT = "items artifact names an undispatched shard"
    SUCCESSFUL_WORKER_ARTIFACT_MISSING = "successful worker has no retained items artifact"
    WORKER_PAYLOAD_INVALID = "worker payload does not validate against its contract"
    PAYLOAD_NAMES_ANOTHER_ITEM = "worker payload identifies another planned item"
    PAYLOAD_ADDRESS_MISMATCH = "worker payload does not match its planned address"
    RECORD_FROM_ANOTHER_RUN = "worker record belongs to another source run"
    RECORD_FROM_ANOTHER_SHARD = "worker record belongs to another shard"
    UNPLANNED_WORKER_FILE = "artifact contains an unplanned worker file"
    SHARED_BYTES_DISAGREE = "worker artifacts disagree on shared bytes"
    SOURCE_ARTICLE_MISSING = "worker output has no saved source article"

    # Restoring into the checkout.
    NO_WORKER_OUTPUT = "source run has no retained worker output"
    FOREIGN_ITEM_DIRECTORY_FILES = "recovery item directory contains foreign files"
    FOREIGN_STAGED_INPUT = "restore would touch foreign staged input"
    FOREIGN_LOCAL_BYTES = "restore would replace foreign local bytes"


class RecoveryRefusalError(IntegrityError):
    """A recovery input was refused for `reason`; `paths` names the offending files or keys.

    The message is the reason's sentence followed by the subject, each name escaped by `ascii`, so
    a name read from an artifact cannot put a second line or a control character in a log. An
    unusable selected-articles file adds the reader's own account of why, which names field paths
    and error types and never article text.
    """

    def __init__(self, reason: RefusalReason, paths: tuple[str, ...] = ()) -> None:
        subject = f": {', '.join(ascii(path) for path in paths)}" if paths else ""
        super().__init__(f"{reason.value}{subject}", paths)
        self.reason = reason
