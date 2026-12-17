"""Which declared native component is registered with the shared FastAPI host?"""

from functools import partial
from pathlib import Path

from fastapi import FastAPI

from summary_evaluator.serve_http.compose_api import ComponentRegistration, compose_app
from summary_evaluator.serve_http.contracts.api_settings import ApiSettings
from summary_evaluator.serve_http.emit_events import EventWriter
from summary_evaluator.shared.contracts.service_settings import StartupContext
from summary_evaluator.unieval.contracts.unieval_settings import UnievalSettings
from summary_evaluator.unieval.create_api_component import (
    create_api_component as create_unieval_component,
)
from summary_evaluator.unieval.maintain_unieval_worker import UnievalSupervisor


def create_app(
    api: ApiSettings,
    root: Path,
    context: StartupContext | None = None,
    *,
    writer: EventWriter | None = None,
    unieval_settings: UnievalSettings | None = None,
    unieval_supervisor: UnievalSupervisor | None = None,
) -> FastAPI:
    return compose_app(
        api,
        root,
        context,
        writer=writer,
        registrations=(
            ComponentRegistration(
                name="unieval",
                state_attribute="unieval",
                create=lambda host, events: create_unieval_component(
                    host,
                    settings=unieval_settings,
                    supervisor=unieval_supervisor,
                    writer=partial(events.component_diagnostic, "unieval"),
                ),
            ),
        ),
    )
