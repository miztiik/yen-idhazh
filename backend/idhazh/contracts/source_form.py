"""Which form the extracted page's evidence supports."""

from enum import StrEnum


class SourceForm(StrEnum):
    ARTICLE = "article"
    ABSTRACT = "abstract"
    UNKNOWN = "unknown"
