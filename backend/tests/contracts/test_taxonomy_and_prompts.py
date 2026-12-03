"""Is a definition config, and does editing one move the prompt and nothing else?"""

from __future__ import annotations

import json
import re

import pytest
from pydantic import ValidationError
from support.paths import CONFIG_DIR, CONTRACT_FIXTURES_DIR, read_text

from idhazh.classify.calls import summary_system_prompt, summary_turn_schema
from idhazh.contracts.item_health import (
    FAILURE_CODE_STAGES,
    SOURCE_NEUTRAL_FAILURE_CODES,
    TERMINAL_STAGES,
    FailureCode,
    ItemHealthRow,
    ItemOutcome,
    ItemStage,
)
from idhazh.contracts.taxonomy import LifecycleStatus, Taxonomy

from ._fixtures import (
    DOC_ITEM_HEALTH,
    DOC_ONE_URL,
    backticked,
    paragraph_after,
    taxonomy_fixture,
)

pytestmark = pytest.mark.contract


def json_leaves(payload: object, path: str = "") -> dict[str, object]:
    """Every scalar in a payload, addressed, so two payloads can be diffed leaf by leaf."""
    if isinstance(payload, dict):
        return {
            address: leaf
            for key, value in payload.items()
            for address, leaf in json_leaves(value, f"{path}/{key}").items()
        }
    if isinstance(payload, list):
        return {
            address: leaf
            for index, value in enumerate(payload)
            for address, leaf in json_leaves(value, f"{path}[{index}]").items()
        }
    return {path: payload}


def test_editing_one_definition_moves_the_prompt_and_nothing_else() -> None:
    """Change a sentence in the vocabulary file and the model is asked a different question.

    `definitions-a.json` and `definitions-b.json` are the same vocabulary with
    one lens's definition rewritten - proved here rather than promised, by
    walking both payloads and requiring exactly one leaf to differ. Both are
    written through the contract the committed schema is generated from, so
    parsing them is validating against it.

    A vocabulary that needs a code change to move its own definition is not
    config, whatever file it lives in. This test is what says so out loud: no
    Python is edited between the two cases and no schema is regenerated, and the
    block the labelling prompt is built from still moves.
    """
    a = taxonomy_fixture("definitions-a")
    b = taxonomy_fixture("definitions-b")

    left = json_leaves(json.loads(a.to_json()))
    right = json_leaves(json.loads(b.to_json()))
    assert set(left) == set(right), "the two fixtures are not the same vocabulary"
    differing = sorted(address for address in left if left[address] != right[address])
    assert differing == ["/lenses[0]/definition"], "the two fixtures differ somewhere else too"

    assert a.definition_block() != b.definition_block()
    assert a.definition_block().count("\n") == b.definition_block().count("\n")


def test_a_draft_or_retired_entry_reaches_no_prompt() -> None:
    """`status` is a control, not a convention, and the block's bytes are the proof.

    `definitions-a.json` carries a draft vertical a model proposed and a retired
    lens kept as a tombstone. Neither may contribute a byte: a draft is a word
    nobody has approved, and a tombstone is there so a day already carrying it
    still renders. So writing a sentence onto both and re-reading the block has
    to produce the same string, which is the assertion a filter that forgets one
    call site fails and prose cannot catch.
    """
    offered = taxonomy_fixture("definitions-a")
    definition_block = offered.definition_block()
    for entries in (offered.verticals, offered.lenses, offered.events):
        for entry in entries:
            if entry.status is LifecycleStatus.ACTIVE:
                assert (
                    f"- {entry.id} ({entry.display_name}): {entry.definition}" in definition_block
                )

    payload = json.loads(offered.to_json())
    for entry in [*payload["verticals"], *payload["lenses"]]:
        if entry["status"] != LifecycleStatus.ACTIVE.value:
            entry["definition"] = "a sentence no prompt may carry"

    assert Taxonomy.model_validate(payload).definition_block() == definition_block
    assert "proposed-desk" not in definition_block
    assert "ai-roi" not in definition_block


