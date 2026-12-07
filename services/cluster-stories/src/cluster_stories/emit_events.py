"""How are body-free cluster events validated before reaching stderr?"""

import logging
from datetime import UTC, datetime
from uuid import uuid4

from local_api_host.propagate_trace_context import OperationMetadata

from cluster_stories.declare_contracts import ClusterEvent, EventData

LOGGER = logging.getLogger("cluster_stories.events")


def emit_event(operation: OperationMetadata, data: EventData, *, lifecycle: bool = False) -> None:
    event = ClusterEvent(
        id=str(uuid4()),
        type="cluster-stories.lifecycle" if lifecycle else "cluster-stories.request",
        time=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        operation=operation,
        data=data,
    )
    LOGGER.info(event.model_dump_json(exclude_none=True))
