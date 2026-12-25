# Agent Notes - Shell and Tools

**Last Updated**: 2026-12-25

Checks before trusting command output or an editor operation. Keep instructions portable; omit machine configuration and session transcripts.

## PowerShell

- Confirm the working directory before running a command. Stop if changing directories fails; do not continue in the previous checkout.
- Quote paths and use `-LiteralPath` when a path can contain wildcard characters. Pass absolute paths to .NET file APIs, which do not follow PowerShell's location.
- Verify that a native command exists, then capture its exit code immediately. For `Start-Process`, read the returned process's `ExitCode`; `$LASTEXITCODE` belongs to the last directly invoked native command.
- Keep diagnostic output out of a function's returned value. Wrap pipeline results in `@(...)` when they must remain a collection with zero or one member.
- Quote shell-sensitive arguments as complete values. Do not assume native programs receive PowerShell arrays, globs or revision expressions unchanged.

## The terminal tool itself

- Use the command's completion status. An empty log proves neither success nor failure; before retrying, check whether the first command is still active.
- Keep output paths unique per run. Wait for commands you started and read their results; do not leave an unattended check running after reporting completion.
- Never queue a destructive command against files another task uses. An interrupted command may have completed some work; inspect its result before repeating it.
- In a shared terminal, start each command with a unique tag and an explicit working directory. A returned transcript can include older commands; match the tag, exit status and output file before using it as evidence.
- If a long pasted command has no confirmed result, inspect its effects first. Put a still-needed sequence in a script and invoke it with a short command; do not paste the same writes again on the assumption that none ran.
- For a non-interactive `gh` watch, redirect output to a unique file. An alternate-screen display alone gives no usable job result; verify the final job states before reporting success.
- Keep printed output short: write a long result to a file and read the file. A terminal that replays its old scrollback can return thousands of lines and stall the session.
- For cross-plan dependencies, pass each needed document as `--plan TODO/<file>.md` to `python backend/utilities/plan_status.py --no-gh`. The named set supplies both the dependency index and the report. A dependency in an unnamed plan appears missing. Omit `--no-gh` when remote pull-request checks are needed.

## The editor's own file and search tools

- Verify which checkout a search or edit tool targets. For a worktree outside the open workspace, use explicit paths or a search rooted in that worktree.
- Confirm a claimed absence with a direct search or file read before deleting or redoing work. When tool results disagree, check the current file bytes and Git diff.
- Edit one file sequentially. Create an input before starting its reader, inspect structural diffs, and check for unintended files after a move.
- In a worktree outside the open workspace, the file reader can return a copy from before the last edit. Read such a file through the terminal before an edit depends on its text.
- **A new file reads as LF text and is CRLF on disk.** On 2026-10-04, on a Windows machine, the agent's file-creation tools wrote Windows line endings into new files. Git normalises only at `git add`, too late for a test that reads the working file. Check the bytes and convert before the first test:
  ```powershell
  python -c "import sys;p=sys.argv[1];b=open(p,'rb').read();print(b.count(b'\r\n'));open(p,'wb').write(b.replace(b'\r\n',b'\n'))" <path>
  ```

## Bun local file dependencies