@pytest.mark.parametrize("collection", ["verticals", "lenses", "events"])
def test_an_offered_entry_without_a_definition_is_refused(collection: str) -> None:
    """Each vocabulary rejects an active entry the prompt cannot explain."""
    payload = taxonomy_fixture("definitions-a").model_dump(mode="json")
    entry = next(
        item for item in payload[collection] if item["status"] == LifecycleStatus.ACTIVE.value
    )
    entry["definition"] = ""

    with pytest.raises(ValueError, match="offered with no definition"):
        Taxonomy.model_validate(payload)


def test_classification_uses_compact_stance_questions_and_configured_choices() -> None:
    """Keep authored label definitions out of the default prompt, not out of the taxonomy."""
    committed = Taxonomy.from_json(read_text(CONFIG_DIR / "taxonomy.json"))
    block = summary_system_prompt(taxonomy=committed, config_dir=CONFIG_DIR)
    for entry in (*committed.active_article_kinds(), *committed.active_sentiments()):
        assert entry.definition not in block
    for axis in committed.active_stance_axes():
        assert f"{axis.id}: {axis.question} (else {axis.decline_id})" in block
        assert all(pole.definition not in block for pole in axis.poles)
    schema = summary_turn_schema(taxonomy=committed)
    choices, no_classification = schema["properties"]["classification"]["anyOf"]
    labels = choices["properties"]
    assert "classification" not in schema["required"]
    assert no_classification == {"type": "null"}
    assert "article_kind" not in choices["required"]
    assert labels["article_kind"]["enum"] == [
        *(entry.id for entry in committed.active_article_kinds()), None
    ]
    assert labels["sentiment"]["enum"] == ["positive", "negative", "neutral"]

    # Config-driven stance gate rules: all committed active article kinds open the gate.
    assert all(committed.stance_gate_opens(entry.id) for entry in committed.active_article_kinds())
    assert not committed.stance_gate_opens(None)

    # Closing opens_stance_gate in config closes the gate without code changes
    closed = json.loads(committed.to_json())
    closed["article_kinds"][0]["opens_stance_gate"] = False
    closed_taxonomy = Taxonomy.model_validate(closed)
    assert not closed_taxonomy.stance_gate_opens("report")

    # Substitution: the configured question moves the prompt, not the decoder's choices.
    edited = json.loads(committed.to_json())
    edited["stance_axes"][0]["question"] = "Keep the current rules or change them?"
    edited_taxonomy = Taxonomy.model_validate(edited)
    edited_block = summary_system_prompt(
        taxonomy=edited_taxonomy, config_dir=CONFIG_DIR,
    )
    assert "Keep the current rules or change them?" in edited_block
    assert summary_turn_schema(taxonomy=edited_taxonomy) == summary_turn_schema(taxonomy=committed)

    edited_status = json.loads(committed.to_json())
    edited_status["sentiments"][1]["status"] = LifecycleStatus.DRAFT.value
    edited_status["stance_axes"][0]["status"] = LifecycleStatus.DRAFT.value
    draft_taxonomy = Taxonomy.model_validate(edited_status)
    draft_block = summary_system_prompt(
        taxonomy=draft_taxonomy, config_dir=CONFIG_DIR,
    )
    draft_classification = summary_turn_schema(taxonomy=draft_taxonomy)["properties"]["classification"]
    draft_labels = draft_classification["anyOf"][0]["properties"]
    assert "negative" not in draft_labels["sentiment"]["enum"]
    assert committed.stance_axes[0].id not in draft_block

    # Active classification entries with empty definitions or questions fail validation
    missing_def = json.loads(committed.to_json())
    missing_def["article_kinds"][0]["definition"] = ""
    with pytest.raises(ValueError, match="offered with no definition"):
        Taxonomy.model_validate(missing_def)

    missing_question = json.loads(committed.to_json())
    missing_question["stance_axes"][0]["question"] = ""
    with pytest.raises(ValueError, match="offered with no definition"):
        Taxonomy.model_validate(missing_question)


