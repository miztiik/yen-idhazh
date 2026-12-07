"""How are only the committed preset's pinned artifacts prepared and checked?"""

import argparse
from pathlib import Path

from text_encoder.prepare_artifacts import prepare_artifacts


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preset", type=Path, required=True)
    parser.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    prepare_artifacts(args.preset, args.assets)


if __name__ == "__main__":
    main()
