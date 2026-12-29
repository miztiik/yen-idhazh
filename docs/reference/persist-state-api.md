# Persist-state API

**Last Updated**: 2026-12-28

Which local HTTP operations load and publish a state snapshot, what does the release hold, and what must a caller do?

`services/persist-state` keeps the topic state as assets of one prerelease (tag `release_tag` in `config/persist-state.json`), so no state enters git history. A job runs the listener for itself, on loopback, beside the stores that read and write the files.

## Operations

Table A - Persist-state operations

| Id | Method | Path | Request | Answer |
| --- | --- | --- | --- | --- |
| A1 | POST | `/api/2026-12-27/load-state-snapshot` | `version`, `cold_months` (default `[]`), `allow_empty_start` (default `false`), `directory` (default `null`) | `directory`, `manifest`, `head`, `used_previous`, `downloaded_bytes` |
| A2 | POST | `/api/2026-12-27/publish-state-snapshot` | `version`, `directory`, `head` | `manifest` |
| A3 | GET | `/api/2026-12-27/get-persist-state-health` | none | `release_tag`, `snapshots_kept` |
| A4 | GET | `/api/2026-12-27/get-persist-state-schema` | none | the JSON Schemas of both operations, the manifest, the draft and a refusal |

`version` is the contract date `2026-12-28`. A manifest published as `2026-12-27` stays readable; one without `consumed_facts` reads as none consumed. The shapes are declared once, as strict zod objects, in `services/persist-state/src/declare-state-contracts.ts`.

## Run it

Start it as a child process and hold its stdin open; it stops when stdin closes, or on SIGINT or SIGTERM.

```text
bun run services/persist-state/src/serve-state-api.ts
```

It reads `GITHUB_REPOSITORY` (`owner/name`) and `GITHUB_TOKEN`, which needs `contents: write` to publish, and the commit identity in `config/data-delivery.json`. Once it listens it writes one line, `{"event":"state_api_ready","pid":...,"port":...}`, to stdout; events go to stderr. A refused setting writes `persist_state_failed` with `STATE_STARTUP_FAILED` and exits 1. `--port` overrides the configured port. It needs the locked packages of `packages/common-contracts`, `packages/data-delivery`, `services/serve-pipeline-apis` and its own. A load or publish answers only when its transfers finish, so a caller sends it with no request timeout.

## Load

- `head` is the newest finished manifest, even a broken one. `manifest` is the base: the newest usable one of the newest `snapshots_kept`. `used_previous` says they differ.
- A snapshot is broken when its manifest is unreadable or breaks its contract, or an asset is missing or differs in size or SHA-256. Every asset is checked before use. A GitHub or network failure is not breakage: the load fails.
- With no usable snapshot the load is refused, unless `allow_empty_start` is set. Only a named workflow input sets it.
- To rebuild the tree from empty, point `release_tag` at a new name and run Track topics with `empty_start`. The old release stays, so reverting the setting restores it.
- The files land in a new `directory` under `backend/var/persist-state/`, under their local names (Table B), beside `snapshot-draft.json`.
- Cold months download only when `cold_months` names them. A later load that passes the same `directory` adds more cold months from the same base and answers with the same `head`.

Table B - Local files and asset names

| Id | File in the directory | Release asset |
| --- | --- | --- |
| B1 | `graph.sqlite` | `graph-<sha256>.sqlite` |
| B2 | `changes-<YYYY-MM>.jsonl.gz` | `changes-<YYYY-MM>-<sha256>.jsonl.gz` |
| B3 | `stories-<YYYY>-W<ww>.tar` | `stories-<YYYY>-W<ww>-<sha256>.tar` |
| B4 | `events.tar`, `clusters.tar`, `signatures.tar`, `replay.tar` | the name, then `-<sha256>.tar` |
| B5 | `cold-<YYYY-MM>.tar` | `cold-<YYYY-MM>-<sha256>.tar` |
| B6 | none | `manifest-<snapshot_id>.json`, the snapshot itself |

## The draft

`snapshot-draft.json` holds what the next manifest will say. The caller adds or removes files in the directory, edits the draft to match, and then publishes.

Table C - Draft fields

