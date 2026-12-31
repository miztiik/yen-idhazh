"""`config/idhazh.json` - the one tree every block hangs from, and the rules that cross two of them.

One block's knobs live in `idhazh.contracts.knobs.<block>`. This file holds the
aggregate and the validators no single block can run, because each of them
reads two.

**A rule that reads two blocks is not automatically this file's.** One of them
weighed a judge's draw against the council's clock, and it lived here until
2026-09-21 - which put that judge's measured per-pair cost in the import closure
of every module that reads config. A rule belongs here when neither block owns
the number it turns on; when one of them does, the rule goes to that maintainer and
asks the other side for its figure.

A knob is something a reasonable operator might want set differently without
changing a fact. The runner's own ceilings - 4 vCPU, the 6 h job cap, the 10 GB
cache - are deliberately absent: they are properties of the platform, and making
them editable would invite raising the budget instead of simplifying the feature
(Guardrail #2).

The 1 GB published site is the one that is here, and it is here bounded rather
than trusted. `retention.pages_hard_cap_mb` may name a smaller cap and is
refused above `PAGES_HARD_CAP_MB`, so a config edit can only ever make the site
gate stricter. That is the same rule the absent ceilings obey, held by the schema
instead of by nobody editing a constant.

Every knob ships a sane default, so a fresh clone runs unconfigured.
"""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Annotated, Any, ClassVar, Final, Self

from pydantic import ConfigDict, Field, StringConstraints, model_validator
from pydantic.json_schema import SkipJsonSchema

from idhazh.contracts.base import ChangelogEntry, Contract, without_retired_keys
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.classification_encoding import ClassificationEncodingConfig
from idhazh.contracts.knobs.collect import RETIRED_PLAN_SETTINGS, CollectConfig
from idhazh.contracts.knobs.console import ConsoleConfig
from idhazh.contracts.knobs.evaluation import EvaluationConfig
from idhazh.contracts.knobs.extract import ElementsConfig, ExtractConfig
from idhazh.contracts.knobs.ledger import LedgerConfig
from idhazh.contracts.knobs.model_server import ModelServerConfig
from idhazh.contracts.knobs.observability import LoggingConfig, ObservabilityConfig
from idhazh.contracts.knobs.page_weight import PageWeightConfig
from idhazh.contracts.knobs.placement import (
    RETIRED_ASSEMBLE_SETTINGS,
    AssembleConfig,
    LensWeightsConfig,
    PlacementConfig,
)
from idhazh.contracts.knobs.prompts import PromptFilesConfig
from idhazh.contracts.knobs.reasoning import ReasoningSetting
from idhazh.contracts.knobs.reference_dataset import ReferenceDatasetConfig
from idhazh.contracts.knobs.removed import refuse_a_removed_knob
from idhazh.contracts.knobs.retention import RetentionConfig
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.knobs.similarity import SimilarityConfig
from idhazh.contracts.knobs.summarize import SummarizeConfig
from idhazh.contracts.knobs.summarizer_reasoning import refuse_what_the_digest_cannot_take
from idhazh.contracts.knobs.text_analysis import TextAnalysisConfig
from idhazh.contracts.knobs.ui import RETIRED_LEAD_WEIGHTS, UiConfig
from idhazh.contracts.knobs.visuals import VisualsConfig

#: The top-level `config/idhazh.json` keys this file used to carry. `models`
#: held the whole active model inline, so a swap edited eleven lines in the file
#: every other knob lives in. It is a file of its own now and `models_file`
#: names which one, so the old block is refused by name rather than lifted: a
#: lift would read one model out of the shared file while `models_file` named
#: another, and the run would stand a server up on whichever won. `prune` held
#: two GitHub collections' ages for a utility a person ran by hand. The artifacts'
#: age lives in their gardener task's declaration now, and GitHub expires old
#: workflow runs itself.
#: `council` lives in its workflow's own config file, beside its judge list.
SUPERSEDED_APP_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "council": "config/llm_council.json",
        "models": "models_file",
        "prune": "window.value in config/gardener/workflow-artifacts.json",
    }
)


#: Where the active model's whole entry lives, relative to `config/`. Pinned to
#: one directory and to `.json` by the schema rather than checked in the loader:
#: the value is an operator's edit that becomes a path this build opens, so the
#: grammar is what rules out a traversal, an absolute path and a Windows
#: separator (CLAUDE.md section 2).
MODELS_FILE_PATTERN: Final = r"^models/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$"


