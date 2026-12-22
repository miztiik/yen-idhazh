"""Hold native corpus and complete saved-Article TypeScript copies to their owners."""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text

from idhazh.contracts.article import Article
from idhazh.contracts.article_corpus import (
    CORPUS_VERSION,
    ArticleCorpusRow,
    ArticleCorpusSeal,
    ArticleCorpusSnapshot,
    CorpusObservation,
)
from idhazh.contracts.base import Contract
from idhazh.contracts.item_health import FailureCode

from .test_native_typescript_bindings import normalized_shape

pytestmark = pytest.mark.contract

MODELS: dict[str, type[Contract]] = {
    "CorpusRow": ArticleCorpusRow,
    "CorpusSnapshot": ArticleCorpusSnapshot,
    "CorpusObservation": CorpusObservation,
    "CorpusSeal": ArticleCorpusSeal,
    "SavedArticle": Article,
}
JSON_OBJECT = TypeAdapter(dict[str, Any])


def snapshot_checkpoint_cases() -> list[tuple[dict[str, Any], bool]]:
    held: dict[str, Any] = {
        "version": CORPUS_VERSION, "rows": 2,
        "parts": [{"sha256": "a" * 64, "rows": 2, "bytes": 12}],
        "rotation_month": "2026-12", "month_capacity_rows": 3,
        "month_refresh_percent": 50, "opening_rows_remaining": 1,
        "evicted_keys_this_month": ["b" * 64],
    }
    return [
        (held, True),  # floor(3 * 50 / 100) = 1, not two.
        (held | {"evicted_keys_this_month": ["b" * 64, "c" * 64]}, False),
        (held | {
            "month_capacity_rows": 2, "month_refresh_percent": 100,
            "opening_rows_remaining": 2,
        }, False),
        (held | {
            "rows": 0, "parts": [], "opening_rows_remaining": 0,
            "evicted_keys_this_month": [],
        }, False),
        (held | {"month_capacity_rows": 2, "month_refresh_percent": 100}, True),
        (held | {
            "month_capacity_rows": 1, "month_refresh_percent": 0,
            "evicted_keys_this_month": [],
        }, True),  # Growth may exceed the frozen opening capacity.
    ]


