"""Can every native door ledger file the rows it declares?

A ledger is on the door when its entry in `config/ledgers.json` is
`raw-and-compact`. The door table holds Python row models or native judge
declarations; planner rows stop at the Python boundary.

The native door table holds each ledger's key and row contract, so a key or
field it cannot file fails here rather than at the ledger's first write.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

import pytest

from idhazh.contracts import file_envelope
from idhazh.contracts.ledger_name import LedgerName
from idhazh.ledger import arrow_schema, keys
from idhazh.ledger.judge_contract import JudgeLedgerDeclaration

pytestmark = pytest.mark.contract

#: Each door ledger's row fields that share a name with a key of the file
#: envelope. The envelope names the file and its writer, and a field of the same
#: name may mean something else; where the door also writes that name on every
#: row, the field takes the place of the door's own cell. So each one is a line
#: written here on purpose, and a ledger with none is written with an empty set.
ENVELOPE_NAMED_FIELDS: Final[Mapping[LedgerName, frozenset[str]]] = {
    LedgerName.GARDENER: frozenset({"attempt", "job", "run_id", "shard"}),
    LedgerName.VISUAL_PRUNES: frozenset({"run_id"}),
    LedgerName.VISUAL_DESIGN_ATTEMPTS: frozenset({"run_id"}),
    LedgerName.FEED_RETIREMENTS: frozenset(),
    LedgerName.ITEM_HEALTH: frozenset({"run_id", "tier"}),
    LedgerName.ITEM_HEALTH_SUMMARY: frozenset(),
    LedgerName.SUMMARY_QUALITY_EVALS: frozenset({"compression", "run_id"}),
    LedgerName.HOST_FINGERPRINT: frozenset(
        {"job", "pipeline_name", "task_name", "run_id", "shard"}
    ),
    LedgerName.TASK_PERFORMANCE: frozenset({"pipeline_name", "task_name", "run_id", "shard"}),
    LedgerName.HARVEST_CORPUS_RUNS: frozenset({"run_id", "attempt"}),
    LedgerName.COUNTERFACTUAL_SCORES: frozenset({"run_id"}),
    LedgerName.FEED_HEALTH: frozenset({"run_id"}),
    LedgerName.SEEN: frozenset(),
    LedgerName.PUBLISHED: frozenset(),
    LedgerName.CONTENT_SIMILARITY_JUDGE_HOLDOUT_PAIRS: frozenset(),
    LedgerName.RUN_SHARDS: frozenset({"run_id"}),
    LedgerName.COUNCIL_RUN_RECORDS: frozenset({"run_id"}),
    LedgerName.CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS: frozenset({"run_id"}),
    LedgerName.CONTENT_SIMILARITY_JUDGE_THRESHOLD_HISTORY: frozenset({"run_id"}),
    LedgerName.PAGES_PUBLICATIONS: frozenset(),
    LedgerName.LIVE_TELEMETRY_RUNS: frozenset(),
    LedgerName.STORY_GROUPING: frozenset(),
    LedgerName.STORY_CLUSTERS: frozenset(),
    LedgerName.MODEL_GUARDRAILS_CANARY_RUNS: frozenset({"run_id"}),
    LedgerName.MODEL_GUARDRAILS_CANARY_VERDICTS: frozenset({"run_id"}),
    LedgerName.TOP_STORIES_SELECTED_TOP_STORIES: frozenset({"run_id"}),
    LedgerName.TOP_STORIES_SELECTION_RUNS: frozenset({"run_id"}),
}


@pytest.mark.parametrize(
    "member", sorted(keys.door_table_ledgers()), ids=lambda member: member.value
)
def test_every_door_key_names_fields_its_contract_declares(member: LedgerName) -> None:
    """A key cell the contract lacks settles nothing, and an unmapped field stops the write."""
    model = keys.door_contract(member)
    schema = (
        dict(model.json_schema) if isinstance(model, JudgeLedgerDeclaration)
        else model.model_json_schema()
    )
    for name in keys.door_key(member):
        node: dict[str, Any] = schema
        for segment in name.split("."):
            if "$ref" in node:
                node = schema["$defs"][node["$ref"].removeprefix("#/$defs/")]
            assert segment in node["properties"], (member, name, segment)
            node = node["properties"][segment]
    if isinstance(model, JudgeLedgerDeclaration):
        fields = schema["properties"]
        columns = model.columns
    else:
        fields = (
            model.model_json_schema(mode="serialization")["properties"]
            if model.model_config.get("serialize_by_alias") else model.model_fields
        )
        columns = arrow_schema.columns_of(model)
    assert [column.name for column in columns] == list(fields)


def test_every_door_field_with_an_envelope_name_is_listed() -> None:
    named = set(file_envelope._KEYS)
    found = {}
    for member in keys.door_table_ledgers():
        model = keys.door_contract(member)
        fields = (
            model.json_schema["properties"] if isinstance(model, JudgeLedgerDeclaration)
            else model.model_fields
        )
        found[member] = frozenset(set(fields) & named)

    assert found == dict(ENVELOPE_NAMED_FIELDS)
