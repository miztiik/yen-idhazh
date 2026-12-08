"""Run a named digest operation with access to its private cluster services."""

import argparse
import sys
from pathlib import Path

from cluster_stories.group_assembled_digest import DigestClusterService
from cluster_stories.load_settings import resolve_config
from cluster_stories.select_encoder_preset import SETTINGS


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--encoder-binding", type=Path, required=True)
    parser.add_argument("operation", choices=("assemble", "publish", "recover"))
    args, arguments = parser.parse_known_args()
    root = Path.cwd()
    sys.path.insert(0, str(root / "backend"))
    from utilities import digest_publish, digest_recover

    service = DigestClusterService(root, resolve_config(root, SETTINGS), args.encoder_binding)
    if args.operation == "recover":
        return digest_recover.main(arguments, story_service=service)
    prefix = ["run", "assemble"] if args.operation == "assemble" else ["assemble"]
    return digest_publish.main([*prefix, *arguments], story_service=service)


if __name__ == "__main__":
    raise SystemExit(main())
