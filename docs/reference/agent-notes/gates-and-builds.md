# Agent Notes - Gates and Builds

**Last Updated**: 2026-12-22

Checks before trusting a test or build result. Commands belong in [run-the-gates.md](../../how-to/run-the-gates.md).

## Gate commands

- Inspect `npm --prefix frontend run test:changed -- --list`, then run the selected checks. Keep full-suite checks in CI unless local full coverage is needed.
- A build-independent logic group can still contain slow integration cases. Repair a known failure with named affected specs, not another full logic run. Overlapping selections are not additive test counts.
- Read the first failure and which later checks did not run. A missing tool, interrupted process, cached failure or skipped test is not a pass.
- Inspect an existing run before starting another. Use the launcher's `--status`; use `--fresh` only when an unchanged run must be repeated.
- `node scripts/build-state.ts --complete` took 112.5 s on the shared Windows machine on 2026-10-03, so wait for it rather than calling it hung.
- **A build or `test:changed` stops with `Build inputs changed during compilation; the output was not certified. Build again.`; the build is fine, the checkout changed while it ran (seen 2026-11-19).**
  The build fingerprints the checkout when it starts and again when it ends: the
  committed tree, the diff of every tracked file against `HEAD`, and every untracked
  file that is not ignored. Documentation, tests and plans count as much as source,
  and so does a new scratch file. The message names no file; the tell is `git status`
  showing a change you made after the build began. Leave the checkout alone until the
  build ends, then build once more. The mechanism is in
  [run-the-gates.md](../../how-to/run-the-gates.md), and the same message from a copy of
  an older commit with no `.gitignore` has a different cause, described there.
