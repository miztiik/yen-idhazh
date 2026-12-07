"""How are body-free encoder events validated before reaching stderr?"""

import logging
from datetime import UTC, datetime
from uuid import uuid4

from local_api_host.propagate_trace_context import OperationMetadata

from text_encoder.declare_contracts import EncoderEvent, EventData

LOGGER = logging.getLogger("text_encoder.events")


def emit_event(operation: OperationMetadata, data: EventData, *, lifecycle: bool = False) -> None:
    event = EncoderEvent(
        id=str(uuid4()),
        type="text-encoder.lifecycle" if lifecycle else "text-encoder.request",
        time=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        operation=operation,
        data=data,
    )
    LOGGER.info(event.model_dump_json(exclude_none=True))