def contract_cases() -> dict[str, list[dict[str, Any]]]:
    row: dict[str, Any] = {
        "version": CORPUS_VERSION, "url_key": "a" * 64,
        "captured_at": "2026-12-06T12:00:00Z", "text": "  Saved தமிழ் body.\n", "truncated": False,
    }
    empty: dict[str, Any] = {
        "version": CORPUS_VERSION, "rows": 0, "parts": [], "rotation_month": None,
        "month_capacity_rows": None, "month_refresh_percent": None,
        "opening_rows_remaining": 0, "evicted_keys_this_month": [],
    }
    held: dict[str, Any] = empty | {
        "rows": 2, "parts": [{"sha256": "a" * 64, "rows": 2, "bytes": 12}],
        "rotation_month": "2026-12", "month_capacity_rows": 5000,
        "month_refresh_percent": 10, "opening_rows_remaining": 2,
    }
    observation: dict[str, Any] = {
        "version": CORPUS_VERSION, "run_id": "2026-12-06-1", "attempt": 1,
        "git_sha": "b" * 40, "digest_date": "2026-12-06", "trigger": "manual",
        "observed_at_utc": "2026-12-06T12:00:00.123Z", "status": "unchanged",
        "input_coverage": "read",
    }
    prepared: dict[str, Any] = observation | {
        "status": "prepared", "rows_before": 2, "rows_after": 3, "new_rows": 2, "evicted_rows": 1,
    }
    seal: dict[str, Any] = {
        "version": CORPUS_VERSION, "observation": observation,
        "baseline_manifest_sha256": "a" * 64, "update": None,
    }
    update: dict[str, Any] = {
        "prepared_month": "2026-12", "manifest_sha256": "b" * 64,
        "write_part_sha256s": ["c" * 64], "delete_part_sha256s": ["a" * 64],
    }
    cases: dict[str, list[dict[str, Any]]] = {
        "CorpusRow": [
            row, row | {"text": " \t\n"}, row | {"url_key": "A" * 64},
            row | {"url_key": "a" * 64 + "\n"},
            row | {"captured_at": "2026-02-30T00:00:00Z"}, row | {"truncated": 1},
            row | {"source_url": "https://example.org/"},
        ],
        "CorpusSnapshot": [
            empty, held, held | {"rows": 3}, empty | {"month_capacity_rows": 5000},
            held | {"opening_rows_remaining": 3}, held | {"rotation_month": "2026-13"},
            held | {"evicted_keys_this_month": ["a" * 64, "a" * 64]},
            held | {"parts": [{"sha256": "a" * 64, "rows": 2, "bytes": 0}]},
            *[payload for payload, _ in snapshot_checkpoint_cases()],
        ],
        "CorpusObservation": [
            observation, prepared, observation | {"git_sha": "b" * 64},
            observation | {"digest_date": "2026-02-29"},
            observation | {"observed_at_utc": "2026-12-06T12:00:00+01:00"},
            observation | {"rows_before": True}, observation | {"rows_after": 1 << 53},
            prepared | {"rows_after": 4},
            observation | {"month_target_rows": 2, "month_replaced_after": 3},
            observation | {"eligible_articles": 1, "truncated_candidates": 2},
            observation | {"fault_reason": "exception text"},
            observation | {"status": "applied"}, observation | {"date": "2026-12-06"},
        ],
        "CorpusSeal": [
            seal, seal | {"observation": prepared, "update": update},
            seal | {"baseline_manifest_sha256": None},
            seal | {"observation": prepared},
            seal | {"update": update},
            seal | {"observation": prepared, "update": update, "baseline_manifest_sha256": None},
            seal | {"observation": prepared, "update": update | {"delete_part_sha256s": ["c" * 64]}},
            seal | {"path": "private/path"},
        ],
    }
    for rows in cases.values():
        rows.extend([{key: value for key, value in rows[0].items() if key != "version"},
                     rows[0] | {"version": "2026-12-05"}])
    return cases


