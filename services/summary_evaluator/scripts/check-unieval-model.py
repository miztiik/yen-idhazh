"""Verify that the prepared UniEval snapshot can load on the runner."""

import argparse
import json
import traceback
from pathlib import Path

from summary_evaluator.serve_http.api_settings import load_scorer_api_settings
from summary_evaluator.serve_http.load_scorer_settings import load_unieval_settings
from summary_evaluator.unieval.fail_unieval import UnievalFailure
from summary_evaluator.unieval.load_unieval import load_unieval


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    root = parser.parse_args().root.resolve()
    settings = load_unieval_settings(
        root, load_scorer_api_settings(root / "config" / "summary-evals" / "api.json", "unieval")
    )
    try:
        predictor = load_unieval(settings, root)
    except UnievalFailure as failure:
        cause = failure.__context__ or failure
        frames = traceback.walk_tb(cause.__traceback__)
        last_frame = next(reversed([frame for frame, _ in frames]), None)
        print(json.dumps({
            "code": failure.error.code,
            "exception_type": type(cause).__name__,
            "operation": last_frame.f_code.co_name if last_frame is not None else None,
        }))
        raise SystemExit(1) from None
    print(predictor.identity.model_dump_json())


if __name__ == "__main__":
    main()
