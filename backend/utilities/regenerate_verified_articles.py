"""Regenerate the named archived placeholder summaries using their exact saved articles."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import PositiveInt, TypeAdapter

from idhazh import atomic_write, config
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import CommitSha, DateStamp, ItemId, Model, RunId, Sha256
from idhazh.contracts.digest_day import DigestDay, DigestItem
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.stages.summarize_one_item import summarize_one_item
from utilities.digest_recovery_download import Artifact, SourceRun, api
from utilities.digest_recovery_inputs import unpack

WORK = Path("backend", "var", "archive-summary-repair")
CASES = Path("config", "archive-summary-repair-cases.json")


class VerifiedArticle(Model):
    date: DateStamp
    item_id: ItemId
    run_id: RunId
    attempt: PositiveInt
    source_commit: CommitSha
    artifact: str
    artifact_id: PositiveInt
    article_sha256: Sha256
    source_words: PositiveInt

    def execution(self) -> str:
        match = re.fullmatch(re.escape(self.date) + r"-([1-9][0-9]*)", self.run_id)
        if not match:
            raise ValueError(f"{self.item_id}: the source run does not belong to the edition")
        return match[1]


def selected(edition: str) -> list[tuple[VerifiedArticle, DigestItem]]:
    day = date.fromisoformat(edition)
    if day.isoformat() != edition:
        raise ValueError("edition must be a canonical UTC date")
    refs = TypeAdapter(list[VerifiedArticle]).validate_json(CASES.read_bytes())
    path = (
        Path("frontend", "public", "digest")
        / day.strftime("%Y/%m/%d")
        / "digest.json"
    )
    payload = DigestDay.read(path)
    if payload.date != edition:
        raise ValueError("edition payload date does not match the requested edition")
    items = {item.item_id: item for item in payload.items}
    runs = {run.n: run.run_id for run in payload.runs}
    out: list[tuple[VerifiedArticle, DigestItem]] = []
    for ref in (row for row in refs if row.date == edition):
        item = items[ref.item_id]
        if (
            item.title != "..."
            or item.summary != "..."
            or runs[item.introduced_by_run] != ref.run_id
        ):
            raise ValueError(f"{ref.item_id}: archive no longer matches the approved repair")
        out.append((ref, item))
    if not out or len({ref.item_id for ref, _ in out}) != len(out):
        raise ValueError("edition requires a nonempty, unique list of targets")
    return out


def checked_article(ref: VerifiedArticle, item: DigestItem, data: bytes) -> Article:
    if hashlib.sha256(data).hexdigest() != ref.article_sha256:
        raise ValueError(f"{ref.item_id}: retained article bytes do not match the receipt")
    article = Article.model_validate_json(data)
    if (
        article.status is not ArticleStatus.OK
        or article.item_id != item.item_id
        or article.canonical_url != item.source_url
        or article.source_id != item.source_id
        or article.word_count != ref.source_words
    ):
        raise ValueError(f"{ref.item_id}: retained article no longer matches the published item")
    return article


def prepare_edition(edition: str) -> None:
    repo = os.environ["GITHUB_REPOSITORY"]
    sources: dict[str, SourceRun] = {}
    archives: dict[int, tuple[Artifact, dict[str, bytes]]] = {}
    for ref, item in selected(edition):
        execution = ref.execution()
        if execution not in sources:
            sources[execution] = SourceRun.model_validate_json(
                api(repo, f"actions/runs/{execution}")
            )
        source = sources[execution]
        if str(source.id) != execution or (
            source.run_attempt, source.head_sha
        ) != (ref.attempt, ref.source_commit):
            raise ValueError(f"{ref.item_id}: the recorded source attempt has changed")
        if ref.artifact_id not in archives:
            meta = Artifact.model_validate_json(
                api(repo, f"actions/artifacts/{ref.artifact_id}")
            )
            data = api(repo, f"actions/artifacts/{ref.artifact_id}/zip")
            if "sha256:" + hashlib.sha256(data).hexdigest() != meta.digest:
                raise ValueError(f"{ref.item_id}: worker artifact checksum mismatch")
            archives[ref.artifact_id] = meta, unpack(data)
        meta, entries = archives[ref.artifact_id]
        if (
            meta.expired
            or meta.id != ref.artifact_id
            or meta.name != ref.artifact
            or meta.workflow_run.id != source.id
            or meta.workflow_run.head_sha != source.head_sha
            or meta.created_at < source.run_started_at
        ):
            raise ValueError(f"{ref.item_id}: worker artifact does not match the source attempt")
        data = entries[f"{ref.item_id}.article.json"]
        article = checked_article(ref, item, data)
        previous = Summary.model_validate_json(entries[f"{ref.item_id}.summary.json"])
        if (
            previous.status is not SummaryStatus.OK
            or previous.item_id != article.item_id
            or previous.url_key != article.url_key
            or previous.title != "..."
            or previous.summary != "..."
        ):
            raise ValueError(f"{ref.item_id}: retained reply does not match the original defect")
        atomic_write.write_atomic_bytes(WORK / "inputs" / f"{ref.item_id}.article.json", data)


def generate_edition(edition: str) -> int:
    settings = config.load()
    host = urlsplit(str(settings.app.model_server.base_url)).hostname
    if host not in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("archive regeneration requires an owned loopback model server")
    if settings.app.summarize.min_summary_chars <= 0:
        raise ValueError("archive regeneration requires a positive summary length floor")
    report = []
    for ref, item in selected(edition):
        data = (WORK / "inputs" / f"{ref.item_id}.article.json").read_bytes()
        article = checked_article(ref, item, data)
        result = summarize_one_item(article, settings, date=edition, render_root=WORK / "private")
        summary = result.summary
        title = summary.title or article.title or ""
        usable = (
            summary.status is SummaryStatus.OK
            and any(char.isalnum() for char in title)
            and len(summary.summary or "") >= settings.app.summarize.min_summary_chars
        )
        output = summary.to_json()
        atomic_write.write_atomic(WORK / "results" / f"{ref.item_id}.summary.json", output)
        entry = {
            "date": edition,
            "item_id": ref.item_id,
            "source_run": ref.run_id,
            "article_sha256": ref.article_sha256,
            "summary_sha256": hashlib.sha256(output.encode()).hexdigest(),
            "model_id": summary.model_id,
            "summary_chars": len(summary.summary or ""),
            "status": summary.status,
            "usable": usable,
            "failure_code": summary.failure_code,
        }
        report.append(entry)
        print(json.dumps(entry, ensure_ascii=True), flush=True)
    atomic_write.write_atomic(
        WORK / "results" / "report.json",
        json.dumps(report, ensure_ascii=True, indent=2) + "\n",
    )
    return 0 if all(entry["usable"] for entry in report) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "prepare", "generate"))
    parser.add_argument("edition")
    args = parser.parse_args()
    if args.command == "check":
        print(len(selected(args.edition)))
        return 0
    if args.command == "prepare":
        prepare_edition(args.edition)
        return 0
    return generate_edition(args.edition)


if __name__ == "__main__":
    raise SystemExit(main())
