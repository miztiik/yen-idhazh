"""Dispatch the bounded cluster replay or its body-free blinded label packet."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

from idhazh.atomic_write import write_atomic
from idhazh.contracts.file_envelope import WriterIdentity
from idhazh.contracts.story_cluster_replay import HumanLabels
from utilities.load_cluster_replay import build_packet, build_windows, read_days, read_settings
from utilities.replay_stored_clusters import run_stored_baseline
from utilities.run_cluster_replay import run_comparison
from utilities.score_cluster_replay import verify_labels


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("packet", "compare"))
    parser.add_argument("--settings", type=Path, default=Path("config/cluster-stories/replay.json"))
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--labels", type=Path)
    parser.add_argument("--run-id")
    parser.add_argument("--attempt", type=int, default=1)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    stage = "load-frozen-inputs"
    try:
        settings = read_settings(args.settings)
        days = read_days(root, settings)
        packet = build_packet(days, settings)
        args.output.mkdir(parents=True, exist_ok=True)
        write_atomic(args.output / "blinded-packet.json", packet.model_dump_json(indent=2))
        if args.operation == "packet":
            print(json.dumps({"status": "packet-ready", "roster_sha256": packet.roster_sha256}))
            return 0
        if args.assets is None or args.run_id is None:
            raise ValueError("Comparison requires prepared pinned assets and an execution ID")
        labels = None
        stage = "validate-independent-labels"
        if args.labels is not None:
            with args.labels.open("rb") as stream:
                raw = stream.read(settings.max_labels_bytes + 1)
            if len(raw) > settings.max_labels_bytes:
                raise ValueError("Label file exceeds its configured bound")
            labels = HumanLabels.model_validate_json(raw)
            verify_labels(packet, labels)
        revision = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=root, text=True,
        ).strip()
        if subprocess.run(
            ["git", "diff", "--quiet", "HEAD"], cwd=root, check=False,
        ).returncode:
            raise ValueError("Comparison requires committed implementation inputs")
        writer = WriterIdentity.for_pipeline_task(
            run_id=args.run_id, attempt=args.attempt, shard=0, git_sha=revision,
            producer="host-probes", pipeline_name="cluster-stories-evidence", task_name="replay",
        )
        requests = build_windows(days, settings)
        stage = "stored-vector-baseline"
        run_stored_baseline(root, settings, days, packet, args.output, writer, labels, requests)
        stage = "owned-pinned-service-comparison"
        run_comparison(
            root, settings, packet, requests,
            args.output, args.assets, writer, labels,
        )
        print(json.dumps({
            "status": "comparison-recorded", "qualified": False,
            "missing_labels": labels is None, "roster_sha256": packet.roster_sha256,
        }))
        return 0
    except Exception as error:
        # Validation and runtime errors can contain input text or asset addresses.
        # Retain only the exception class; private service events carry fixed codes.
        failure = {
            "status": "failed", "stage": stage, "code": type(error).__name__, "qualified": False,
        }
        write_atomic(args.output / "blocker.json", json.dumps(failure))
        print(json.dumps(failure), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
