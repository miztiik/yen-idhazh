# Atomic deletes

**Last Updated**: 2026-12-24

What does "atomic" mean for a delete in this project, and why is a range not one?

**Atomic here means per member.** One delete is the unit. It either happened or
it did not, and there is no state between the two. A pass that deletes members
1, 2 and 3 and is then interrupted leaves members 1, 2 and 3 gone and member 4
onward exactly as they were. Nothing is half-done, so nothing has to be undone.

It does **not** mean all-or-nothing over a set. A pass over a collection is not
a transaction and does not try to be one.

## The three properties a pass holds

| Property | What it means | What it buys |
| --- | --- | --- |
| **Per-member** | one delete is the unit, and it either happened or it did not | an interruption needs no repair |
| **Bounded** | one pass takes at most a ceiling of members, then stops | the cost of a pass does not grow with the backlog |
| **Resumable** | the record names the member the next pass starts at | a backlog is cleared in bites nobody has to size |

The core that holds all three is
[`services/gardener/src/take-collection-members.ts`](../../services/gardener/src/take-collection-members.ts),
and its first line is the question it answers: how does a Gardener pass delete a
collection's members one at a time, safely, resumably, under a ceiling. A
collection reaches it as a listing that yields members, a way to read one into an
id, a day and a size, and a way to remove exactly one. Nothing else about a
collection is known to it, which is why the same code prunes a retention task's
dated files and GitHub's workflow artifacts. The operator command
`prune-ledger-days` keeps the same three properties for a ledger on the ledger
door, where a day is a file to delete or a packed file to rebuild without it:
each change is whole, a ceiling bounds a pass, and the report names the day the
next pass starts at. It plans its changes in
[`services/gardener/src/plan-day-removal.ts`](../../services/gardener/src/plan-day-removal.ts)
and makes them in
[`services/gardener/src/apply-day-removal.ts`](../../services/gardener/src/apply-day-removal.ts);
a Gardener pass records itself as
[`services/gardener/src/declare-task-pass.ts`](../../services/gardener/src/declare-task-pass.ts)
declares.

## Why a range is not atomic, whatever it does internally

A range operation has one commit point for many members. Three things follow,
and each one is a cost somebody pays later.

- **It has to collect before it can act.** Every member is held in memory before
  the first is deleted, so a collection of 3,551 members costs 3,551 members of
  memory to delete one. That is a read whose cost grows with what the repository
  has piled up ([CLAUDE.md](../../CLAUDE.md) Guardrail #12).
- **Its rollback is a second write path.** Undoing is code, it runs only when
  something has already gone wrong, and it can fail while it is undoing. It is
  the least-exercised path in the system and it runs at the worst moment.
- **It holds every member hostage to the last one.** A range of 612 that fails
  on the 611th deletes nothing. Re-running repeats 610 deletes that already
  worked, which is how a failing prune becomes a prune nobody runs.

A per-member pass has none of the three. It holds one member, it has no undo
path because it never leaves anything undone, and a failure costs the members it
had not reached yet and nothing more.

## What the word costs, stated plainly

A failed pass is **not** a no-op. Members 1 to N really are gone. An operator
whose pass stopped reads which members went from the record and re-runs from the
resume point.

That is the trade, and it is a trade rather than a free win. What buys it is
that "the tree is exactly as you found it" was never a promise this project
could keep. The `history` job of `.github/workflows/idhazh-gardener.yml` squashes and force-pushes `main` on a
schedule ([CLAUDE.md](../../CLAUDE.md) section 7), so a state file deleted here
stops being recoverable from git history once that prune passes over its range.
A rollback only ever protected one process against one failure, never the data
against being gone - and the thing it did reliably cost was a second write path.

## Design rationale

**The decision, 2026-09-17.** Prune utilities make short atomic deletes rather
than fetching a range and then trying to delete everything in one go, and a
utility that did not was converted. The hand prune of a ledger's days, now
`prune-ledger-days`, was the one that did not.

**What it replaced.** That command collected a whole day range, renamed every
selected file into a scratch directory beside the ledgers, removed the directory
once every rename had worked, and put every file back if a rename failed. It was
correct and it was tested. What it could not do is stop and resume, and it could
not be pointed at a collection with 612 members and no local file system.

**The alternative that was rejected: keep the range shape and add a ceiling.**
That would have bounded the cost without buying resumability - a range that
stops at 50 still has to collect the range first, and its rollback still has to
put 49 files back if the 50th fails. It also leaves two deletion shapes in the
codebase, which is the thing a reusable core exists to prevent.

**What the change cost, named.** One test property was replaced rather than
extended: `test_a_move_that_fails_part_way_leaves_the_tree_as_it_was` asserted
the all-or-nothing rollback, which is exactly the shape per-member deletes
remove. The property that replaced it is held for a ledger on the door by the
test "reports what it did when a write fails part way, exits 1, and the same
command finishes it" in
[`services/gardener/test/prune-ledger-days.test.ts`](../../services/gardener/test/prune-ledger-days.test.ts).

## See also

- [../architecture/publishing/retention.md](../architecture/publishing/retention.md) - what bounds each committed tree, and the named prune over a ledger's days.
- [../how-to/prune-a-collection.md](../how-to/prune-a-collection.md) - the steps for running one.
- [../../CLAUDE.md](../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [config/retention-ages.md](config/retention-ages.md) - where the `prune` knobs live.
