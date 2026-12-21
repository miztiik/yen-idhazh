"""How does a publishing checkout supply Git's author and committer fields?"""

from pathlib import Path

from pydantic import ValidationError

from idhazh.contracts.data_delivery import DataDeliveryIdentity

_IDENTITY_PATH = "config/data-delivery.json"


class PublicationIdentityError(RuntimeError):
    """The checkout has no usable publication identity."""


def load_publication_identity(repo: Path) -> DataDeliveryIdentity:
    """Read the identity from the checkout that invoked publication."""
    try:
        raw = (repo / _IDENTITY_PATH).read_bytes()
    except FileNotFoundError:
        raise PublicationIdentityError(f"{_IDENTITY_PATH} is missing") from None
    except OSError:
        raise PublicationIdentityError(f"{_IDENTITY_PATH} could not be read") from None
    try:
        return DataDeliveryIdentity.model_validate_json(raw)
    except ValidationError:
        raise PublicationIdentityError(
            f"{_IDENTITY_PATH} is invalid: expected only a single-line name and a valid email"
        ) from None


def git_identity_env(identity: DataDeliveryIdentity) -> dict[str, str]:
    """Set both identities explicitly so caller Git settings cannot override them."""
    return {
        "GIT_AUTHOR_NAME": identity.name,
        "GIT_AUTHOR_EMAIL": identity.email,
        "GIT_COMMITTER_NAME": identity.name,
        "GIT_COMMITTER_EMAIL": identity.email,
    }
