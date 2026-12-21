"""Which configured identity may author and commit generated output?"""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints


class DataDeliveryIdentity(BaseModel):
    """The two required Git identity fields in config/data-delivery.json."""

    model_config = ConfigDict(extra="forbid", strict=True, frozen=True, hide_input_in_errors=True)

    name: Annotated[
        str,
        StringConstraints(
            pattern=r"^[^\s<>\x00-\x1f\x7f](?:[^<>\x00-\x1f\x7f]*[^\s<>\x00-\x1f\x7f])?$"
        ),
    ]
    email: Annotated[
        str,
        StringConstraints(
            pattern=r"^(?:[A-Za-z0-9_+'-]+\.)*[A-Za-z0-9_+'-]*[A-Za-z0-9_+-]@"
            r"(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$"
        ),
    ]
