"""Read active model settings without losing historical model evidence."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from pydantic import ValidationError
from support.paths import CONTRACT_FIXTURES_DIR, REPO_ROOT, read_text

from idhazh import config
from idhazh.contracts import canonical_json
from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.knobs.models import CompanionFile, ModelsConfig
from idhazh.contracts.run_manifest import RunManifest
from idhazh.model_budget import context_tokens, reply_tokens

from ._fixtures import committed_models, copy_config, entry_with

pytestmark = pytest.mark.contract


def test_pointer_selects_the_unpinned_candidate_and_records_its_bytes(tmp_path: Path) -> None:
    incumbent = copy_config(tmp_path)
    root = tmp_path / "config"
    candidate = "models/other-model-q4km.json"
    preset = entry_with(
        id="some-other-model-q4-k-m",
        repo="someone/Other-GGUF",
        file="Other-Q4_K_M.gguf",
        companion_files=[{"repo": "someone/Other-GGUF", "file": "draft/head.gguf", "flag": "--model-draft"}],
        server={"-c": 4096},
        sampling={"max_tokens": 512},
    )
    serialized = canonical_json(preset)
    (root / candidate).write_text(serialized, encoding="utf-8", newline="\n")
    app_path = root / "idhazh.json"
    before = read_text(app_path)
    app_path.write_text(canonical_json(json.loads(before) | {"models_file": candidate}), encoding="utf-8")

    swapped = config.load(root)
    assert swapped.models.summarizer == ModelsConfig.model_validate(preset).summarizer
    assert context_tokens(swapped.models.summarizer.server) == 4096
    assert reply_tokens(swapped.models.summarizer.sampling) == 512
    assert swapped.models.summarizer.companion_files[0].file == "draft/head.gguf"
    digests = {entry.path: entry.sha256 for entry in swapped.digests}
    assert digests[f"config/{candidate}"] == hashlib.sha256(serialized.encode("utf-8")).hexdigest()
    assert f"config/{incumbent}" not in digests

    app_path.write_text(before, encoding="utf-8")
    assert config.load(root).models == committed_models()


@pytest.mark.parametrize(("field", "value"), [
    ("revision", "1" * 40), ("sha256", "2" * 64), ("byte_count", 1), ("declared_for", "2" * 64),
    ("thinking_kwarg", None), ("inference", {}), ("request", {}),
    ("chat_template_kwargs", {"enable_thinking": False}), ("request_timeout_minutes", "not-a-number"),
])
def test_removed_or_invalid_preset_controls_are_refused(field: str, value: object) -> None:
    alias = "enable_thinking" if field == "chat_template_kwargs" else field
    with pytest.raises(ValidationError, match=alias):
        ModelsConfig.model_validate(entry_with(**{field: value}))


def test_active_companions_are_sources_and_cannot_collide() -> None:
    source = {"repo": "somewhere/model", "file": "draft/head.gguf"}
    for bad in (source | {"revision": "1" * 40}, source | {"file": "../head.gguf"}):
        with pytest.raises(ValidationError):
            ModelsConfig.model_validate(entry_with(companion_files=[bad]))
    with pytest.raises(ValidationError, match="asset paths"):
        ModelsConfig.model_validate(entry_with(companion_files=[source, source | {"file": "Draft"}]))


def test_python_active_model_projection_matches_native_preset_admission() -> None:
    companion = {"repo": "someone/Other-GGUF", "file": "draft/head.gguf", "flag": "--model-draft"}
    source = entry_with(companion_files=[companion])
    cases = [
        source,
        entry_with(revision="1" * 40),
        entry_with(companion_files=[companion | {"byte_count": 1}]),
    ]
    bun = shutil.which("bun")
    assert bun, "Install Bun to run the native model contract binding"
    result = subprocess.run(
        [bun, "--no-install", "--eval", """
import { LlamaModelPresetSchema } from "./src/schemas/llama-serving.schema";
const cases = JSON.parse(await Bun.stdin.text());
console.log(JSON.stringify(cases.map(value => LlamaModelPresetSchema.safeParse(value).success)));
"""],
        cwd=REPO_ROOT / "packages" / "common-contracts",
        input=json.dumps(cases), text=True, capture_output=True, check=True,
    )
    assert json.loads(result.stdout) == [True, False, False]
    assert ModelsConfig.model_validate(cases[0]).summarizer.companion_files[0].file == companion["file"]
    for rejected in cases[1:]:
        with pytest.raises(ValidationError):
            ModelsConfig.model_validate(rejected)


@pytest.mark.parametrize("server", [{}, {"--ctx-size": 4096, "-c": 4096}])
def test_ambiguous_or_missing_context_has_no_configured_budget(server: dict[str, int]) -> None:
    with pytest.raises(ValueError, match=r"models/test\.json.*--ctx-size"):
        config.parse_models("models/test.json", canonical_json(entry_with(server=server)))


@pytest.mark.parametrize("pointer", ["../other.json", "/models/test.json", r"models\test.json"])
def test_the_pointer_may_not_leave_the_models_directory(pointer: str) -> None:
    with pytest.raises(ValidationError, match="models_file"):
        AppConfig.model_validate({"models_file": pointer})


def test_a_run_manifest_that_named_a_draft_head_still_reads() -> None:
    current = json.loads(read_text(CONTRACT_FIXTURES_DIR / "run-manifest" / "two-runs.json"))
    recorded = {"file": "mtp-gemma-4-E4B-it.gguf", "spec_type": "draft-mtp", "n_max": 2}
    reference = current["runs"][0]["models"][0]["model_ref"]
    reference.update(
        draft=recorded,
        revision="1" * 40,
        sha256="2" * 64,
        byte_count=1024,
        companion_files=[{
            "repo": "someone/Other-GGUF", "file": "draft/head.gguf", "revision": "1" * 40,
            "sha256": "3" * 64, "byte_count": 512, "flag": "--model-draft",
        }],
    )

    use = RunManifest.model_validate(current).runs[0].models[0].model_ref
    assert use.draft == recorded
    assert use.sha256 == "2" * 64 and use.byte_count == 1024
    companion = use.companion_files[0]
    assert isinstance(companion, CompanionFile)
    assert companion.sha256 == "3" * 64


def test_a_run_manifest_written_before_the_settings_moved_still_reads() -> None:
    current = json.loads(read_text(CONTRACT_FIXTURES_DIR / "run-manifest" / "two-runs.json"))
    for run in current["runs"]:
        for use in run["models"]:
            del use["model_ref"]["inference"]

    older = RunManifest.model_validate(current)
    assert older.runs[0].models[0].model_ref.inference == {}
