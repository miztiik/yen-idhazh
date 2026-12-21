"""Do the fields and vocabularies Python copies from the search encoder match its listener?

The listener serves the OpenAPI document its Zod contracts generate. This asks a real one
for it, and for its health, and holds each Python model to the schema of the same shape:
the binding is a closed copy, so its fields and rules must be exactly the encoder's, and
the answer and the refusal are read projections, so what they read must be something the
encoder always sends, under the same rules.
"""

from __future__ import annotations

import http.client
import json
import re
from typing import Any
from urllib.parse import urlsplit

import pytest
from pydantic import BaseModel
from support.paths import REPO_ROOT
from support.search_encoder_service import SearchEncoderServer

from idhazh.ask_search_encoder import (
    ENCODE_SEARCH_TEXTS_ROUTE,
    SEARCH_ENCODER_BINDING_VARIABLE,
    SEARCH_ENCODER_LEASE_HEADER,
)
from idhazh.contracts.search_encoder_binding import (
    EncodedText,
    SearchAnswer,
    SearchBinding,
    SearchIdentity,
    SearchLimits,
    SearchRefusal,
    SearchRuntimeVersions,
    SkippedText,
)
from idhazh.pack_vectors import DIMENSIONS

pytestmark = pytest.mark.contract

DECLARATIONS = REPO_ROOT / "services" / "text-encoder" / "src" / "declare-search-contracts.ts"

# The keywords that say which values a field admits. The encoder's integers also carry the
# largest safe JavaScript integer, which is not a rule this copy repeats.
RULES = ("const", "enum", "pattern", "minimum", "exclusiveMinimum", "minItems", "maxItems")


def _get(server: SearchEncoderServer, path: str) -> dict[str, Any]:
    parsed = urlsplit(server.origin())
    assert parsed.hostname is not None and parsed.port is not None
    connection = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=10)
    try:
        connection.request(
            "GET", path, headers={SEARCH_ENCODER_LEASE_HEADER: server.binding()["lease"]}
        )
        with connection.getresponse() as response:
            assert response.status == 200, f"GET {path} answered HTTP {response.status}"
            document: dict[str, Any] = json.loads(response.read())
            return document
    finally:
        connection.close()


@pytest.fixture(scope="module")
def declared(search_encoder_server: SearchEncoderServer) -> dict[str, Any]:
    binding = search_encoder_server.binding()
    route = f"/api/{binding['version']}"
    return {
        "binding": binding,
        "schema": _get(search_encoder_server, f"{route}/get-search-encoder-schema"),
        "health": _get(search_encoder_server, f"{route}/get-search-encoder-health"),
    }


def _rules(schema: dict[str, Any]) -> dict[str, Any]:
    found = {rule: schema[rule] for rule in RULES if rule in schema}
    if "enum" in found:
        found["enum"] = sorted(found["enum"])
    return found


def _variant(result: dict[str, Any], status: str) -> dict[str, Any]:
    variants = result["properties"]["results"]["items"]["oneOf"]
    (found,) = [item for item in variants if item["properties"]["status"]["const"] == status]
    found_variant: dict[str, Any] = found
    return found_variant


def _shapes(declared: dict[str, Any]) -> list[tuple[str, type[BaseModel], dict[str, Any], bool]]:
    """Each Python model, the schema it copies, and whether the copy is closed."""
    schemas = declared["schema"]["components"]["schemas"]
    binding, result = schemas["SearchBinding"], schemas["SearchTextsResult"]
    encoder = binding["properties"]["encoder"]
    return [
        ("SearchBinding", SearchBinding, binding, True),
        ("SearchIdentity", SearchIdentity, encoder, True),
        (
            "SearchRuntimeVersions",
            SearchRuntimeVersions,
            encoder["properties"]["runtime_versions"],
            True,
        ),
        ("SearchLimits", SearchLimits, binding["properties"]["limits"], True),
        ("SearchAnswer", SearchAnswer, result, False),
        ("EncodedText", EncodedText, _variant(result, "encoded"), False),
        ("SkippedText", SkippedText, _variant(result, "skipped"), False),
        ("SearchRefusal", SearchRefusal, schemas["SearchRefusal"], False),
    ]


def test_the_fields_python_copies_are_the_fields_the_search_encoder_declares(
    declared: dict[str, Any],
) -> None:
    for name, model, theirs, closed in _shapes(declared):
        mine = model.model_json_schema()
        fields, required = set(mine["properties"]), set(mine.get("required", ()))
        if closed:
            assert fields == set(theirs["properties"]), name
            assert required == set(theirs["required"]), name
        else:
            assert fields <= set(theirs["required"]), (
                f"{name} reads a field the encoder does not always send: "
                f"{sorted(fields - set(theirs['required']))}"
            )

    binding = SearchBinding.model_validate(declared["binding"])
    assert SearchIdentity.model_validate(declared["health"]["encoder"]) == binding.encoder


def test_the_vocabularies_python_copies_are_the_ones_the_search_encoder_declares(
    declared: dict[str, Any],
) -> None:
    schema = declared["schema"]
    for name, model, theirs, closed in _shapes(declared):
        for field, mine in model.model_json_schema()["properties"].items():
            declared_field = theirs["properties"][field]
            if "$ref" in mine or "properties" in declared_field:
                continue
            if name == "SearchRefusal" and field == "code":
                # Only the shape of a refusal code is copied: it is shown and never branched on.
                assert all(re.fullmatch(mine["pattern"], code) for code in declared_field["enum"])
                continue
            held, declared_rules = _rules(mine), _rules(declared_field)
            for rule, value in held.items():
                assert declared_rules.get(rule) == value, f"{name}.{field}: {rule}"
            if closed:
                assert set(declared_rules) == set(held), f"{name}.{field}"

    version = declared["binding"]["version"]
    assert f"/api/{version}/{ENCODE_SEARCH_TEXTS_ROUTE}" in schema["paths"]
    lease = schema["components"]["securitySchemes"]["SearchLease"]
    assert lease["name"] == SEARCH_ENCODER_LEASE_HEADER
    assert declared["binding"]["encoder"]["dimensions"] == DIMENSIONS
    source = DECLARATIONS.read_text(encoding="utf-8")
    assert f'SEARCH_BINDING_VARIABLE = "{SEARCH_ENCODER_BINDING_VARIABLE}"' in source

    # The fields of each kind of result are held above; a third kind would be an answer
    # Python cannot read, and so must be named here before it can ship.
    answer = schema["components"]["schemas"]["SearchTextsResult"]["properties"]["results"]
    declared_kinds = {item["properties"]["status"]["const"] for item in answer["items"]["oneOf"]}
    held_answer = SearchAnswer.model_json_schema()["properties"]["results"]
    assert set(held_answer["items"]["discriminator"]["mapping"]) == declared_kinds
