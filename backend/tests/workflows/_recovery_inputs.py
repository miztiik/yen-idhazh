"""What planner and worker archives does a recovery test start from?"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

from pipeline._builders import article, summary
from support.selected_articles import DAY, article_row, write_selected_articles

from idhazh.contracts.article import LEGACY_ARTICLE_LABEL_FIELDS, Article
from idhazh.contracts.run_plan import PlannedItem
from idhazh.contracts.summary import Summary
from idhazh.read_selected_articles import SelectedInput, read_selected_input
from utilities.digest_recovery_download import SELECTION_KEY, SourceRun
from utilities.digest_recovery_inputs import SELECTED_MEMBER

#: The planner's diagnostic export, which recovery never reads, so its bytes need not be JSON.
PARSED_MEMBER = "parsed-articles.jsonl"

#: The platform run the planner's file names as its own.
SOURCE_EXECUTION = 1


def zipped(files: dict[str, bytes]) -> bytes:
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return stream.getvalue()


def selection_archive(file: Path) -> bytes:
    """The planner's artifact: its selected-articles file and the diagnostic export."""
    return zipped({SELECTED_MEMBER: file.read_bytes(), PARSED_MEMBER: b"{ not read\n"})


def worker_article(item: PlannedItem) -> Article:
    """The Article a worker saves for one selected item."""
    kept = {
        name: value
        for name, value in article().model_dump().items()
        if name not in LEGACY_ARTICLE_LABEL_FIELDS
    }
    return Article.model_validate(
        kept
        | {
            "item_id": item.item_id,
            "url_key": item.url_key,
            "canonical_url": str(item.canonical_url),
            "source_id": item.source_id,
            "section_id": None,
            "tags": [],
        }
    )


def worker_summary(item: PlannedItem) -> Summary:
    """The Summary a worker saves for one selected item."""
    return Summary.model_validate(
        summary().model_dump() | {"item_id": item.item_id, "url_key": item.url_key}
    )


def saved_inputs(
    root: Path, source: str, *, workers: tuple[int, int] = (0, 1)
) -> tuple[SelectedInput, SourceRun, dict[str, bytes]]:
    """A run of two selected articles whose worker 1 failed and kept no artifact.

    The planner's file is written under `root`. `workers` says which worker each article was
    assigned to, so a test can give them an order the articles' positions do not.
    """
    file = write_selected_articles(
        root / SELECTED_MEMBER,
        article_row(1, worker=workers[0]),
        article_row(2, worker=workers[1]),
        run_id=f"{DAY}-{SOURCE_EXECUTION}",
    )
    selected = read_selected_input(file)
    (done,) = selected.shard(0)
    item = next(item for item in selected.plan.items if item.item_id == done.item_id)
    archives = {
        SELECTION_KEY: selection_archive(file),
        "items-0": zipped(
            {
                f"{item.item_id}.article.json": worker_article(item).to_json().encode(),
                f"{item.item_id}.summary.json": worker_summary(item).to_json().encode(),
            }
        ),
    }
    source_run = SourceRun(
        id=SOURCE_EXECUTION,
        run_attempt=1,
        head_sha=source,
        path=".github/workflows/digest.yml",
        status="completed",
        conclusion="failure",
        run_started_at=selected.plan.generated_at,
    )
    return selected, source_run, archives