**A current source export can read as missing from its installed file dependency.**
Bun 1.3.13 on Windows can retain copied package files: an edited index is visible
but a new exported file is absent. Refresh with the frozen install's `--force
--linker=isolated`; do not change source types or lockfiles to match the stale copy.
A source-binding oracle also checks the resolved path, not only matching bytes.
If the install still resolves a copied package, bind only the confirmed local
junction to the manifest's exact `file:` target and verify `realpath` again.
Never remove its target, edit package sources, or change shared package settings.

**A first frozen install of a package with `file:` dependencies can fail with `EPERM: failed copying files from cache to destination` (seen 2026-12-18, Bun 1.3.13, Windows).**
The registry dependencies install, the exit code is 1 and the dependency's directory under `node_modules/@idhazh/` is left empty. The same frozen install with `--force --linker=isolated` succeeds; run `git status` after it, because a lockfile it rewrote is not a result to keep. If the `EPERM` comes back, delete that package's `node_modules` and run `bun install --frozen-lockfile --linker=isolated --backend=copyfile --cwd <dir>` (seen 2026-12-24, Bun 1.3.13, Windows).

**`bun run --cwd services/feed-ingest-plan check` prints hundreds of `Cannot find module` errors after the planner's own install finished (seen 2026-12-19, Bun 1.3.13, Windows, a fresh worktree).**
The check compiles the source of every package the planner links, and each resolves `zod` and its own imports from its own `node_modules`, which the planner's install does not create. With only the planner installed by `--frozen-lockfile --force --linker=isolated` the check printed 683 errors, 189 of them `Cannot find module` (104 for `zod`); a plain frozen install printed 1,695, because its `file:` copies failed first. The tell: the first error paths start with `../`, not `src/`. Install the planner and the eight packages it reaches the same way, then check again (it passed with no output in 244 s):
```powershell
'services/feed-ingest-plan','packages/common-contracts','packages/data-delivery','packages/ledger-file-writer','services/serve-pipeline-apis','services/host-fingerprints','services/task-performance','services/host-probes','services/summary-generator' | ForEach-Object { bun install --frozen-lockfile --force --linker=isolated --cwd $_ }
```
`services/host-fingerprints` exited 1 on both of its installs (`EEXIST: File exists: failed to link package @idhazh/common-contracts`) with every package installed and the check passing, so judge by the check and not by that exit code.

## Bun request bodies

**A request refused for its `Content-Length` can hang on Windows, and its listener then cannot stop (seen 2026-12-14, Bun 1.3.13; not tried on Linux).**
`readOperatorCommand` awaits `request.body.cancel()` before it throws its 413. On a request that `createApiApp` has re-wrapped, that promise never settles, so no response is sent and `server.stop()` waits on it.
The tell: a test that posts a body over a handler's bound through a real listener runs until its timeout. Check that refusal in process instead: `createMachineApp(...).fetch(new Request(...))`.

## Bun test listeners

**`server.stop(true)` waits for a handler that never settles, even after its client has gone (seen 2026-12-15, Bun 1.3.13, Windows; not tried on Linux).**
A test listener whose handler awaits a promise nothing resolves leaves `stop(true)` pending, so the file hangs after its assertions have run.
The tell: the client side has already failed or timed out, and the test then reports nothing until its own timeout. Hold the handler on a promise the test owns and settle it before `stop(true)`; stopping then takes no time. `services/content-similarity-judge/test/request-cluster-draw.test.ts` does this.

## Bun piped stdin

**On Linux, a child that reads piped stdin between heavy work can get a false end of file (seen 2026-12-23, Bun 1.3.13; not seen on Windows).**
It came right after a later line, with the pipe unchanged: `process.stdin` with `readline` then exited mid-input, and `Bun.stdin.stream()` hung. A small echo probe with delays did not reproduce it.
The tell: the child stops early with nothing on stderr. Give such a harness its input as a file instead. A listener that reads one startup line and then waits for end of file has not shown it.

**A parent reading a child's stderr stream can get the same false end of file (seen 2026-12-25, Bun 1.3.13 on a runner).**
The Gardener stopped receiving its measurement server's lines after the first one while it read its config files, and the server's later writes still succeeded. Bun 1.3.14 delivered them all ([release notes](https://bun.com/blog/bun-v1.3.14): concurrent streams could close each other). The shared supervisor therefore reads a child's diagnostics from a file.

## Nested subagents

- Check the [host's delegation requirements](https://code.visualstudio.com/docs/agents/run/subagents#_nested-subagents) before relying on nested calls. Verify required tools are available; report a blocked consultation to the coordinating agent.
- Give a long review subagent a tool-call budget and a findings file it rewrites as it works. Its report exists only in its final message, so an interrupted turn loses everything it found.

## The Python environment

- Use an interpreter supported by the project's declared version range. Verify imports and package paths in the intended checkout before running checks.
- Isolate environment changes to the task. Do not rebuild or change a shared environment while another task uses it.
- A `.venv` copied from another worktree keeps an editable install of the project that points at that other worktree, so `import idhazh` fails once that worktree is removed. Run `pip install --no-deps -e .` with the copied environment's Python, from the new worktree's root, to point it at the new worktree (plan 62's row L18, 2026-10-07).
- **A successful install with an extra does not validate the base install.** An
  extra can keep a shared package on an older version than the base environment.
  If the same commit works in one job and fails in another, compare the installed
  versions before blaming the shared code:
  ```powershell
  gh run view <run-id> --job <job-id> --log | Select-String '<package>-[0-9]'
  ```

## Downloads

- Pin the source revision and verify downloaded bytes against the published file checksum. Do not treat an HTTP ETag as a SHA-256 checksum.

## See also

- [../../how-to/run-the-gates.md](../../how-to/run-the-gates.md) - supported setup and commands.
- [git-and-github.md](git-and-github.md) - repository operations.
- [../agent-notes.md](../agent-notes.md) - related command checks.
