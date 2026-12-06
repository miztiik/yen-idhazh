# Soft-retire model presets

**Last Updated**: 2026-12-06
**Level**: 5 - model config contract

## 0. Operating contract

| Field | Value |
| --- | --- |
| Why this plan exists | Keep retired presets readable without letting them start a new repository-managed model server. |
| Hard scope - in | One typed status field, one check in the shared model server launch API, focused tests and the model-file guide. |
| Hard scope - out | See Scope exclusions below. |
| ESCALATE triggers | Surface any managed launcher that bypasses the shared API before widening the change. |
| Chosen strategy | Read status from the configured model entry and enforce it only at server launch. |
| Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 4. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 4 rows in flight, refilling a slot as soon as a worker returns and never waiting on a merge; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

### Scope exclusions

| What is out | Cost of leaving it out | What would bring it in |
| --- | --- | --- |
| Editing preset files or role pointers | No preset is retired by this PR. | A later config-only change, after moving any live pointer off the retiring preset. |
| Blocking selection, downloads, or picker entries | A retired preset may still appear, be read, or have its weights downloaded. It cannot start a managed server. | A separate need to hide choices or prevent unnecessary downloads. |
| Checking each HTTP request or stopping existing servers | Retirement takes effect on the next managed launch, not on already-running or manually started servers. | A requirement for live revocation would need control of the inference listener; callers currently post directly to the native server. |

### Preset contract

- Declare `ModelEntry.status` (for example, `summarizer.status`) as `active` or `retired`. Omission means `active`, including in older presets. Reject null, booleans, and unknown strings. `active` means eligible to start, not selected.
- `server_argv` takes the typed `ModelEntry` already passed by managed launchers. For a retired entry, raise `ValueError` naming the model ID and retirement before returning a command. For an active entry, return the same command as before. Status is not a native server flag.
- Add a dated `ModelsConfig` changelog entry. When a later edit retires a preset, stamp its version with that edit's UTC date. Do not add status to `ModelRef`, historical manifests, or weight identity. Reactivating the preset restores its launch eligibility.

## 1. Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Refuse retired presets at server launch | - | A | DONE | psychic-disco | - | - |

## 2. Refuse retired presets at server launch

### Row #1 - Refuse retired presets at server launch

- **Scope:** Add the preset status contract and enforce it only at the shared server launch boundary.
- **Files touched:**
  - `backend/idhazh/contracts/knobs/models.py`
  - `backend/idhazh/llm/server.py`
  - `backend/tests/test_server_argv.py`
  - `backend/tests/test_summarize.py`
  - `docs/concepts/config/model-file.md`
- **Acceptance gates:** Inspect the shared changed-test selection. Run the two named Python test files locally and let CI run the selected gates. No server, weights, or network needed for the focused tests.
- **Oracle:** Feed the same valid preset to the typed parser and shared launcher with status omitted, active, and retired. The first two emit the same command; the retired preset parses but emits no command and names the reason. An invalid status fails parsing. This does not revoke a running server.

**Decisions**

| # | Decision | Authority |
| --- | --- | --- |
| 1 | The startup paths for Digest, Council, and owned evaluation already use the same command builder. Keep the rule there. Only existing builder tests that pass a historical `ModelRef` need a typed preset instead. | Plan |

**Rejected alternatives**

| # | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| 1 | Check status in every selector or caller | The server cannot start without passing the shared launch check. | Earlier failure, at the cost of parallel checks across Python, TypeScript, and pre-install tools. | Plan |
| 2 | Keep status at the file root | The launcher already receives the model entry, not the file envelope. | Each launcher would have to carry a separate status argument or change its input. | Plan |
