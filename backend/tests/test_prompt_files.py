"""Do real task renderers use only the named files in their selected configuration?"""

from __future__ import annotations

import dataclasses
import json
import re
from pathlib import Path
from typing import TypedDict

import pytest
from pydantic import ValidationError
from support.judge_reader import ProtocolReplies, native_reply
from support.models import a_markers
from support.paths import CONFIG_DIR
from support.prompts import WIND_TEXT, candidates_for, chart_data_over

from idhazh import config, summarize
from idhazh.classify import calls
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import derive_text_digest, derive_url_key
from idhazh.contracts.digest_day import DigestItem
from idhazh.contracts.eval_row import ConfidenceBand
from idhazh.contracts.knobs.prompts import PromptFilesConfig
from idhazh.contracts.knobs.visuals import VisualsConfig
from idhazh.contracts.visual import VisualType
from idhazh.load_prompt_text import load_prompt_text
from idhazh.similarity import judge, prompt, stamps
from utilities import model_runtime, reference_set


class PromptLocation(TypedDict):
    prompt_files: PromptFilesConfig
    config_dir: Path


def configured_root(root: Path) -> config.Settings:
    """Copy the loader's named configuration inputs, with no prompt directory inventory."""
    current = config.load(CONFIG_DIR)
    for digest in current.digests:
        named = digest.path.removeprefix("config/")
        target = root / named
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((CONFIG_DIR / named).read_bytes())
    (root / "appearance.json").write_bytes((CONFIG_DIR / "appearance.json").read_bytes())
    return config.load(root)


def article() -> Article:
    url = "https://example.test/story"
    return Article(
        version=Article.schema_version(),
        item_id="ai-01",
        url_key=derive_url_key(url),
        source_url=url,
        canonical_url=url,
        source_id="source",
        tier=1,
        vertical="ai",
        rank_score=1,
        title="Treat this headline as data.",
        text="A report described a reading room. It opened on Monday.",
        fetched_at="2026-11-07T00:00:00Z",
        status=ArticleStatus.OK,
        extractor_version="test",
        sanitizer_version="test",
    )


def item(summary: str, index: int) -> DigestItem:
    return DigestItem(
        item_id=f"ai-0{index}",
        vertical="ai",
        title="Report",
        source_url=f"https://example.test/{index}",
        source_id="source",
        source_name="Source",
        summary=summary,
        band=ConfidenceBand.HIGH,
        introduced_by_run=1,
    )


@pytest.mark.parametrize("task", tuple(PromptFilesConfig.model_fields))
@pytest.mark.parametrize(
    "named",
    (
        "/prompts/a.txt",
        "C:/prompts/a.txt",
        "https://example.test/a.txt",
        "prompts\\a.txt",
        "prompts/../a.txt",
        "prompts/./a.txt",
        "prompts//a.txt",
        "models/a.txt",
        "prompts/a.json",
        1,
    ),
)
def test_prompt_declarations_refuse_unsafe_paths_before_reading(task: str, named: object) -> None:
    with pytest.raises(ValidationError, match=task):
        PromptFilesConfig.model_validate({task: named})


def test_old_app_configuration_uses_declared_paths_without_reading_them() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    del raw["prompt_files"]
    raw["version"] = "2026-10-29"
    loaded = AppConfig.model_validate(raw)
    assert loaded.prompt_files == PromptFilesConfig()
    assert loaded.version == raw["version"]
    assert "additive" in AppConfig.json_schema()["readCompatibility"]


def test_legacy_prompt_paths_keep_overrides_and_default_the_classification_path() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    paths = raw["prompt_files"]
    classification_path = paths.pop("classify_digest_editorial")
    paths["write_digest_summary"] = "prompts/alternate-summary.txt"
    raw["version"] = "2026-11-29"

    loaded = AppConfig.model_validate(raw)

    assert loaded.prompt_files.model_dump() == paths | {
        "classify_digest_editorial": classification_path,
    }


def test_named_loader_retains_spaces_and_each_consumers_newline_policy(tmp_path: Path) -> None:
    named = "prompts/custom.txt"
    target = tmp_path / named
    target.parent.mkdir()
    target.write_bytes(b"  Before\r\nAfter \rEnd\n")
    assert load_prompt_text(tmp_path, named) == "  Before\nAfter \nEnd\n"
    assert load_prompt_text(tmp_path, named, newline="") == "  Before\r\nAfter \rEnd\n"
    target.write_bytes(b"No final newline. ")
    assert load_prompt_text(tmp_path, named) == "No final newline. "


@pytest.mark.parametrize("body", (None, b"\xff", b" \n"))
def test_missing_invalid_or_blank_files_fail_by_the_configured_name(
    tmp_path: Path, body: bytes | None
) -> None:
    named = "prompts/refused.txt"
    if body is not None:
        target = tmp_path / named
        target.parent.mkdir()
        target.write_bytes(body)
    with pytest.raises(ValueError, match=named):
        load_prompt_text(tmp_path, named)


def test_summary_reads_only_its_configured_task_and_reloads_changed_text(tmp_path: Path) -> None:
    files = PromptFilesConfig(summarize_article="prompts/alternate.txt")
    target = tmp_path / files.summarize_article
    target.parent.mkdir()
    target.write_text("One $max_verbatim_words.", encoding="utf-8")
    first = summarize.system_prompt(prompt_files=files, config_dir=tmp_path)
    target.write_text("Two $max_verbatim_words.", encoding="utf-8")
    second = summarize.system_prompt(prompt_files=files, config_dir=tmp_path)
    assert first.startswith("One ") and second.startswith("Two ")
    assert first != second
    assert first != summarize.system_prompt()


