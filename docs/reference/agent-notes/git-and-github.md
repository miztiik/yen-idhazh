# Agent Notes - Git and GitHub

**Last Updated**: 2026-12-24

Checks for agents using Git and GitHub. Follow the
[PR workflow](../../how-to/ship-a-pr.md) and [git rules](../../../CLAUDE.md#7-git-hygiene).

## Worktrees

- Confirm the checkout, branch and changed paths before staging. Do not alter another worker's checkout.
- Before removing a worktree, verify its pull request is merged, its remote branch is gone, and its tree is clean. Keep its branch attached so cleanup can identify it.
- Do not use `git branch --merged` as proof after a squash merge: the original branch tip is not an ancestor of `main`.
- A failed removal can delete tracked files before a locked generated executable stops it. Inspect both `git worktree list --porcelain` and the remaining directory before retrying. Leave the residue when its process cannot safely be stopped; do not force deletion or terminate another task.
- An app archive can remove its Git registration and `.git` file without deleting checkout files. Verify the physical directory separately; preserve residual workspace roots, unmerged refs and evidence rather than force-deleting them.
- **A merge succeeds but cleanup reports `Filename too long`.** The merge and local worktree removal are separate operations. Confirm the pull request's `state` and `mergeCommit` with `gh pr view` before retrying anything. Inspect the remaining worktree and preserve it if cleanup cannot safely finish; a cleanup error is not proof that the merge failed.
- **`gh pr merge --delete-branch` also removes the worktree that holds the merged branch** (seen twice on 2026-10-06 with gh 2.101.0). Afterwards the folder is gone and `git worktree list` does not name it. A later `cd` into that folder fails, and the next command then runs in the shell's own checkout. Copy out anything you need first, and do not chain a `cd` into that worktree after the merge. Run from a folder that is not a git checkout, with `--repo account/name`, the same command merged and deleted the remote branch and left the worktree and its local branch in place (seen twice on 2026-10-05 with gh 2.101.0). Use that form when a worktree must outlive its merge, such as one an app session works in.
- **A deletion can get swept into an unrelated commit.** `git rm` stages a deletion immediately. The tell is that the deleted path appears beside unrelated files in the staged path list. Confirm the file is tracked first, make deletion the final staging action, then inspect the staged paths:
  ```powershell
  git diff --cached --name-only
  ```
- **A commit holds only bare renames after `git add` named a path that no longer exists.** `git add` is all or nothing: one missing pathspec, such as the old name after `git mv`, stages nothing, and the next `git commit` takes only what was staged before. The tell is a stat of `R100` renames with none of your edits. List only the new names, and read the staged set with its status letters before committing:
  ```powershell
  git diff --cached --name-status
  ```

## The shared object store

Every worktree shares one blobless partial clone. Each fetch and each lazy blob download writes a new pack (7 to 109 a day over eleven days in late November 2026), and nothing consolidated them: the only maintenance leftovers were `tmp_pack_*` files from 2026-10-28 and `.keep` files from killed fetches. On 2026-11-29 the store held 2,201 packs and 18.15 GiB for 308,975 unique objects, so the same content was stored dozens of times over.

- **The tell:** `git count-objects -vH` shows hundreds of packs and plain reads are slow. A 5,327-commit `git rev-list --count HEAD` took 12.2 seconds because the multi-pack index covered 6 of 2,199 packs.
- **Fast, harmless fix:** `git multi-pack-index write` indexes every pack in about 18 seconds, and the same walk then took 0.7 seconds. Repeat it when the pack count climbs.
- **The space fix:** `git --no-lazy-fetch gc` from any worktree took the store from 19.05 GiB to 1.23 GiB (2,201 packs to 12) in 51 minutes, and the same walk fell to 0.44 seconds. `git prune --expire=2.weeks.ago` then removed 261 MB of leftover temporary packs. `--no-lazy-fetch` makes a missing blob an error instead of a download of gigabytes.
- **A loaded machine starves `gc`.** Antivirus scanning and the search indexer left the single-threaded `git repack` and `git pack-objects` about 4% of a core. Setting their `PriorityClass` to `High` raised their CPU use 2.4 times and their page-fault rate 7 times, and the repack stage then finished within about ten minutes (seen 2026-11-29).
- **Avoid `git multi-pack-index repack` and `expire` here.** They rewrite packs without keeping the promisor marker that `gc` relies on to tolerate missing blobs. This is reasoned from how Git treats promisor packs, not tested here. Do not use `gc --prune=now` while other sessions run.
- **Branches deleted before a `gc` stay recoverable after it.** The local-only commits move into a cruft pack, and `git cat-file -t <sha>` still reads them (8 of 8 sampled) until a later `gc` drops them under the default two-week expiry. Save each deleted branch's name and commit id first, then restore with `git branch <name> <sha>`.
- **After a history squash,** a local branch cut before it shares no history with `main` and cannot be turned into a pull request. Delete it, or cherry-pick its commits onto a fresh branch from `origin/main`.

## The moving base

- Compare fixed commit ids. Shared worktrees can update `origin/main` between commands.
- Review `git diff --name-only <base>...HEAD` before publishing; a clean checkout does not prove the branch contains only your changes.
- If `main` advances only run output, publish the fixed validated candidate rather than waiting for another data-only merge or missing-blob fetch. Check the actual diff first; reconcile relevant code or contract changes and preserve local work and any in-flight Git operation.
- Resolve conflicts from both changes' intent. Do not take `--ours` or `--theirs` for every file without checking what it discards.
- **A merge of `origin/main` into a branch many run-output commits behind fails unless rename detection is off.** Those commits add and delete thousands of files under `state/`; Git pairs added with deleted files to look for renames, which exceeds the rename limit and, in this blobless clone, fetches blobs one at a time. Run output is never renamed, so switch detection off: `git -c merge.renames=false merge -X no-renames origin/main`. Seen 2026-12-13 on a branch 286 commits behind: the plain merge failed, and this one finished at once with the one real code conflict left to resolve.
- A documentation branch based on a feature branch can retain its old code after that feature is squash-merged. Merge current main, keep its tested code and verify that the final diff changes only the intended documents.
- **A branch stacked on a squash-merged parent reports add/add conflicts on the parent's files.** Main holds the parent as one new commit, so every file the parent added reads as added on both sides, though the content is the same. The tell is an empty diff between the parent's last commit and main for exactly those files; any file that differs is a real conflict to resolve by hand. Then keep the branch's side for the identical ones:
  ```powershell
  git diff <parent-commit> origin/main -- <files>
  git checkout --ours -- <files>
  ```

## Git timestamps and REST replies

REST commit replies normalize timestamps to `Z`; they do not prove the stored
Git author or committer offset. Inspect the actual object:

```text
git show --no-patch --format='%H %aI %cI' <commit>
```

For REST merge or commit creation with implicit dates, pass
`Time-Zone: Etc/UTC` explicitly. An explicit timestamp must itself use UTC.
The [REST timezone rules](https://docs.github.com/en/rest/using-the-rest-api/timezones-and-the-rest-api)
describe request precedence and response normalization.

A stored `+01:00` can denote the same instant as `Z`. This representation does
not justify repairing application timestamps or rewriting history.

## Local Git fixtures

- Address a generated bare repository with `git --git-dir <path>`, not by
  changing into it and relying on discovery. `safe.bareRepository=explicit`
  refuses implicit discovery even when the test created the repository.
  Exercise both `explicit` and `all` with subprocess-scoped settings; do not
  change the machine's Git policy to make a test pass. Apply the explicit
  address to tree comparisons as well as history inspection.

## The `gh` CLI

- Confirm the repository and authenticated account before a write. Never print or export tokens to check an account.
- **A push still uses the wrong account after `GH_TOKEN` is removed.** The tell
  is a 403 naming a different account from `gh auth status`. The app can inject
  URL-specific credential helpers through `GIT_CONFIG_PARAMETERS`; a generic
  helper does not replace them. After confirming the keyring account has access,
  use a fresh shell for this push only; leave global credentials unchanged.
  A push refused for a missing `workflow` scope (seen 2026-10-04), not a 403, is the same credential fault; the reset below fixes it.
  ```powershell
  if (Test-Path Env:GH_TOKEN) { Remove-Item Env:GH_TOKEN }
  if (Test-Path Env:GIT_CONFIG_PARAMETERS) { Remove-Item Env:GIT_CONFIG_PARAMETERS }
  git -c credential.helper= -c credential.helper='!gh auth git-credential' push
  ```
- After an interrupted push or merge, verify remote state before retrying: `git ls-remote` for a branch; `gh pr view <number> --repo <account/repo> --json state,mergeCommit` for a pull request.
- Treat `UNKNOWN` and missing checks as unresolved, not success. Check mergeability and workflow triggers before waiting.
- When the user changes a merge precondition, update the pending command before executing it. Record the authorized exception without extending it, retain the other checks, and use `--match-head-commit` to bind the merge to the verified head.

**A push returns 403 after adding the correct helper, but Git used an earlier helper.**
`git -c credential.helper=...` appends to the existing helper list.
The tell is that `gh api user --jq '.login'` names the intended account while
the push error names another, and `git config --get-all credential.helper`
lists an earlier helper. Clear the list for this command before adding `gh`:
```powershell
if (Test-Path Env:GH_TOKEN) { Remove-Item Env:GH_TOKEN }
if (Test-Path Env:GITHUB_TOKEN) { Remove-Item Env:GITHUB_TOKEN }
git -c credential.helper= -c credential.helper='!gh auth git-credential' push
```
Confirm the keyring account first; do not change shared global authentication.

**The first push of a new branch from a blobless clone stalls for minutes or ends with `remote: unable to write ... pack`; the branch is fine, the thin pack is what is slow.**
A push sends a thin pack by default, which computes deltas against blobs the remote
already holds. A blobless clone does not hold them (`git config --get
remote.origin.partialclonefilter` prints `blob:none`), so Git fetches them lazily during
the push. The tell is a push that prints nothing for minutes and then the remote's
`unable to write` line (seen 2026-11-18 and 2026-11-19: one first push took about 13
minutes before it was refused, and two others were dropped after about 4). Fetch first,
then push a self-contained pack, with the credential reset above; the same branches then
landed in 96 seconds and in about 2 minutes, and a two-commit docs branch in 17 seconds
after the fetch (2026-11-19):
```powershell
git fetch origin
git -c credential.helper= -c credential.helper='!gh auth git-credential' push --no-thin -u origin <branch>
```

## Reading a run

- Match checks to the candidate commit and inspect individual jobs. Skipped jobs are not passes, even when the run summary is green.
- Check job status, log availability and verbosity before treating missing output as proof that something did not run.
- **`gh run view --log` can silently cut off a large log.** Read the full log
  of one job from its logs endpoint; `gh` fills `{owner}` and `{repo}` itself:
  ```powershell
  gh api --allow-escape-sequences 'repos/{owner}/{repo}/actions/jobs/<jobId>/logs'
  ```
- `gh run view --job <job-id> --log-failed` can refuse a completed job while
  sibling jobs still run. Confirm completion through the jobs API, then retrieve
  that job's log through its logs endpoint. Strip terminal-control sequences
  before displaying the downloaded log.
- **Historical Python Digest runs may end in a bare exception type and
  frames such as `idhazh.stages.assemble:301`.** The Python crash printer
  intentionally omits the message and source line. Read the frame at the
  run's `headSha` and use the dependency version from that job's Install step
  when reproducing it.
- **For current Digest publication, read the native Publisher diagnostics in
  the `assemble` job.** The `digest_publish_failed` event gives the refusal
  code. For a failed gate, the forwarded diagnostics name the failing step
  and exit code, not raw subprocess output
  ([Publisher API](../api-routing.md#current-digest-publisher-family)).
- **A CI job fails on files the change did not touch, and a fix stays red after its own cause is gone; both come from tools released since the last green run.** CI installs the newest `mypy`, `ruff`, `pytest` and the rest that `pyproject.toml` allows, so one commit can pass one day and fail the next, and two releases can break two steps. The tell: the errors name untouched files, and the failing job's `Successfully installed` line differs from the last green job's in some package. Diff the two lines, and remember a step that fails hides every step after it (pytest never ran behind a failing mypy):
  ```powershell
  gh api repos/<account/repo>/actions/jobs/<job-id>/logs --allow-escape-sequences | Select-String 'Successfully installed'
  ```
- A GitHub Actions re-run keeps the original commit and ref. Start a new run on the target branch to verify a merged fix, then check its `headSha`. Passing PR checks alone do not verify the next production run.
- **One CI run of the browser step reads as a speed change; it is noise.** On
  2026-10-03, three `ubuntu-latest` runs of nearly the same suite (1,425 to
  1,445 tests) took 5.0, 6.4 and 7.5 minutes. So one reading cannot show a
  change smaller than about 2.5 minutes. Judge a cut by what it removed - tests,
  page loads, fixed waits - or by paired runs on one commit.
- An active writer can publish removed files from its old checkout after a merge. Check the retired paths after that run completes. Permission to merge during a run does not authorize cancelling it.

## See also

- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - required checks.
- [../documentation-structure.md](../documentation-structure.md) - keep current rules and reasons, not incident records or developer-machine configuration.
- [../agent-notes.md](../agent-notes.md) - related command checks.
