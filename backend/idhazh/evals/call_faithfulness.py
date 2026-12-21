"""How does a digest worker score a window on its owned local listener?"""

import hashlib
import json
import os
from dataclasses import dataclass
from http.client import HTTPConnection, HTTPException

from idhazh.config import REPO_ROOT
from idhazh.contracts.faithfulness_artifacts import (
    FaithfulnessBinding,
    FaithfulnessListener,
    FaithfulnessScore,
)

_BINDING = "IDHAZH_FAITHFULNESS_BINDING"
_LEASE = "x-idhazh-faithfulness-lease"
# A successful response carries one date stamp and one finite score.
_MAX_SCORE_RESPONSE_BYTES = 1024


class FaithfulnessError(RuntimeError):
    """A scored result could not be obtained from the owned process."""


@dataclass(frozen=True, slots=True)
class FaithfulnessScorer:
    binding: FaithfulnessBinding
    host: str
    port: int

    @classmethod
    def from_task(cls) -> "FaithfulnessScorer":
        raw = os.environ.get(_BINDING)
        if not raw:
            raise FaithfulnessError("The run has no owned faithfulness scorer")
        try:
            binding = FaithfulnessBinding.model_validate_json(raw)
            configured = json.loads((REPO_ROOT / "config/hono-server.json").read_bytes())
            address = FaithfulnessListener.model_validate(
                configured["listeners"]["faithfulness-scorer"]
            )
        except (KeyError, TypeError, OSError, ValueError) as error:
            raise FaithfulnessError("Invalid owned faithfulness scorer controls") from error
        return cls(binding, address.hostname, address.port)

    @property
    def inference_sha256(self) -> str:
        identity = hashlib.sha256(bytes.fromhex(self.binding.graph_sha256))
        identity.update(bytes.fromhex(self.binding.tokenizer_sha256))
        identity.update(self.binding.runtime.model_dump_json().encode("ascii"))
        return identity.hexdigest()

    def score(self, premise: str, hypothesis: str) -> float:
        connection = HTTPConnection(
            self.host, self.port, timeout=self.binding.request_timeout_ms / 1000,
        )
        try:
            connection.request(
                "POST",
                f"/api/{self.binding.version}/score-faithfulness-window",
                json.dumps({"source_text": premise, "summary_text": hypothesis}).encode(),
                {"Content-Type": "application/json", _LEASE: self.binding.lease},
            )
            with connection.getresponse() as response:
                if response.status != 200:
                    raise FaithfulnessError(f"Faithfulness scoring returned HTTP {response.status}")
                payload = response.read(_MAX_SCORE_RESPONSE_BYTES + 1)
                if len(payload) > _MAX_SCORE_RESPONSE_BYTES:
                    raise FaithfulnessError("Faithfulness response exceeded its byte bound")
                return FaithfulnessScore.model_validate_json(payload).score
        except (ValueError, OSError, HTTPException) as error:
            raise FaithfulnessError("Faithfulness scoring did not return a valid score") from error
        finally:
            connection.close()