ModelsFile = Annotated[str, StringConstraints(pattern=MODELS_FILE_PATTERN)]


def refuse_an_archive_window_no_preset_offers(ui: UiConfig, console: ConsoleConfig) -> None:
    """The archive's opening span has to be one the shared preset list names.

    Checked here rather than on `UiConfig`, because the presets are
    `ConsoleConfig`'s and the two blocks cannot see each other. Both config
    documents call it, because both carry both blocks.

    This IS the reuse: the archive declares one span and no list of its own, so
    the only list of day counts in the contract is the console's. Let the two
    drift and the archive opens on a window neither control can name, which is
    the failure `console.default_window_days` is already checked against.
    """
    if ui.archive_window_days not in console.window_presets:
        raise ValueError("ui.archive_window_days must be one of console.window_presets")


class AppConfig(Contract):
    """`config/idhazh.json` - every tunable, schema-validated."""

    __schema_stem__: ClassVar[str] = "app-config"
    model_config = ConfigDict(
        json_schema_extra={
            "readCompatibility": (
                "additive; absent assemble.top_stories_api and ui lead "
                "knobs use declared defaults; "
                "absent ui.offline_isolate_pages isolates pages; "
                "the retired ui.lead_also_covered_weight, lead_multi_outlet_cap, "
                "lead_multi_outlet_weight, lead_rank_weight and lead_shared_subject_weight "
                "are discarded from configurations dated before 2026-12-28; "
                "absent archive controls use defaults; "
                "absent live telemetry ledger fields use the declared defaults; "
                "the retired master host-collection setting is discarded; "
                "absent summarize length guides and min_summary_chars use defaults; "
                "absent visual evidence bounds use the declared defaults; "
                "absent prompt_files or task paths use the declared defaults; "
                "absent text_analysis and elements.label_kinds use the declared defaults; "
                "absent native Digest response byte bounds use the declared defaults; "
                "absent summarizer_reasoning leaves thinking to the model preset; "
                "absent console.show_panel_query shows the panel query button; "
                "absent ui.story_board and its knobs use declared defaults; "
                "retired summarize.asks_for_a_visual_plan and prompt_files.generate_labels "
                "are refused by name; "
                "retired visual type/kind "
                "tokens remain readable but never enable production choices; "
                "retired console.doubt_rows is discarded; "
                "the retired drift block is discarded from configurations dated before "
                "2026-12-26T21:30; "
                "retired finetune and evaluation training-only settings are discarded "
                "from configurations dated before 2026-12-06; "
                "the retired collect.vertical_feed_floors is discarded from configurations "
                "dated before 2026-12-08; "
                "the retired run.shard_size and run.max_parallel are discarded from "
                "configurations dated before 2026-12-11; "
                "the retired collect and assemble story-clustering settings are "
                "discarded from configurations dated before 2026-12-13; "
                "the retired prompt_files.verify_story_event is discarded from "
                "configurations dated before 2026-12-15; "
                "the retired run.safety_ceiling_per_day is discarded from "
                "configurations dated before 2026-12-19; "
                "the retired run.safety_ceiling_per_run is discarded from explicitly "
                "dated configurations through 2026-12-19, including the earlier same-day format; "
                "the retired summarize.max_paragraphs and summarize.target_max_words are "
                "discarded from configurations dated before 2026-12-23; "
                "the retired run.trial_state_dirname and run.trial_case_dirname are "
                "discarded from configurations dated before 2026-12-25T18:00; "
                "the retired ledger.native_ledger_timeout_seconds is discarded from "
                "configurations dated before 2026-12-27; "
                "the retired evaluation.labellers, label_draw_per_decile and label_min_run_days "
                "are discarded from configurations dated before 2026-12-27T15:40"
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-31",
            change="Add optional ui.offline_isolate_pages.",
            why="Older configs isolate pages, so they may use more than one core.",
        ),
        ChangelogEntry(
            version="2026-12-28",
            change=(
                "Add optional ui.story_board, the reading page's story card knobs, and "
                "replace the lead score's rank, subject and multi-outlet weights with "
                "five part weights and lead_full_newsrooms."
            ),
            why=(
                "The surface knobs gained the story board, and a lead's score now runs "
                "from 0 to 1."
            ),
        ),
        ChangelogEntry(
            version="2026-12-27T15:40",
            change="Remove evaluation.labellers, label_draw_per_decile and label_min_run_days.",
            why="The human labelling tool that read them is gone.",
        ),
        ChangelogEntry(
            version="2026-12-27",
            change="Remove ledger.native_ledger_timeout_seconds.",
            why="The Python ledger bridge it bounded is gone.",
        ),
        ChangelogEntry(
            version="2026-12-26T21:30",
            change="Remove the drift block.",
            why="The weekly drift review is gone, so nothing reads its settings.",
        ),
        ChangelogEntry(
            version="2026-12-25T21:01",
            change="Earlier changes are in this file's git history.",
            why="A changelog says what moved lately; git is the archive.",
        ),
    )

    run: RunConfig = Field(default_factory=RunConfig)
    collect: CollectConfig = Field(default_factory=CollectConfig)
    extract: ExtractConfig = Field(default_factory=ExtractConfig)
    elements: ElementsConfig = Field(default_factory=ElementsConfig)
    models_file: ModelsFile = Field(
        description=(
            "Which file under config/models/ holds the active model. The whole swap: "
            "every fact about a set of weights - the repository, the digest, the window "
            "they were measured in, the markers their server renders - lives in the "
            "file this names, so pointing at another committed file swaps the model and "
            "pointing back reverts it, with the previous model's measured numbers still "
            "on disk rather than in git history. Required: the committed app config "
            "selects the fresh-clone model; source code never selects one."
        ),
    )
    summarizer_reasoning: ReasoningSetting | SkipJsonSchema[None] = Field(
        default=None,
        # Absent is the one spelling of no override: a dump leaves it out and the schema offers
        # no null, so a dumped config validates again and an older config is read unchanged.
        exclude_if=lambda value: value is None,
        description=(
            "Optional. Whether the digest's model thinks before it answers: "
            "`{\"mode\": \"off\"}` or `{\"mode\": \"on\"}`, with no `budget_tokens`, because the "
            "digest does not cap thinking separately. Absent leaves it to the model preset, "
            "which thinks exactly when it declares `thinking_close`; the committed config "
            "leaves it out so that a trial naming another preset keeps that preset's own "
            "choice. `on` needs a preset that declares `thinking_close`. Never null."
        ),
    )
    summarize: SummarizeConfig = Field(default_factory=SummarizeConfig)
    prompt_files: PromptFilesConfig = Field(default_factory=PromptFilesConfig)
    evaluation: EvaluationConfig = Field(default_factory=EvaluationConfig)
    retention: RetentionConfig = Field(default_factory=RetentionConfig)
    visuals: VisualsConfig = Field(default_factory=VisualsConfig)
    assemble: AssembleConfig = Field(default_factory=AssembleConfig)
    placement: PlacementConfig = Field(default_factory=PlacementConfig)
    lens_weights: LensWeightsConfig = Field(default_factory=LensWeightsConfig)
    similarity: SimilarityConfig = Field(default_factory=SimilarityConfig)
    ui: UiConfig = Field(default_factory=UiConfig)
    assist: AssistConfig = Field(default_factory=AssistConfig)
    classification_encoding: ClassificationEncodingConfig | None = Field(
        default=None,
        description=(
            "Independent local classification encoder and comparison sources. "
            "The work stage requires this for non-empty runs. Absent is unconfigured, "
            "never inherited from assist."
        ),
    )
    console: ConsoleConfig = Field(default_factory=ConsoleConfig)
    page_weight: PageWeightConfig = Field(default_factory=PageWeightConfig)
    reference_dataset: ReferenceDatasetConfig = Field(default_factory=ReferenceDatasetConfig)
    ledger: LedgerConfig = Field(default_factory=LedgerConfig)
    logging: LoggingConfig = Field(default_factory=LoggingConfig)
    model_server: ModelServerConfig = Field(default_factory=ModelServerConfig)
    text_analysis: TextAnalysisConfig = Field(default_factory=TextAnalysisConfig)
    observability: ObservabilityConfig = Field(default_factory=ObservabilityConfig)

    @model_validator(mode="before")
    @classmethod
    def _a_removed_top_level_block_is_refused_by_name(cls, data: Any) -> Any:
        """Removed blocks are refused with the name of their replacement.

        A config that still carries a removed block would otherwise fail with "extra
        inputs are not permitted", which does not tell an operator where their
        lines went.
        """
        return refuse_a_removed_knob("config", data, SUPERSEDED_APP_NAMES)

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_host_collection_switch(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-03"
            and isinstance(observability := data.get("observability"), dict)
        ):
            settings = observability.copy()
            settings.pop("host_telemetry_enabled", None)
            return {**data, "observability": settings}
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_training_settings(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str)
            and version < "2026-12-06"
        ):
            migrated = without_retired_keys(data, "finetune")
            if isinstance(evaluation := migrated.get("evaluation"), dict):
                migrated = {
                    **migrated,
                    "evaluation": without_retired_keys(
                        evaluation, "corpus_compression_ceiling", "verbatim_reject_ceiling"
                    ),
                }
            return migrated
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_feed_floors(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-08"
            and isinstance(collect := data.get("collect"), dict)
        ):
            return {**data, "collect": without_retired_keys(collect, "vertical_feed_floors")}
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_worker_count_settings(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-11"
            and isinstance(run := data.get("run"), dict)
        ):
            return {**data, "run": without_retired_keys(run, "shard_size", "max_parallel")}
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_daily_ceiling(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-19"
            and isinstance(run := data.get("run"), dict)
        ):
            return {**data, "run": without_retired_keys(run, "safety_ceiling_per_day")}
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_batch_ceiling(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version <= "2026-12-19"
            and isinstance(run := data.get("run"), dict)
        ):
            return {**data, "run": without_retired_keys(run, "safety_ceiling_per_run")}
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_plan_settings(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str)
            and version < "2026-12-13"
        ):
            migrated = data
            if isinstance(collect := migrated.get("collect"), dict):
                migrated = {
                    **migrated,
                    "collect": without_retired_keys(collect, *RETIRED_PLAN_SETTINGS),
                }
            if isinstance(assemble := migrated.get("assemble"), dict):
                migrated = {
                    **migrated,
                    "assemble": without_retired_keys(assemble, *RETIRED_ASSEMBLE_SETTINGS),
                }
            return migrated
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_event_verification_prompt(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str)
            and version < "2026-12-15"
            and isinstance(prompt_files := data.get("prompt_files"), dict)
        ):
            return {
                **data,
                "prompt_files": without_retired_keys(prompt_files, "verify_story_event"),
            }
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_summary_length_guides(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-23"
            and isinstance(summarize := data.get("summarize"), dict)
        ):
            return {
                **data,
                "summarize": without_retired_keys(summarize, "max_paragraphs", "target_max_words"),
            }
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_drift_block(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-26T21:30"
        ):
            return without_retired_keys(data, "drift")
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_trial_folders(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-25T18:00"
            and isinstance(run := data.get("run"), dict)
        ):
            return {
                **data,
                "run": without_retired_keys(run, "trial_state_dirname", "trial_case_dirname"),
            }
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_ledger_timeout(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-27"
            and isinstance(ledger := data.get("ledger"), dict)
        ):
            return {
                **data,
                "ledger": without_retired_keys(ledger, "native_ledger_timeout_seconds"),
            }
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_labelling_knobs(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-27T15:40"
            and isinstance(evaluation := data.get("evaluation"), dict)
        ):
            return {
                **data,
                "evaluation": without_retired_keys(
                    evaluation, "labellers", "label_draw_per_decile", "label_min_run_days"
                ),
            }
        return data

    @model_validator(mode="before")
    @classmethod
    def _discard_retired_lead_weights(cls, data: Any) -> Any:
        if (
            isinstance(data, dict)
            and isinstance(version := data.get("version"), str) and version < "2026-12-28"
            and isinstance(ui := data.get("ui"), dict)
        ):
            return {**data, "ui": without_retired_keys(ui, *RETIRED_LEAD_WEIGHTS)}
        return data

    @model_validator(mode="after")
    def _the_digest_takes_a_setting_without_a_budget(self) -> Self:
        refuse_what_the_digest_cannot_take(
            self.summarizer_reasoning, written="summarizer_reasoning" in self.model_fields_set
        )
        return self

    @model_validator(mode="after")
    def _the_archive_opens_on_a_span_the_presets_name(self) -> Self:
        refuse_an_archive_window_no_preset_offers(self.ui, self.console)
        return self