| Id | Field | What the caller does |
| --- | --- | --- |
| C1 | `head_snapshot_id`, `base_snapshot_id` | Leaves them as the load wrote them. |
| C2 | `encoder` | The recipe of the vectors. Copied from the base; `null` after an empty start until the caller sets it. |
| C3 | `lifecycle_settings`, `story_days`, `consumed_facts`, `unresolved_count` | Copied from the base; updated by the run. |
| C4 | `integrity` | Starts `invalid`; set to `valid` once the run's store checks pass. |
| C5 | `input_coverage` | Starts as the base's, or `partial` after a fallback. A publish after a fallback is `partial` whatever the draft says. |
| C6 | `files` | The local files to publish. |
| C7 | `carried_files` | Base assets this run did not download. They stay as they are; remove a name to drop it. A file must not be both carried and present. |

## Publish

1. The draft must be `valid` and name an encoder, and every listed file must exist, be non-empty and be under 2 GiB.
2. `head` must still be the newest manifest, and the draft's. It is checked again just before the manifest upload.
3. Files whose hash the release already holds are not uploaded. After a fallback, only the base's assets count, so anything else is uploaded again.
4. Uploading `manifest-<snapshot_id>.json` is the only commit point. A publish stopped before it changes nothing a load sees.
5. Then snapshot assets that neither the new manifest nor its base names are deleted. Other files in the release are left alone. A failed deletion leaves the publish done; the next publish retries it.

A refused publish loads again and retries once from the new head. A directory publishes once: after a publish it still names the old head, so load again before the next one.

## Refusals

Table D - Refusals

| Id | Status | Code | When |
| --- | --- | --- | --- |
| D1 | 400 | `STATE_INVALID_REQUEST` | The body breaks its contract, or `directory` is not one a load returned. |
| D2 | 413 | `STATE_BODY_TOO_LARGE` | The body is over `max_request_bytes`. |
| D3 | 409 | `STATE_MISSING` | The release holds no snapshot and `allow_empty_start` is off. |
| D4 | 409 | `STATE_UNUSABLE` | No kept snapshot can be used, or the base broke or went after the load. |
| D5 | 409 | `STATE_HEAD_MOVED` | Another snapshot was published since the load. |
| D6 | 422 | `STATE_SNAPSHOT_INVALID` | The draft or a file it lists breaks a publish rule. |
| D7 | 500 | `STATE_LOAD_FAILED`, `STATE_PUBLISH_FAILED` | GitHub or the disk failed. |

A refusal body is `{ "version", "status": "refused", "code" }`. Unknown paths return 404, wrong methods 405. Each operation writes one CloudEvent to stderr: `state_snapshot_loaded`, `state_snapshot_published` or `persist_state_failed`. Loads also write `state_snapshot_passed_over` for each broken snapshot and `state_download_above_warning` once the run's downloads pass `warn_download_mb`; a publish writes `state_cleanup_incomplete` when a deletion failed. No event holds a token or a URL.

## Settings

Table E - `config/persist-state.json`

| Id | Key | Meaning |
| --- | --- | --- |
| E1 | `release_tag` | The prerelease that holds the snapshots. |
| E2 | `snapshots_kept` | How many snapshots a load may fall back through and a publish keeps, at least 2. |
| E3 | `warn_download_mb` | Megabytes (1,000,000 bytes) of downloads in a run before the warning event. |
| E4 | `listener` | Loopback host and port. |
| E5 | `max_request_bytes`, `body_read_timeout_ms` | Bounds on reading a request. |

## Limits of the release

GitHub allows each asset under 2 GiB and 1,000 assets per release. The repository must keep immutable releases off, or assets cannot be added after publication. The repository is public, so every asset is public: put nothing in a snapshot that may not be published.

## Design rationale

Release assets hold the state because a branch would keep every old binary in git, and the Actions cache can evict it.

The release tag points at a commit with no parents. A tag keeps its commit reachable, so a tag on `main` would keep every object that the history squash drops.

Publish takes only a directory and the head; the rest comes from the draft beside the files, so one job step writes it and the request stays small. The draft starts `invalid`, so a run that never checked its stores publishes nothing.

After a fallback, a publish keeps the base rather than the broken head. Keeping the newest two by time would keep the broken one and delete the only good one.

## See also

- [api-routing.md](api-routing.md#current-persist-state-family) - the dated route convention and the other families.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - the shared listener code and its cleanup.
- [repository-layout.md](repository-layout.md) - where this service and its scratch files live.
