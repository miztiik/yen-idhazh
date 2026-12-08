"""What does the corpus squash do that needs no git? It records the day the squash ran.

The squash itself - the boundary, the new root, the replay and the push - is git,
and `backend/utilities/corpus_history.py` runs it. What is left for this module
is the one piece of state that turns a force-push a day into
one a cadence: `last_run` in the configured corpus's checkpoint, written through its
contract. That program binds this module through the registry, as a shard binds
its tasks, and calls `run` after the replay and before the push.

"""

from __future__ import annotations

from idhazh.atomic_write import write_atomic
from idhazh.contracts.collection_prune import StopReason
from idhazh.contracts.corpus_squash_checkpoint import CorpusSquashCheckpoint
from idhazh.contracts.knobs.gardener import TaskKind
from idhazh.corpus_location import load_corpus_root, require_checkpoint
from idhazh.gardener.context import TaskContext
from idhazh.gardener.one_at_a_time import Pass

KIND = TaskKind.HISTORY


def run(context: TaskContext) -> Pass:
    """Write the wake's day into `last_run`. A dry run names the file and writes nothing."""
    dataset_root = load_corpus_root(context.repo_root / "config")
    path = require_checkpoint(context.repo_root, dataset_root)
    if not context.policy.dry_run:
        previous = CorpusSquashCheckpoint.from_json(path.read_text(encoding="utf-8"))
        recorded = CorpusSquashCheckpoint.model_validate({
            **previous.model_dump(mode="json"),
            "version": CorpusSquashCheckpoint.schema_version(),
            "last_run": context.today.isoformat(),
        })
        write_atomic(path, recorded.to_json())
    return Pass(
        collection="corpus",
        since=None,
        until=None,
        ceiling=context.policy.max_deletes_per_run,
        dry_run=context.policy.dry_run,
        seen=0,
        selected=0,
        taken=(),
        written=(path.relative_to(context.repo_root).as_posix(),),
        bytes_freed=0,
        stopped_because=StopReason.EXHAUSTED,
        resume_from=None,
    )