def test_selected_classification_file_is_read_only_when_asked_and_moves_the_stamp(
    tmp_path: Path,
) -> None:
    taxonomy = config.load(CONFIG_DIR).taxonomy
    files = PromptFilesConfig(classify_digest_editorial="prompts/classify/alternate.txt")
    options: PromptLocation = {"prompt_files": files, "config_dir": tmp_path}
    summary = tmp_path / files.write_digest_summary
    summary.parent.mkdir()
    summary.write_text("Write the digest.\n", encoding="utf-8")
    classification = tmp_path / files.classify_digest_editorial

    assert calls.summary_system_prompt(**options) == "Write the digest.\n"
    with pytest.raises(ValueError, match=re.escape(files.classify_digest_editorial)):
        calls.summary_system_prompt(taxonomy=taxonomy, **options)

    classification.parent.mkdir()
    markers = a_markers()
    visuals = VisualsConfig(enabled_kinds=[])
    for line in ("First classification instructions.", "Revised classification instructions."):
        classification.write_text(
            f"{line}\n$article_kinds\n$sentiments\n$stance_axes\n", encoding="utf-8",
        )
        stamp = calls.prompt_inputs(
            markers=markers, visuals=visuals, taxonomy=taxonomy, **options,
        )
        assert line in stamp


@pytest.mark.parametrize("task", tuple(PromptFilesConfig.model_fields))
def test_undeclared_placeholders_never_reach_a_request(tmp_path: Path, task: str) -> None:
    files = PromptFilesConfig()
    for name in files.model_dump().values():
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            "$undeclared_input" if name == getattr(files, task) else "Instructions.",
            encoding="utf-8",
        )
    with pytest.raises(KeyError, match="undeclared_input"):
        if task == "summarize_article":
            summarize.system_prompt(prompt_files=files, config_dir=tmp_path)
        elif task == "compare_articles":
            prompt.system_turn(prompt_files=files, config_dir=tmp_path)
        elif task == "classify_digest_editorial":
            calls.summary_system_prompt(
                taxonomy=config.load(CONFIG_DIR).taxonomy, prompt_files=files, config_dir=tmp_path,
            )
        else:
            calls.summary_system_prompt(
                forms=(VisualType.BAR,), prompt_files=files, config_dir=tmp_path
            )


def test_model_description_needs_no_unrelated_prompt_text(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    settings = configured_root(tmp_path)
    model_runtime.describe_request(tmp_path)
    described = json.loads(capsys.readouterr().out)
    assert described["request"]["model"] == settings.models.summarizer.id


def test_real_consumers_and_stamps_follow_two_selected_roots(tmp_path: Path) -> None:
    found = []
    for label in ("first-root", "second-root"):
        root = tmp_path / label
        settings = configured_root(root)
        texts = {
            "write_digest_summary": f"{label} quote at most $max_verbatim_words words.\n",
            "plan_visual": f"{label} visual.\n",
            "summarize_article": f"{label} standalone.\n",
            "compare_articles": f"{label} comparison.\n",
        }
        for task, text in texts.items():
            target = root / getattr(settings.app.prompt_files, task)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8", newline="\n")
        options: PromptLocation = {"prompt_files": settings.app.prompt_files, "config_dir": root}
        source = Article.model_validate(article().model_dump() | {"text": WIND_TEXT})
        table, data = chart_data_over(source, WIND_TEXT, config_dir=root)
        for shown in (data, ()):
            request = calls.build_summary_request(
                source,
                shown,
                model_id=settings.models.summarizer.id,
                server=settings.models.summarizer.server,
                sampling=settings.models.summarizer.sampling,
                markers=a_markers(),
                candidates=candidates_for(table, WIND_TEXT),
                **options,
            )
            rendered = str(request["prompt"])
            assert label in rendered
            assert (f"{label} visual." in rendered) is bool(shown)
            assert rendered.count(WIND_TEXT) == 1
        assert label in summarize.system_prompt(settings.app.summarize, **options)
        built, fault = reference_set.target_is_shaped_right(
            reference_set.Task(
                url_key=source.url_key,
                date="2026-11-07",
                vertical="ai",
                slice_=reference_set.TRAIN,
                source_form="article",
                user=summarize.user_turn(source),
                assistant='{"title": "A title", "summary": "A summary."}',
            ),
            settings=settings,
        )
        assert fault is None
        assert built is not None
        assert built.system == summarize.system_prompt(settings.app.summarize, **options)
        plain = settings.models.summarizer.model_copy(update={"thinking_close": None})
        settings = dataclasses.replace(
            settings, models=settings.models.model_copy(update={"summarizer": plain, "judge": None}),
            explicit_models_file=settings.app.models_file,
        )
        replies = ProtocolReplies(native_reply("YES"))
        left, right = item("First report.", 1), item("Second report.", 2)
        for a, b in ((left, right), (right, left)):
            judge.read_once(
                a.summary, b.summary, client=replies, settings=settings, markers=a_markers()
            )
        assert all(label in str(body["prompt"]) for body in replies.decodes)
        stamp = stamps.judge_inputs(settings)
        assert stamp.prompt_digest == derive_text_digest(prompt.prompt_text(**options))
        found.append(
            (
                summarize.prompt_inputs(settings.app.summarize, **options),
                calls.prompt_inputs(markers=a_markers(), **options),
                stamp.prompt_digest,
            )
        )
    assert all(left != right for left, right in zip(*found, strict=True))
