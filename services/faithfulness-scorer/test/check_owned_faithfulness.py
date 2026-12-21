"""Check a recorded score through the same local API client that the digest uses."""

import json
from http.client import HTTPConnection
from pathlib import Path

from idhazh.evals.call_faithfulness import FaithfulnessScorer


def main() -> None:
    fixtures = Path("tests/fixtures/hhem-evaluator")
    inputs = json.loads((fixtures / "model-inputs.json").read_text(encoding="utf-8"))
    recorded = json.loads((fixtures / "model-predictions.json").read_text(encoding="utf-8"))
    supported = next(case for case in inputs["cases"] if case["id"] == "supported")
    expected = next(case["score"] for case in recorded["cases"] if case["id"] == "supported")
    scorer = FaithfulnessScorer.from_task()
    connection = HTTPConnection(scorer.host, scorer.port, timeout=5)
    try:
        connection.request(
            "POST",
            f"/api/{scorer.binding.version}/score-faithfulness-window",
            b"{}",
            {"Content-Type": "application/json"},
        )
        with connection.getresponse() as response:
            if response.status != 403:
                raise ValueError("Owned scorer admitted a request without its lease")
    finally:
        connection.close()
    actual = scorer.score(supported["source_text"], supported["summary_text"])
    if abs(actual - expected) > 1e-6:
        raise ValueError("Owned scorer disagrees with the recorded faithfulness score")


if __name__ == "__main__":
    main()