- A fresh worktree has no `.venv` and no `frontend/node_modules`, and setting both up is the slowest step: on 2026-10-07, on the shared Windows machine, `npm ci` took 513 s and `pip install -e ".[dev]"` took 1,583 s after one package-feed timeout and a retry (plan 62's row L19), and 114 s and 991 s in another worktree the same day. Start both before the first check needs them, and wait rather than calling either hung.
- **`test:changed` stops with "The selected Python executable does not exist" in a worktree with no `.venv`, though `python` runs.** With no `.venv` the launcher falls back to the bare word `python`, hands it on as `IDHAZH_PYTHON`, and its second pass after the test-slot wait checks that word as a file path. The tell: the selection prints twice before the error. Name the full path first (seen 2026-10-08): `$env:IDHAZH_PYTHON = (Get-Command python).Source`.
- **`bun install --frozen-lockfile` fails with `EPERM: failed copying files from cache` for a `file:` dependency that points at a sibling package (seen 2026-10-26, Bun 1.3.13, Windows).** The registry packages install; the sibling does not, and the Bun-backed backend tests then stop with `Cannot find module '@idhazh/common-contracts'`. The first remedy is `--force --linker=isolated` ([shell-and-tools.md](shell-and-tools.md#bun-local-file-dependencies), 2026-12-18); when that still leaves a copy, link each sibling by hand: `New-Item -ItemType Junction -Path <consumer>\node_modules\@idhazh\<name> -Target packages\<name>`, and repeat for each package that imports another one (`packages/ledger-file-writer` needs `common-contracts` too). Its imports also resolve from that sibling's `node_modules`; junction the sibling's declared runtime dependencies there from the installed service modules. The compaction test needs `apache-arrow`, `parquet-wasm` and `zod` for `packages/ledger-file-writer`, plus `zod` for `packages/common-contracts` and `services/host-probes` (seen 2026-10-27). The `node_modules` folders are Git-ignored.
- **An unexpected TypeScript error can reflect conflicting installed declarations.**
  For `TS2367` in unchanged code, inspect that compiler's `--traceResolution`
  and `--listFiles` output for `@types/node` conflicts; another package's
  output is not proof. Correct an established dependency-layout conflict
  using the [existing preparation procedure](../../how-to/run-the-gates.md#independent-typescript-packages-and-services)
  before editing source or changing manifest/lock files. A frozen hoisted
  install and existing ignored sibling junctions are possible remedies,
  not a rule against isolated installs. Re-run the original check and inspect
  the compiler's exit code, not a later filter's.
- **Planner Bun checks use the service's declared timeout, not a longer local override.** Inspect the shared selection, then use the named native commands in [run-the-gates.md](../../how-to/run-the-gates.md#independent-typescript-packages-and-services). Keep each existing process deadline. A timed-out case is incomplete evidence: identify its repeated work or distinct boundary failure instead of adding a timeout, retry, sleep or skip.
- **`pip install -e ".[dev]"` stops because it cannot fetch `hatchling` from the package feed; the project is fine, and the same install can pass on the next try.**
  `hatchling` is the build backend `pyproject.toml` names, and an editable
  install fetches it first, under `Installing build dependencies`, before it
  collects any of the project's own packages. On 2026-10-08, on the shared
  Windows machine, this happened in two worktrees. The tell is the failure
  under that step, before any `Collecting` line. Run the same install again
  first: once a retry worked, and only a finished install covers every gate,
  ruff, mypy and pytest included. If it still fails,
  `backend/utilities/doc_load.py` and `backend/utilities/plan_status.py` need
  no install: they import only the standard library and `backend/utilities/`,
  so any supported Python runs them with `PYTHONPATH` set to `backend`. That
  covers those utilities, and nothing that imports a third-party package. It
  also helps with a `.venv` copied from another worktree: the copy's editable
  install still points `idhazh` at the other worktree's code, and `PYTHONPATH`
  comes first, so `idhazh` resolves to this worktree:
  ```powershell
  .\.venv\Scripts\python.exe -m pip install -e ".[dev]"
  $env:PYTHONPATH = 'backend'
  python backend/utilities/plan_status.py --plan TODO/<plan>.md
  Remove-Item Env:PYTHONPATH
  ```
- **`pip install -e ".[dev]"` ends with exit code 3221225477 in build isolation; the project is fine, the isolated build environment crashed.**
  That code is the Windows access violation `0xC0000005`. Seen 2026-11-18 on Python
  3.14.10. The tell is that code, where the entry above shows a feed error. Install the
  build backend into the environment yourself and skip the isolated one:
  ```powershell
  .\.venv\Scripts\python.exe -m pip install hatchling editables
  .\.venv\Scripts\python.exe -m pip install --no-build-isolation -e ".[dev]"
  ```
  Both steps passed on 2026-11-19 in a fresh environment (Python 3.14.10, `--no-deps`,
  24 s) and `idhazh` imported from the worktree. A plain isolated install of the
  project passed that day too, so the crash does not recur on every run.
- **`pytest -m contract -q` ends on a `FAILED` line with no count after it, which reads as a run that stopped; it finished, and the extra `-q` hid the count.**
  `addopts` in `pyproject.toml` already carries `-q`, so one more is `-qq`, and
  pytest 9.1.1 then drops the `N passed, M failed` line (2026-10-06). The tell
  is the short test summary as the last output, with nothing after it. Leave
  `-q` off:
  ```powershell
  .\.venv\Scripts\python.exe -m pytest -m contract
  ```
- **`pytest backend/tests/test_search_encoder_client.py` errors with `the environment variable is longer than 32767 characters` on one case, which reads as a broken environment; it is the case's own name (seen 2026-12-19, Windows, Python 3.14.11, pytest 9.0.2).**
  `test_one_skipped_text_fails_the_whole_request` takes a 65,537-character string
  as a parameter, so its node ID is 65,644 characters. pytest copies the ID into
  `PYTEST_CURRENT_TEST`, and Windows caps an environment variable at 32,767. It is
  the only ID past 32,000 among the 6,091 collected, and Linux has no such cap, so
  CI never sees it. The tell is `ERROR at setup` and `ERROR at teardown` ending at
  `os.environ[var_name] = value` in `_pytest/runner.py`. The ID cannot be typed on a
  command line either, so `--deselect` cannot name it; select around it by keyword:
  ```powershell
  .\.venv\Scripts\python.exe -m pytest backend/tests/test_search_encoder_client.py -k "not test_one_skipped_text_fails_the_whole_request"
  ```

## Running the gates

- **A Python-step failure in the `gates` job also hides the TypeScript step behind it, and its own cause can be an uninstalled package.** The Python step installs only some Bun packages (the install steps in `ci.yml` name them). A `services/digest-worker` source file that imports `services/digest-publisher` source then fails a `bun -e` binding test with `Cannot find module` from the publisher file, while the TypeScript step reads as skipped rather than passed. The tell is the module path in the error: it names the package that was not installed. Add that package to the install step, then expect the TypeScript step to run for the first time:
  ```powershell
  gh api repos/<account/repo>/actions/runs/<run-id>/jobs --jq '.jobs[].steps[] | "\(.conclusion) \(.name)"'
  ```
- **Windows prints the correct rows, but that does not prove a clean exit on Linux.**
  Windows does not run an engine thread's shutdown cleanup in the same way; Linux
  with Python 3.12 can abort, and Python 3.14 can hang. Run
  `backend/tests/ledger/test_engine_threads.py` on `ubuntu-latest` with Python
  3.12 to compare thread counts around each engine call.
- **A Python test that starts `bun -e` can stall at its fixture with the Bun child alive and idle (seen 2026-12-22, Bun 1.3.13, a saturated Windows machine).** `pytest -n 0` over `backend/tests/gardener/tasks/test_compaction_planner_siblings.py` stopped after 31 tests and sat for 28 minutes while its one `bun -e` child used 4 CPU seconds; the same two planner test files then passed in 420 s (42 tests). The tell is a child whose CPU seconds do not move (`Get-CimInstance Win32_Process`, filtered on the pytest process id). Stop pytest by its process id, run the tests it did not reach, and say so; do not raise a timeout.
- Confirm the interpreter and imported package belong to the intended environment and checkout. Use the documented `IDHAZH_PYTHON` setting for frontend commands that invoke Python.
- **A tokenizer advisory can print a closed-stream traceback without refusing
  the input.** Quiet resource imports can leave a retained logger using a closed
  devnull sink. In a fresh process, source offsets and explicit-window planning
  can emit it; token counting with `verbose=False` does not. Inspect the actual
  result separately from stderr. Do not change truncation or token allowances
  to hide the diagnostic; its structural repair is
  [known-defects execution row 76](../../../TODO/20260823-known-defects-plan.md).
- Keep inputs unchanged during a check. If a test dirties tracked files, fix its output location rather than bypassing the input check.
- Drive migrations and failure states with bounded fixtures. Confirm the fixture reaches the behavior under test; do not skip an assertion because its required control or data is absent.
- A generic file-format test needs a real fixture of that format, not a ledger chosen only because it currently uses it. After a ledger migrates, keep old-format reader coverage explicit and test its current writer through the native persistence API.
- Before moving a document or changing a table, check for tests and tools that read it. Repair those inputs as well as Markdown links.
- **Cell-text checks pass, but a Markdown report renders as prose.**
  A header and delimiter with different column counts can preserve every
  expected cell substring without producing a table. Render actual adapter
  output with `Bun.markdown.html` and check table, header and data-cell
  structure, plus escaping, as the existing
  [report check](../../../services/feed-ingest-plan/test/feed-ingest-plan-outputs.test.ts)
  does. Text matches alone do not prove rendering.
- Adding a persisted contract or retiring a task changes named test inputs too. Update the explicit fixture-path list, task declaration and module lists, and transitive-import lists beside the implementation. A committed fixture that the named fixture list omits is still untested.
- Generated test payloads are contract writers too. Build valid controls through the native model with its authoritative version and renderer stamps; then make one deliberate invalid change per refusal case. Check the changed helper with mypy as well as pytest.
- **A refusal test that catches `(IntegrityError, ValueError)` passes on any `ValueError`, pydantic's `ValidationError` included; it pins nothing.**
  `IntegrityError` subclasses `ValueError`, so the tuple is no narrower than
  `ValueError` alone. A "corrupt payload" recovery case stayed green on an
  accidental `ValidationError` (seen 2026-11-18). The tell is a case that still
  passes after the check it names is switched off. Give the refusal a typed
  reason and assert that, never the message text:
  ```python
  with pytest.raises(RecoveryRefusalError) as caught:
      worker_files(selected, archives)
  assert caught.value.reason is RefusalReason.WORKER_PAYLOAD_INVALID
  ```
- **A ZIP test for a backslash in an entry name never reaches the backslash check on Windows.**
  `zipfile` rewrites the OS separator to `/` both when it writes a name and when
  it reads one, so `folder\escape` reaches the code as `folder/escape` and the
  slash check refuses it first (seen 2026-11-18, Python 3.14). The tell is the
  case passing with the backslash clause removed. Keep the case, which must
  refuse on both systems; only Linux, so CI, proves the clause.
- Standalone server-rendered and browser component mounts need the settings normal pages provide. Supply canonical config through shared test helpers and complete chart props; do not hide missing context with a production fallback. For formatting expectations, keep counts, divisors and clocks independent, deriving only the displayed string from the approved formatter.
- Check platform-specific Python APIs with mypy's CI target platform. Guard Windows-only code directly with `sys.platform == "win32"`; an intermediate boolean can prevent the checker from excluding that branch on Linux. Include the shared fixture module when checking a test file in isolation.
- A passing race test must reproduce the production changes: file additions and deletions, changing content-addressed paths, and competing push timing. A stable-path fixture or a test that retains superseded nodes does not prove a content-addressed replacement retry works.
- Before and after splitting tests, compare the collected test cases, allowing only the intended module-path changes. A passing remainder does not prove that no tests were lost.
- For a structural contract move, compare its on-demand schema before and after, then run import and type checks. Preserve class docstrings: Pydantic includes them in schema descriptions.
- Use the complete project build command. For byte comparisons, use one fixed `BUILD_VERSION` across both builds so generated identifiers do not change. Never measure output from a failed build.
- Compare CI's actual candidate and failure with your local tree before attributing a regression. A conflict-free merge does not prove that the combined changes work.
- **A compaction test or profile reads as a code regression; it is a slow
  Windows machine.** On a shared Windows box, every small-file open or atomic
  rename the compaction code performs can cost around 30 ms, almost
  certainly from antivirus scanning the worktree and the system temp folder.
  The same profile on a stock GitHub `ubuntu-latest` runner took the same
  file operations well under a millisecond each - see "Where the remaining
  time goes" in
  [what-a-compaction-pass-costs.md](../benchmarks/what-a-compaction-pass-costs.md).
  Before suspecting the code, compare against that Linux reading. Excluding
  the worktree and temp folders from the Windows antivirus scanner is the
  person's own machine choice; an agent does not change machine settings to
  fix this.

- **The partial-assembly recovery test fails with `preparation-failure` and
  `timed out after 0.1 seconds`; recovery is fine, the box was slow.**
  `test_real_partial_assembly_and_delivery_keep_source_and_writer_separate`
  restores, assembles and lands once to check both identities on the remote.
  The publisher still uses `deadline_seconds.default` in `config/push-retry.json`
  (300 s). On 2026-11-17, on a loaded Windows 11
  developer box, one run, that test took 333 s and the budget ran out with
  0.11 s left. The tell is `Status.PREPARATION_FAILURE` carrying a
  `TimeoutExpired` from a `git` command, not a failed assertion about content.
  Run it alone on a quiet box, or judge it by CI; do not raise the deadline.
  ```powershell
  python -m pytest -n 0 backend/tests/workflows/test_digest_recovery.py -k real_partial
  ```

- **A test that lands a day built from the planner's file fails with
  `rebuilt digest failed publication consistency checks` and `staging exited 1`;
  the day is fine, the fixture checkout has no day projector.** Such a day
  carries section labels, so `check-publication` projects it by running
  `bun run --no-install scripts/stage-publication.mjs --project-day` from the
  checkout's own `frontend/`. A fixture repository has no such script. Copy the
  four named projector files into it and commit them, as `copy_projector` in
  `test_digest_recovery.py` does; the projector imports nothing else when it
  runs. The tell is `cannot be projected for serving: staging exited 1` in the
  captured log.

- **A test that reads source text stays green when production code is edited
  in memory; it checks text, not behaviour.** To prove a test removable, apply
  the production edit it is named for in memory (rewrite the module's source
  and re-execute it into the module) and see whether the test fails.
  `inspect.getsource` reads the file through `linecache`, so the code that
  runs changes and the text the test reads does not. The tell is the same edit
  leaving the test green until the edited text is registered under the
  module's file name. Edit a Pydantic field default in place and rebuild the
  model: re-executing a contract module rebuilds its classes.
  ```python
  linecache.cache[module.__file__] = (len(edited), None, edited.splitlines(True), module.__file__)
  ```

- **A logic spec fails with `ERR_MODULE_NOT_FOUND` in a fresh worktree; the
  spec is fine, the worktree has no `node_modules`.** `npx playwright` then
  loads a cached global copy that cannot import the config. The tell is an
  `npm-cache\_npx` path in the stack. The logic group needs no build, so link
  a sibling checkout's install with the same lockfile instead of running
  `npm ci`. A junction needs an absolute target. Remove it with `rmdir`:
  `Remove-Item -Recurse` follows the link and deletes the sibling's install.
  ```powershell
  New-Item -ItemType Junction -Path frontend\node_modules -Target (Resolve-Path <sibling>\frontend\node_modules).Path
  cmd /c rmdir frontend\node_modules
  ```

- **A build through a linked `node_modules` fails on a missing package; the
  code is fine, the linked install changed under you.** Its maintainer can run
  `npm ci` or switch branches while you use it. On 2026-10-07, on this Windows
  machine with Node 24.12.0, vite failed with `Rollup failed to resolve import
  "@duckdb/duckdb-wasm"` after two builds through the same link had passed.
  The tell is that package missing from the sibling's folder. Remove the link,
  run your own `npm ci` (134 s in one run here), then build again:
  ```powershell
  cmd /c rmdir frontend\node_modules
  npm --prefix frontend ci
  ```

- **A logic spec that renders a component fails with `Cannot find package '$lib'` on its first run in a fresh worktree or a copy of a commit, then passes; the spec is fine, `.svelte-kit/` did not exist yet.**
  `frontend/tsconfig.json` takes `$lib` from `.svelte-kit/tsconfig.json`, which
  `npm ci` does not write. Playwright reads the paths when it starts; the run's
  own `vitePreprocess` writes the file after that (2026-10-06, Node 24.12.0:
  `console-data-explorer-shape.spec.ts` 1 failed and 7 did not run, then 25
  passed). The tell is a `.svelte-kit` folder created during the failed run.
  Write it first, from `frontend/`, where the Svelte config is:
  ```powershell
  npx svelte-kit sync
  ```

- **An older index-ceiling check fails locally while CI passes; it used a
  different compressor from the deployment gate.** Windows Python can use
  zlib-ng rather than the gate's Node zlib. The current `test_page_ceilings`
  helper uses Node gzip, matching `bundle-gate.mjs`, without raising ceilings
  or reducing the required margin. A check on an older commit may still differ;
  compare its generated index with the deployment gate's compressor first.

- **A logic spec that writes Parquet prints `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`, which reads as a crash; its tests passed.**
  On 2026-10-05, on Windows with Node 24.12.0 and DuckDB-Wasm 1.33.1-dev57.0,
  a Playwright worker that had written files with `COPY ... TO` printed this
  libuv line while it shut down, after every result was reported, and the run
  still ended `N passed` with exit 0. The door specs, which only read, print
  nothing. The tell is the line arriving between results or at a worker
  restart, never inside a test. Read the summary and the exit code:
  ```powershell
  node node_modules/@playwright/test/cli.js test --config playwright.logic.config.ts tests/ledger-lifecycle.spec.ts; "exit $LASTEXITCODE"
  ```

- **`test:changed` stops with `The selected Python executable does not exist.` in a worktree with no `.venv`; the Python is there, and the launcher refused the name it chose itself.**
  With no `.venv`, `frontend/scripts/run-checks.ts` falls back to the bare
  name `python` and hands that name to the run inside its lock as
  `IDHAZH_PYTHON`, which that run refuses because no file has that path
  ([defect 62](../../../TODO/20260823-known-defects-plan.md)). Plan 62's row
  L20 met it on 2026-10-07. The tell is the message right after
  `[checks] waiting for the test slot` and a second copy of the selection.
  Set up `.venv` as
  [run-the-gates.md](../../how-to/run-the-gates.md#set-up-the-backend-environment)
  says, or hand the launcher a full path:
  ```powershell
  $env:IDHAZH_PYTHON = (Get-Command python).Source
  ```

- **A copied `bundle-gate.mjs` fails with a `SyntaxError` on an `import`; the
  script is fine, it has no `package.json` beside it.**
  `frontend/package.json` sets `"type": "module"`, which is what tells Node to
  read `frontend/asset-base.js` as an ES module. Copy `bundle-gate.mjs` alone
  into a bare folder and Node falls back to CommonJS, where `import` is a
  syntax error. Plan 62's row L24 met it on 2026-10-07. The tell is the error
  naming the `import` line itself, not a missing module. Copy the commit's
  `frontend/package.json` beside the script, or run it from a full checkout
  of `frontend/`:
  ```powershell
  Copy-Item frontend\package.json <bare-folder>\package.json
  ```

- **A spec run in a copy of the base commit stops with `Cannot find package '$lib'`,
  which reads as a missing package; the copy has no SvelteKit paths.**
  `git archive` leaves out the ignored `frontend/.svelte-kit/`, whose `tsconfig.json`
  maps `$lib`, so every `$lib` import the spec reaches fails as it loads. A canary
  build in the copy writes the folder itself; a spec run with no build does not.
  Plan 62's row L31 met it on 2026-10-07 (Windows, Node 24.12.0). The tell is the
  error naming a file under `frontend/src/`. Write the folder in the copy's
  `frontend` before the run:
  ```powershell
  node node_modules/@sveltejs/kit/svelte-kit.js sync
  ```

- **A console spec fails on old data on Windows; the spec is right, `frontend/test-results/` is stale.**
  `packedPipelines` writes fixed paths there and never clears them. DuckDB's
  `COPY` writes a temp file first when the target exists; on Windows that left a
  `tmp_*.parquet` beside the old file and the spec read the old one-row day
  (seen 2026-11-17). The tell: a clean checkout of the same commit passes.
  Delete the folder, then re-run:
  ```powershell
  Remove-Item -Recurse -Force frontend\test-results
  ```

## Two heavy gates on one box

- **The unlocked gate control reports a missing interval, not a failed child.**
  On Windows with Python 3.14.2 on 2026-10-07,
  `test_ci_runs_the_gate_unlocked_and_the_same_workers_then_overlap` failed in
  the full suite and in an isolated retry. All children exited successfully,
  but their shared append file lacked an interval. A recorder race is a
  suspect, not a proven production lock failure. Do not weaken the assertion;
  compare separate per-worker records before changing the lock implementation.
- Let `test:changed` acquire its own lock. Do not wrap it in the same lock, bypass coordination, launch duplicate checks, or stop another worker's run.
- Reproduce a timing failure in isolation before changing code. Do not raise a timeout or weaken an assertion merely to obtain a pass.
- **A Playwright run sits still after its last result, or between `--repeat-each` repeats, then ends exit 1 with every test passed; it is Playwright waiting for a worker to exit, then killing it.**
  The wait is `PWTEST_CHILD_PROCESS_TIMEOUT`, 5 minutes by default. On
  2026-10-06, on Windows with Node 24.12.0 and Playwright 1.62.1, workers of
  one `ledger-ranges.spec.ts` test outlived it 1 time in 2; with it at 20
  seconds, 16 times in 30 and then 4 in 30. It is not only a `--repeat-each`
  effect: on 2026-10-07 a single run of one spec, from a config with no
  `webServer`, stalled the full 5 minutes (plan 62's row L19), and 11 console
  specs run directly with `--no-deps` ended 179 passed and 0 failed, exit 1,
  when their last worker was killed (row L27). Only the worker and its esbuild
  service process stay alive; the cause is unknown, and CI shows no stall.
  The tell is `force-killed it` between or after the results, and at the end
  `errors were not a part of any test`, with no test failed and none that did
  not run. Every test passed, and the exit code reports the kill. Read the
  counts; shorten the wait only as the next note says.

- **A run with `PWTEST_CHILD_PROCESS_TIMEOUT` set ends with a few tests passed and the rest "did not run"; the setting killed a project that another project depends on.**
  A shorter wait helps where no project depends on another: at 20 seconds,
  row L19's single run waited 20 seconds instead of 5 minutes. It breaks a run
  where one does: in `frontend/playwright.config.ts` the `reader` and
  `console` projects depend on `offline`. At 20 seconds Playwright killed the
  `offline` worker as it exited, counted the kill as that project's error, and
  ran no test of the project that depends on it: row L27's run through
  `test:changed` ended "9 passed, 179 did not run" (2026-10-07). To tell which
  case you are in before the run, read the config it uses: a project with
  `dependencies` means leave the wait at its default. After the run, the tell
  is `did not run` with nothing failed. For a spec that never contacts the
  preview server, use a config with no `webServer` and one project,
  `playwright.logic.config.ts`, and shorten the wait there:
  ```powershell
  $env:PWTEST_CHILD_PROCESS_TIMEOUT = '20000'
  node node_modules/@playwright/test/cli.js test --config playwright.logic.config.ts tests/<spec>.spec.ts
  Remove-Item Env:PWTEST_CHILD_PROCESS_TIMEOUT
  ```

- **Some cases of a parallel run fail with `EPERM` on a path under `.svelte-kit/types`; the tests are fine, several workers wrote that folder at once.**
  A spec that renders a component through `serverCompiler` in
  `frontend/tests/support/server-render.ts` compiles Svelte in its own
  worker. On 2026-10-07, on Windows, plan 62's row L27 ran such specs on three
  workers at once: 6 cases failed with `EPERM` in `.svelte-kit/types`, and on
  one worker the same 6 gave their real results. The tell is `EPERM` naming a
  path under `.svelte-kit/types`. Keep one worker, the default while
  `PLAYWRIGHT_WORKERS` is unset, or run the failed cases again on one:
  ```powershell
  node node_modules/@playwright/test/cli.js test --config <config> tests/<spec>.spec.ts --workers=1
  ```

## The canary build

- Use the canary, the fixed test-data build, for the browser suite; use the real build for published-site measurements. Verify which build is served.
- Finish one build before starting another that writes the same output directory. Do not rebuild files while a preview or test is reading them.
- **A browser run ends `Timed out waiting 120000ms from config.webServer` and runs no test; the build was refused as stale.**
  The build record fingerprints Git's committed tree, the working diff and
  untracked files, so any edit after `build:canary`, a doc or a plan
  included, makes `verified-preview.ts` refuse the build, and Playwright
  pipes that refusal away. The tell is the timeout with no test line before
  it. Commit or revert the edit, then build again before the run:
  ```powershell
  git status --porcelain
  npm run build:canary
  ```
- **The preview refuses a build your change never touched, after a browser tool ran in the worktree; the tool's files are inputs.**
  Every untracked file that `.gitignore` does not cover is fingerprinted. The
  Playwright MCP browser saves page snapshots and screenshots to
  `.playwright-mcp/` in the worktree root; on 2026-10-07 one snapshot there
  made `verified-preview.ts` refuse a fresh canary build, until `.gitignore`
  listed the folder. The tell is `git status` naming a folder no change of
  yours wrote. Ignore that folder in `.gitignore`; deleting its files before
  each build only moves the trap:
  ```powershell
  git status --porcelain --untracked-files=all
  ```
- **The same timeout from a fresh build reads as a stale one; the box was too busy to start the preview in 120 s.**
  `verified-preview.ts` checks the build's inputs and output before it
  serves. On this Windows box at 90 to 100 percent CPU on 2026-10-06, it
  printed nothing for over 100 s from a clean tree, and once printed its
  address just after the limit; the same build served on the next try. The
  tell is an empty `git status --porcelain` since the build. Do not rebuild;
  when the load drops, run the same command again, adding `--fresh` to a
  `test:changed` run (next note):
  ```powershell
  (Get-CimInstance Win32_Processor).LoadPercentage
  ```
- **Running the same `test:changed` command again after that timeout reads as a second failure; it is the first one, handed back.**
  The launcher, `frontend/scripts/run-checks.ts`, files each finished run
  under a hash of what it checked - the tree, the tool versions and the
  selected checks - and an unchanged command returns that run's exit code, a
  failure included, until `--fresh` is added. Plan 62's row L36 met it on
  2026-10-08: after its browser step timed out on a box at 100 percent CPU,
  the same command printed `Reusing completed run ...: exit 1` and ran no
  test. The tell is that line at once, with no test output after it. When the
  load drops, add `--fresh`:
  ```powershell
  npm --prefix frontend run test:changed -- <the same arguments> --fresh
  ```
- **A console spec's check on the base commit reads as needing a canary build in the copy; its server-rendered cases need none.**
  `frontend/playwright.config.ts` starts `frontend/scripts/verified-preview.ts`,
  which serves only a verified canary build, so that config cannot run a console
  spec in a copy that has none. A case whose block compiles its components
  with `serverCompiler` from `frontend/tests/support/server-render.ts`, and
  which opens its markup with `page.setContent`, never asks that server for a
  page. Plan 62's row L30 ran the 8 merge-line cases of
  `console-window.spec.ts` this way on a copy of its base commit on
  2026-10-07. Make the copy as
  [run-the-gates.md](../../how-to/run-the-gates.md#run-a-new-test-against-the-base-commit)
  says, with `frontend` and `config` in the archive. Link the copy's
  `node_modules` to an installed one with a junction and run
  `npx svelte-kit sync` in its `frontend`, for the reasons the notes on
  `ERR_MODULE_NOT_FOUND` and `Cannot find package '$lib'` above give. Then run a
  throwaway config in the copy's `frontend`, shaped like
  `playwright.logic.config.ts`: the main config with `webServer: undefined` and
  one project whose `testMatch` names the spec, and `--grep` naming the cases.
  Each failed case restarts the worker, so 2 failures in 8 cases took 15
  minutes on this machine. A case can run this way when its block calls
  `serverCompiler(` and opens no page with `page.goto`:
  ```powershell
  New-Item -ItemType Junction -Path <copy>\frontend\node_modules -Target (Resolve-Path frontend\node_modules).Path
  Push-Location <copy>\frontend
  npx svelte-kit sync
  node node_modules/@playwright/test/cli.js test --config <throwaway>.config.ts tests/<spec>.spec.ts --grep "<cases>"
  Pop-Location
  cmd /c rmdir <copy>\frontend\node_modules
  ```

## Serving a build to measure it

- Use the project's build and preview scripts. Verify a feature of the intended build before measuring, including hydration when the check needs it.
- For paired measurements, keep inputs and build settings equal except for the change being measured, and alternate the cases. Verify the intended difference before comparing results.
- Prove missing-data behavior by removing the input the surface actually reads. For build-time data, rebuild against an isolated fixture; blocking an unused request proves nothing.
- Vite preview can crash when a served asset is deleted after it enters the preview cache. For a real missing-file smoke, serve the completed build with a static file host, remove and restore only the named generated asset, and confirm both the expected HTTP 404 and retained story text.

## See also

- [../../architecture/contracts/schemas.md](../../architecture/contracts/schemas.md) - payload changes and their fixtures.
- [browser.md](browser.md) - browser verification.
- [git-and-github.md](git-and-github.md) - reading remote checks.
