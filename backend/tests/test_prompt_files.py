"""Do real task renderers use only the named files in their selected configuration?"""

from __future__ import annotations

import json
import re
from pathlib import Path
from string import Template
from typing import TypedDict

import pytest
from pydantic import ValidationError
from support.models import a_markers
from support.paths import CONFIG_DIR
from support.prompts import WIND_TEXT, chart_data_over, summary_payload

from idhazh import config, summarize
from idhazh.classify import calls
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.base import derive_text_digest, derive_url_key
from idhazh.contracts.knobs.prompts import PromptFilesConfig
from idhazh.contracts.knobs.visuals import VisualsConfig
from idhazh.contracts.visual import VisualType
from idhazh.load_prompt_text import load_prompt_text
from utilities import model_runtime


class PromptLocation(TypedDict):
    prompt_files: PromptFilesConfig
    config_dir: Path


def configured_root(root: Path) -> config.Settings:
    """Copy the loader's named configuration inputs, with no prompt directory inventory."""
    current = config.load(CONFIG_DIR)
    cluster_pointer = json.loads((CONFIG_DIR / "cluster-stories" / "settings.json").read_text(encoding="utf-8"))
    cluster_recipe = str(cluster_pointer["recipe_file"]).removeprefix("config/")
    named_files = (
        *(digest.path.removeprefix("config/") for digest in current.digests),
        "appearance.json",
        "cluster-stories/settings.json",
        cluster_recipe,
    )
    for named in named_files:
        target = root / named
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((CONFIG_DIR / named).read_bytes())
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
    (tmp_path / files.request_summary_length).write_text("Be brief.\n", encoding="utf-8")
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
            Template(load_prompt_text(tmp_path, getattr(files, task))).substitute({})
        elif task == "classify_digest_editorial":
            calls.summary_system_prompt(
                taxonomy=config.load(CONFIG_DIR).taxonomy, prompt_files=files, config_dir=tmp_path,
            )
        elif task == "plan_visual":
            calls.visual_user_turn(
                (VisualType.BAR,), (), prompt_files=files, config_dir=tmp_path,
            )
        elif task == "request_summary_length":
            calls.summary_length_line(100, prompt_files=files, config_dir=tmp_path)
        else:
            calls.summary_system_prompt(
                prompt_files=files, config_dir=tmp_path
            )


def test_model_description_needs_no_unrelated_prompt_text(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    settings = configured_root(tmp_path)
    model_runtime.describe_request(tmp_path)
    described = json.loads(capsys.readouterr().out)
    assert described["request"]["model"] == settings.models.summarizer.id


def test_pre_2026_12_15_app_config_discards_retired_verify_story_event_and_current_refuses() -> None:
    raw = json.loads((CONFIG_DIR / "idhazh.json").read_bytes())
    raw["prompt_files"]["verify_story_event"] = "prompts/verify-story-event.txt"
    raw["version"] = "2026-12-13"
    loaded = AppConfig.model_validate(raw)
    assert loaded.prompt_files == PromptFilesConfig()

    raw["version"] = "2026-12-15"
    with pytest.raises(
        ValidationError,
        match=re.escape("prompt_files.verify_story_event is gone and nothing replaces it"),
    ):
        AppConfig.model_validate(raw)


def test_real_consumers_and_stamps_follow_two_selected_roots(tmp_path: Path) -> None:
    found = []
    for label in ("first-root", "second-root"):
        root = tmp_path / label
        settings = configured_root(root)
        texts = {
            "write_digest_summary": f"{label} quote at most $max_verbatim_words words.\n",
            "classify_digest_editorial": f"{label} classification.\n",
            "plan_visual": f"{label} visual.\n",
            "summarize_article": f"{label} standalone.\n",
            "compare_articles": f"{label} comparison.\n",
            "request_summary_length": f"{label} ask for $summary_words words.\n",
        }
        for task, text in texts.items():
            target = root / getattr(settings.app.prompt_files, task)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8", newline="\n")
        options: PromptLocation = {"prompt_files": settings.app.prompt_files, "config_dir": root}
        source = Article.model_validate(article().model_dump() | {"text": WIND_TEXT})
        _, data = chart_data_over(source, WIND_TEXT, config_dir=root)
        for shown in (data, ()):
            request = summary_payload(source, data=shown, config_dir=root)
            rendered = "\n".join(message["content"] for message in request["messages"])
            assert label in rendered
            assert (f"{label} visual." in rendered) is bool(shown)
            assert rendered.count(WIND_TEXT) == 1
        assert label in summarize.system_prompt(settings.app.summarize, **options)
        compare_digest = derive_text_digest(
            load_prompt_text(root, settings.app.prompt_files.compare_articles)
        )
        found.append(
            (
                summarize.prompt_inputs(settings.app.summarize, **options),
                calls.prompt_inputs(markers=a_markers(), **options),
                compare_digest,
            )
        )
    assert all(left != right for left, right in zip(*found, strict=True))