def article_cases() -> list[dict[str, Any]]:
    fixtures = [
        JSON_OBJECT.validate_json(read_text(CONTRACT_FIXTURES_DIR / "article" / name))
        for name in ("ok.json", "brief.json", "truncated.json", "fetch-failed.json")
    ]
    ok, _, truncated, failed = fixtures
    current = {
        key: value for key, value in ok.items()
        if key not in {"vertical", "desk", "secondary_desk", "lenses", "source_url", "carried_by"}
    } | {"section_id": None, "tags": ["chips"]}
    cropped = current | {
        "version": Article.schema_version(), "context_cropped": True, "truncated": True,
        "text": "Saved excerpt.", "word_count": 2, "source_word_count": 4, "truncated_at_tokens": None,
    }
    cases = [
        *fixtures,
        current, current | {"section_id": "ai", "tags": []},
        cropped, cropped | {"truncated_at_tokens": 3}, current | {"context_cropped": False},
        cropped | {"version": current["version"]},
        {key: value for key, value in cropped.items() if key != "version"},
        cropped | {"truncated": False}, cropped | {"word_count": 0}, cropped | {"word_count": 4},
        cropped | {"source_word_count": None},
        cropped | {"context_cropped": "true"}, cropped | {"context_cropped": 1},
        cropped | {"context_cropped": None},
        cropped | {"status": "extract_failed", "title_source": None, "failure_detail": "Recorded"},
        current | {"vertical": None}, current | {"tags": ["chips", "chips"]},
        {key: value for key, value in current.items() if key != "section_id"},
        {key: value for key, value in current.items() if key != "tags"},
        ok | {"source_url": None}, ok | {"carried_by": None},
        ok | {"title": None, "title_source": None},
        ok | {"title": None, "title_source": "page"},
        ok | {"title": "😀" * 500}, ok | {"title": "😀" * 501},
        ok | {"text": None}, ok | {"text": "   "},
        ok | {"failure_detail": "recorded"},
        ok | {"url_key": "0" * 64}, ok | {"vertical": "other"},
        ok | {"lenses": ["ai", "ai"]}, ok | {"events": ["event", "event"]},
        ok | {"entities": ["entity", "entity"]},  # Article permits repeated entities.
        ok | {"carried_by": "2", "word_count": "0.0", "rank_score": "1.25"},
        ok | {"carried_by": "1_000", "rank_score": "1_000.25"},
        ok | {"rank_score": "0x10"}, ok | {"rank_score": "1__0"},
        ok | {"brief": "yes", "truncated": "off"},
        ok | {"carried_by": True, "brief": 1, "rank_score": True},
        ok | {"brief": " yes "}, ok | {"word_count": "1e2"},
        ok | {"source_word_count": ok.get("word_count", 0) - 1},
        truncated | {"truncated_at_tokens": None}, failed | {"failure_detail": None},
        failed | {"title_source": "feed"}, ok | {"tier": True},
        ok | {"unexpected": "untrusted"},
        {key: value for key, value in ok.items() if key not in {
            "version", "source_form", "desk", "secondary_desk", "lenses", "events", "entities",
            "carried_by", "title", "title_source", "source_word_count", "corroborated_word_count",
            "brief", "published_at", "failure_code", "failure_detail",
        }},
    ]
    # Every saved field is held: removal, wrong types and structural bounds are exercised.
    for field in Article.model_fields:
        cases.append(ok | {field: {}})
        if Article.model_fields[field].is_required() and field != "version":
            cases.append({key: value for key, value in ok.items() if key != field})
    for field in ("carried_by", "word_count", "source_word_count", "corroborated_word_count",
                  "token_count", "truncated_at_tokens", "rank_score"):
        cases.append(ok | {field: -1})
    for field in ("item_id", "source_id", "vertical", "desk", "secondary_desk",
                  "source_url", "canonical_url", "fetched_at", "published_at",
                  "extractor_version", "sanitizer_version"):
        cases.append(ok | {field: ""})
    for field in ("version", "item_id", "url_key", "source_id", "vertical",
                  "fetched_at", "source_url", "canonical_url"):
        cases.append(ok | {field: f"{ok[field]}\n"})
    cases.append(ok | {"source_url": "https://example.org/next\u0085line"})
    for code in FailureCode:
        cases.extend([ok | {"failure_code": code.value}, failed | {"failure_code": code.value}])
    return cases


@pytest.fixture(scope="module")
def bindings() -> dict[str, Any]:
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the corpus native binding gate"
    script = """
import { z } from 'zod';
import { CorpusFaultReasonSchema } from '@idhazh/common-contracts';
import * as corpus from './src/declare-corpus-contracts.ts';
import { SavedArticleSchema, SavedArticleFieldsSchema } from './src/read-saved-articles.ts';
import { CorpusSettingsSchema, loadCorpusSettings } from './src/load-corpus-settings.ts';
const schemas = {
  CorpusRow: corpus.CorpusRowSchema, CorpusSnapshot: corpus.CorpusSnapshotSchema,
  CorpusObservation: corpus.CorpusObservationSchema, CorpusSeal: corpus.CorpusSealSchema,
  SavedArticle: SavedArticleSchema,
};
const cases = await Bun.stdin.json();
const output = Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, {
  schema: z.toJSONSchema(name === 'SavedArticle' ? SavedArticleFieldsSchema : schema, {io:'input'}),
  results: cases[name].map(value => {
    const parsed = schema.safeParse(value);
    return parsed.success ? {accepted:true, value:parsed.data} : {accepted:false};
  }),
}]));
output.settings = await loadCorpusSettings();
output.dataset_roots = cases.dataset_roots.map(dataset_root =>
  CorpusSettingsSchema.safeParse({ ...output.settings, dataset_root }).success
);
output.request = [{}, {max_items:1}, {max_items:0}, {path:'private'}, {max_items:1.5}]
  .map(value => corpus.HarvestCorpusRequestSchema.safeParse(value).success);
output.faults = CorpusFaultReasonSchema.options.map(code => {
  const fault = new corpus.CorpusFault(code);
  return {code:fault.code, message:fault.message, isError:fault instanceof Error};
});
process.stdout.write(JSON.stringify(output));
"""
    cases = contract_cases() | {"SavedArticle": article_cases(), "dataset_roots": DATASET_ROOTS}
    completed = subprocess.run(
        [bun, "-e", script], cwd=REPO_ROOT / "services" / "harvest-corpus",
        input=json.dumps(cases), text=True, encoding="utf-8", capture_output=True, check=True,
        timeout=60,
    )
    return JSON_OBJECT.validate_json(completed.stdout)


