"""Route snapshot builds from vectors already saved; neither command runs a model."""

import argparse
from pathlib import Path

from idhazh.contracts.story_encoder_candidate import CandidateVectorState, PinnedEncoderCandidate
from idhazh.contracts.story_vectors import VectorSnapshot
from idhazh.story_dataset.candidate_evaluation import materialize_candidate
from idhazh.story_dataset.source import load_policy, validate_freeze
from idhazh.story_dataset.storage import digest, read_model, write_model
from idhazh.story_dataset.vector_derivation import derive_gemma


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", type=Path, default=Path.cwd())
    commands = parser.add_subparsers(dest="command", required=True)
    derivation = commands.add_parser("derive")
    derivation.add_argument("--vectors", type=Path, required=True)
    derivation.add_argument("--root", type=Path, required=True)
    derivation.add_argument("--output-root", type=Path, required=True)
    derivation.add_argument("--dimensions", type=int, choices=(128, 256, 512), required=True)
    materialization = commands.add_parser("materialize-candidate")
    materialization.add_argument("--source-root", type=Path, required=True)
    materialization.add_argument("--candidate-root", type=Path, required=True)
    materialization.add_argument("--candidate", type=Path, required=True)
    materialization.add_argument("--state", type=Path, required=True)
    materialization.add_argument("--output-root", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "materialize-candidate":
            policy = load_policy(args.repository / "config/story-dataset.json")
            _, articles = validate_freeze(args.source_root, args.repository, policy)
            snapshot = materialize_candidate(
                read_model(args.candidate, PinnedEncoderCandidate),
                read_model(args.state, CandidateVectorState),
                articles,
                args.candidate_root,
                args.output_root,
            )
            write_model(
                args.output_root / "candidate-snapshots" / (digest(snapshot) + ".json"), snapshot
            )
            print(
                f"materialized {len(snapshot.article_ids)} saved rows; "
                f"{digest(snapshot)}; no inference"
            )
        else:
            derived = derive_gemma(
                read_model(args.vectors, VectorSnapshot),
                args.root,
                args.output_root,
                "embeddinggemma-two",
                args.dimensions,
            )
            print(f"derived {derived.derivation.slug}; snapshot {digest(derived)}; no inference")
    except (ValueError, OSError) as error:
        parser.exit(2, f"refused: {error}\n")


if __name__ == "__main__":
    main()
