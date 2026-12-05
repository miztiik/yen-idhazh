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

from idhazh.contracts.base import ChangelogEntry, Contract
from idhazh.contracts.knobs.assist import AssistConfig
from idhazh.contracts.knobs.classification_encoding import ClassificationEncodingConfig
from idhazh.contracts.knobs.collect import CollectConfig
from idhazh.contracts.knobs.console import ConsoleConfig
from idhazh.contracts.knobs.evaluation import DriftConfig, EvaluationConfig
from idhazh.contracts.knobs.extract import ElementsConfig, ExtractConfig
from idhazh.contracts.knobs.finetune import FinetuneConfig, ReferenceDatasetConfig
from idhazh.contracts.knobs.ledger import LedgerConfig
from idhazh.contracts.knobs.model_server import ModelServerConfig
from idhazh.contracts.knobs.models import SUPERSEDED_MODELS_NAMES, ModelsConfig
from idhazh.contracts.knobs.observability import LoggingConfig, ObservabilityConfig
from idhazh.contracts.knobs.page_weight import PageWeightConfig
from idhazh.contracts.knobs.placement import AssembleConfig, LensWeightsConfig, PlacementConfig
from idhazh.contracts.knobs.prompts import PromptFilesConfig
from idhazh.contracts.knobs.removed import refuse_a_removed_knob
from idhazh.contracts.knobs.retention import RetentionConfig
from idhazh.contracts.knobs.run import RunConfig
from idhazh.contracts.knobs.similarity import SimilarityConfig
from idhazh.contracts.knobs.summarize import SummarizeConfig
from idhazh.contracts.knobs.text_analysis import TextAnalysisConfig
from idhazh.contracts.knobs.ui import UiConfig
from idhazh.contracts.knobs.visuals import VisualsConfig

#: The top-level `config/idhazh.json` keys this file used to carry. `models`
#: held the whole active model inline, so a swap edited eleven lines in the file
#: every other knob lives in. It is a file of its own now and `models_file`
#: names which one, so the old block is refused by name rather than lifted: a
#: lift would read one model out of the shared file while `models_file` named
#: another, and the run would stand a server up on whichever won. `prune` held
#: the two GitHub collections' ages for a utility a person ran by hand; each
#: collection is a gardener task now, and its age lives in its own declaration.
#: `council` lives in its workflow's own config file, beside its judge list.
SUPERSEDED_APP_NAMES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "council": "config/llm_council.json",
        "models": "models_file",
        "prune": (
            "window.value in config/gardener/workflow-artifacts.json and "
            "config/gardener/workflow-runs.json"
        ),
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
                "additive; absent assemble.top_stories_api and ui multi-outlet lead "
                "knobs use declared defaults; "
                "absent archive controls use defaults; "
                "assemble.same_story.member_floor_min was removed and replaced by "
                "match_member_median_min, guard_member_min, and ephemeral title-vector "
                "veto and relaxation knobs (absent fields use defaults); "
                "absent live telemetry ledger fields use the declared defaults; "
                "the retired master host-collection setting is discarded; "
                "absent summarize length-guide fields use the declared defaults; "
                "absent visual evidence bounds use the declared defaults; "
                "absent prompt_files or task paths use the declared defaults; "
                "absent text_analysis and elements.label_kinds use the declared defaults; "
                "retired summarize.asks_for_a_visual_plan and prompt_files.generate_labels "
                "are refused by name; "
                "retired visual type/kind "
                "tokens remain readable but never enable production choices; "
                "retired console.doubt_rows and drift.extractiveness_rise are discarded; "
                "retired finetune.prompt_iterations is discarded; "
                "evaluation.verbatim_reject_ceiling reads as corpus_compression_ceiling"
            )
        }
    )
    __changelog__: ClassVar[tuple[ChangelogEntry, ...]] = (
        ChangelogEntry(
            version="2026-12-05",
            change="Add assemble.top_stories_api and multi-outlet lead prominence knobs.",
            why="Absent Top stories API and multi-outlet knobs use declared defaults.",
        ),
        ChangelogEntry(
            version="2026-12-03",
            change="Remove the master host-collection switch.",
            why="Task recording and optional resource sampling have separate controls.",
        ),
        ChangelogEntry(
            version="2026-12-02",
            change="Replace member_floor_min with agglomerative guard, median, and title knobs.",
            why="Agglomerative clustering separates median cohesion, guards, and title checks.",
        ),
        ChangelogEntry(
            version="2026-11-30",
            change="Name the digest editorial classification instruction file.",
            why="Older configurations use the declared classification path by default.",
        ),
        ChangelogEntry(
            version="2026-09-28",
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
    summarize: SummarizeConfig = Field(default_factory=SummarizeConfig)
    prompt_files: PromptFilesConfig = Field(default_factory=PromptFilesConfig)
    evaluation: EvaluationConfig = Field(default_factory=EvaluationConfig)
    drift: DriftConfig = Field(default_factory=DriftConfig)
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
    finetune: FinetuneConfig = Field(default_factory=FinetuneConfig)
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

    @model_validator(mode="after")
    def _finetune_names_models_that_exist(self) -> Self:
        """A role that names no model is a training session that downloads nothing.

        Checked here because `FinetuneConfig` cannot see `models` and a typo
        would otherwise surface on a GPU somebody is paying for, hours later.

        A role still naming a retired or renamed one is answered by name, and
        the answer is read off `SUPERSEDED_MODELS_NAMES` rather than written
        again here. The difference matters to whoever is reading the failure:
        they did not misspell a key, the key moved or the model is gone.
        """
        roles = set(ModelsConfig.roles())
        named = self.finetune.teacher
        if named in SUPERSEDED_MODELS_NAMES:
            went = SUPERSEDED_MODELS_NAMES[named]
            where = f"now {went}" if went else "a model that was retired with the visuals stage"
            raise ValueError(
                f"finetune.teacher names {named}, which is {where}. "
                "Name one of models: " + ", ".join(sorted(roles))
            )
        if named not in roles:
            spelled = ", ".join(sorted(roles))
            raise ValueError(f"finetune.teacher must name one of models: {spelled}")
        return self

    @model_validator(mode="after")
    def _the_archive_opens_on_a_span_the_presets_name(self) -> Self:
        refuse_an_archive_window_no_preset_offers(self.ui, self.console)
        return self