def test_corpus_persisted_shapes_and_metadata_match(bindings: dict[str, Any]) -> None:
    for name, model in MODELS.items():
        native = model.json_schema()
        typescript = bindings[name]["schema"]
        if name == "SavedArticle":
            assert typescript["version"] == native["version"]
            assert native["properties"]["version"]["default"] == "2026-12-08"
            # Pydantic default_factory omits a schema default; Zod emits its concrete value.
            for field in ("events", "entities"):
                native["properties"][field]["default"] = []
            # Variant presence is checked before these in-memory defaults.
            for field in ("vertical", "desk", "secondary_desk", "section_id"):
                native["properties"][field].pop("default")
            # The shared normalizer follows $ref but drops its default sibling.
            source_form = native["properties"]["source_form"]
            source_form_definition = native["$defs"][source_form["$ref"].split("/")[-1]]
            native["properties"]["source_form"] = {
                **source_form_definition, **{key: value for key, value in source_form.items() if key != "$ref"},
            }
        assert normalized_shape(typescript, typescript) == normalized_shape(native, native), name
        if name != "SavedArticle":
            assert typescript["version"] == native["version"] == CORPUS_VERSION
            assert typescript["changelog"] == native["changelog"]
            assert typescript["readCompatibility"] == native["readCompatibility"]
        assert list(typescript["properties"]) == list(model.model_fields), name


def test_corpus_and_saved_article_validation_and_defaults_match(bindings: dict[str, Any]) -> None:
    cases = contract_cases() | {"SavedArticle": article_cases()}
    for name, rows in cases.items():
        for index, (payload, result) in enumerate(zip(rows, bindings[name]["results"], strict=True)):
            try:
                native = MODELS[name].model_validate(payload)
            except ValidationError:
                assert not result["accepted"], (name, index, payload)
            else:
                assert result["accepted"], (name, index, payload)
                assert result["value"] == native.model_dump(mode="json"), (name, index)


def test_snapshot_frozen_allowance_opening_capacity_and_empty_policy(
    bindings: dict[str, Any],
) -> None:
    rows = contract_cases()["CorpusSnapshot"]
    for payload, accepted in snapshot_checkpoint_cases():
        result = bindings["CorpusSnapshot"]["results"][rows.index(payload)]
        assert result["accepted"] is accepted, payload
        if accepted:
            ArticleCorpusSnapshot.model_validate(payload)
        else:
            with pytest.raises(ValidationError):
                ArticleCorpusSnapshot.model_validate(payload)


def test_operator_settings_requests_and_safe_faults(bindings: dict[str, Any]) -> None:
    expected = json.loads(read_text(REPO_ROOT / "config/corpus-harvester/harvest-corpus.json"))
    assert bindings["settings"] == expected
    assert bindings["request"] == [True, True, False, False, False]
    faults = bindings["faults"]
    assert len({fault["code"] for fault in faults}) == 9
    assert all(fault["isError"] and fault["message"] == "Corpus operation refused" for fault in faults)


DATASET_ROOTS = [
    "corpus/other-articles", "corpus", "corpus/../elsewhere", "corpus/nested/parts",
    "corpus\\windows", "/corpus/absolute", "corpus/trailing\n", None,
]


def test_native_and_python_agree_on_the_configured_dataset_root(bindings: dict[str, Any]) -> None:
    from idhazh.corpus_location import require_corpus_root

    assert bindings["dataset_roots"] == [True, False, False, False, False, False, False, False]
    for candidate, accepted in zip(DATASET_ROOTS, bindings["dataset_roots"], strict=True):
        settings = {"dataset_root": candidate}
        if accepted:
            assert require_corpus_root(settings) == candidate
        else:
            with pytest.raises(ValueError, match="dataset_root"):
                require_corpus_root(settings)