def test_recorded_item_health_codes_never_count_against_a_source() -> None:
    assert len(SOURCE_NEUTRAL_FAILURE_CODES) == 19
    assert FailureCode.NOT_ATTEMPTED in SOURCE_NEUTRAL_FAILURE_CODES
    assert FailureCode.MODEL_UNREACHABLE in SOURCE_NEUTRAL_FAILURE_CODES
    assert FailureCode.MODEL_REFUSED in SOURCE_NEUTRAL_FAILURE_CODES
    assert FailureCode.NOT_PROSE in SOURCE_NEUTRAL_FAILURE_CODES
    assert FailureCode.TOO_SHORT not in SOURCE_NEUTRAL_FAILURE_CODES
    assert FailureCode.HTTP_CLIENT_ERROR not in SOURCE_NEUTRAL_FAILURE_CODES


def test_a_signal_that_publishes_is_never_charged_to_a_source() -> None:
    """`counts_against_source` reads the outcome before it reads the code.

    A signal that records and still publishes would otherwise charge its feed for
    every story the feed published. The three shape signals whose switch is off
    ride on an `ok` row and are neutral twice over - by outcome and by the set.
    `too_short` is the one whose switch the committed config turns on, so it is
    free where the item published and charged where the item was rejected, which
    is what spares a feed registered as publishing abstracts.
    """
    for code in (
        FailureCode.NOT_PROSE,
        FailureCode.BOILERPLATE,
        FailureCode.CONTAMINATED,
    ):
        assert code in SOURCE_NEUTRAL_FAILURE_CODES, f"{code.value} rides on an ok row"

    published = ItemHealthRow.from_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json")
    )
    short_and_published = published.model_copy(
        update={"outcome": ItemOutcome.OK, "code": FailureCode.TOO_SHORT}
    )
    short_and_rejected = published.model_copy(
        update={"outcome": ItemOutcome.FAILED, "code": FailureCode.TOO_SHORT}
    )
    assert not short_and_published.counts_against_source
    assert short_and_rejected.counts_against_source


@pytest.mark.parametrize(
    "code", [FailureCode.COPIED_SOURCE, FailureCode.LEAKED_ADDRESS], ids=lambda c: c.value
)
def test_a_refused_reply_is_the_models_fault_and_never_the_feeds(code: FailureCode) -> None:
    """A wire service publishing short briefs must not be quarantined for our model.

    `collect.availability_strikes_before_rest` is 5, so leaving either code out
    of the source-neutral set would take a working feed off the list on the fifth
    copy.
    """
    assert FAILURE_CODE_STAGES[code] == frozenset({ItemStage.SUMMARIZE})
    assert code in SOURCE_NEUTRAL_FAILURE_CODES


@pytest.mark.parametrize(
    "code", [FailureCode.COPIED_SOURCE, FailureCode.LEAKED_ADDRESS], ids=lambda c: c.value
)
def test_a_refused_reply_survives_the_ledger_round_trip(code: FailureCode) -> None:
    """The census row is the only durable record of a dropped item, so it must read back."""
    published = ItemHealthRow.from_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json")
    )
    row = published.model_copy(
        update={
            "stage": ItemStage.SUMMARIZE,
            "outcome": ItemOutcome.FAILED,
            "code": code,
            "summary_words": 44,
        }
    )

    restored = ItemHealthRow.from_csv_row(row.csv_row())
    assert restored.code is code
    assert restored.summary_words == 44
    assert restored.counts_against_source is False
    assert restored == row


def test_a_prompt_that_did_not_fit_is_our_budget_and_not_the_sources_fault() -> None:
    """The article was long. The context window and the truncation cap are ours."""
    assert FailureCode.CONTEXT_EXCEEDED in SOURCE_NEUTRAL_FAILURE_CODES
    assert FAILURE_CODE_STAGES[FailureCode.CONTEXT_EXCEEDED] == frozenset({ItemStage.SUMMARIZE})


