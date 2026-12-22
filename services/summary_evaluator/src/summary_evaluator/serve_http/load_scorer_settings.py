"""How is standalone UniEval given the shared listener and logging snapshot?"""

from pathlib import Path

from summary_evaluator.serve_http.contracts.api_settings import ApiSettings
from summary_evaluator.unieval.contracts.unieval_settings import UnievalSettings
from summary_evaluator.unieval.create_api_component import (
    load_component_settings as read_unieval_settings,
)


def load_unieval_settings(root: Path, api: ApiSettings) -> UnievalSettings:
    return read_unieval_settings(root, api.listener, api.logging, api.shutdown_timeout_ms)