def test_an_item_health_row_written_before_the_context_code_still_reads() -> None:
    """Section 11's release blocker for an additive enum member.

    A row this month's ledger already holds carries the previous schema stamp
    and a code minted before today. It must still load, and it must still read
    as source-neutral, or a committed ledger stops parsing on the day the
    vocabulary grows.
    """
    row = ItemHealthRow.from_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "summarize-model-unreachable.json")
    )

    assert row.version == "2026-08-24T18:30"
    assert row.version != ItemHealthRow.schema_version()
    assert row.code is FailureCode.MODEL_UNREACHABLE
    assert row.counts_against_source is False
    assert ItemHealthRow.from_csv_row(row.csv_row()) == row


def test_item_health_csv_round_trip_uses_empty_cells_for_absent_values() -> None:
    row = ItemHealthRow.from_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json")
    )
    cells = row.csv_row()
    assert cells["code"] == ""
    assert cells["http_status"] == ""
    assert ItemHealthRow.from_csv_row(cells) == row


def test_no_failure_code_admits_a_stage_an_item_cannot_stop_at() -> None:
    """A code's stage set is the gate a new stage name has to get past.

    `unknown` mapped to `frozenset(ItemStage)`, so any name added to the enum for
    any reason became a legal census row the day it was declared - one line, and
    the only one, between a stage vocabulary and a ledger that accepts it.
    `ItemStage` is also the type of `telemetry.event(src=...)` and of
    `DayStageTiming.stage`, and neither of those means an ending, so names that
    no row may carry now exist and this is what keeps them out.
    """
    for code, stages in FAILURE_CODE_STAGES.items():
        assert stages <= TERMINAL_STAGES, f"{code.value} admits a stage no item stops at"


@pytest.mark.parametrize("stage", sorted(set(ItemStage) - TERMINAL_STAGES))
def test_the_census_refuses_a_stage_an_item_cannot_stop_at(stage: ItemStage) -> None:
    """`stage` answers where the item STOPPED, so a step it passed through is a lie.

    An item whose picture failed still reaches the digest. A `visual` row here
    would say it did not, and would take one off the `publish` count that
    `day_metrics` and the console read off this same file.

    Parametrized over whatever is not terminal rather than over `visual`, so the
    next stage name added for a log line or a clock arrives here already asked
    the question instead of arriving unnoticed.
    """
    payload = ItemHealthRow.from_json(
        read_text(CONTRACT_FIXTURES_DIR / "item-health-row" / "published.json")
    ).model_dump(mode="json")
    payload["stage"] = stage.value

    with pytest.raises(ValidationError, match="where an item stopped"):
        ItemHealthRow.model_validate(payload)


def test_the_pages_that_name_the_summarize_codes_still_agree_with_the_enum() -> None:
    """Two pages enumerate the summarize codes by hand, and neither is generated.

    `copied_source` and `leaked_address` were minted on 2026-08-27 and both pages
    kept the old list for a day, so each one asserted a vocabulary the code had
    already outgrown. `unknown` is excluded because it belongs to every stage and
    `to_summary` never returns it.
    """
    summarize_only = {
        code.value
        for code, stages in FAILURE_CODE_STAGES.items()
        if stages == frozenset({ItemStage.SUMMARIZE})
    }

    tabled = re.findall(r"^\| `summarize` \|(.+)\|$", read_text(DOC_ITEM_HEALTH), re.MULTILINE)
    assert len(tabled) == 1, "the item-health stage table no longer has one summarize row"
    assert backticked(tabled[0]) == summarize_only

    listed = re.findall(r"^\| Summary `([a-z_]+)`", read_text(DOC_ONE_URL), re.MULTILINE)
    assert set(listed) == summarize_only
    assert len(listed) == len(summarize_only), "the one-URL page lists a code twice"


def test_the_item_health_page_splits_the_codes_the_way_the_contract_does() -> None:
    """The source-neutral split is a promise about which feed gets quarantined."""
    text = read_text(DOC_ITEM_HEALTH)
    neutral = {code.value for code in SOURCE_NEUTRAL_FAILURE_CODES}

    assert backticked(paragraph_after(text, "never count against a source:")) == neutral
    assert (
        backticked(paragraph_after(text, "can count against the source:"))
        == {code.value for code in FailureCode} - neutral
    )
