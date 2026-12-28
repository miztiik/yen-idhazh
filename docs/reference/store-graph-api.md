# Store-graph API

**Last Updated**: 2026-12-27

Which local HTTP operations read and write the topic graph, what does the database refuse, and what must a caller do?

`services/store-graph` keeps the topic tree (topic, event, story cluster, story) in one SQLite file, `graph.sqlite`, in a snapshot directory. A job runs the listener for itself, on loopback. Callers speak this API, never SQL, so the engine can change behind it.

## Operations

Table A - Graph store operations, all under `/api/2026-12-27/`

| Id | Method | Path | Request | Answer |
| --- | --- | --- | --- | --- |
| A1 | POST | `open-graph-store` | `directory` | `started_empty`, `counts` |
| A2 | POST | `upsert-graph-nodes` | `nodes` | `written`, `refused` |
| A3 | POST | `upsert-graph-edges` | `edges` | `written` (edge ids), `refused` |
| A4 | POST | `write-graph-aliases` | `aliases`: `old_id`, `new_id`, `created_at` | `written`: `id`, `current_id`; `refused` |
| A5 | POST | `resolve-graph-ids` | `ids` | `ids`: `id`, `current_id` (null when unknown) |
| A6 | POST | `read-graph-nodes` | `ids`; or `kind`, `limit`, `after`, `include_retired`; both take `edge_kinds` | `nodes`, `edges`, `missing`, `next` |
| A7 | POST | `read-graph-neighbourhood` | `id`, `edge_kinds`, `depth`, `direction` (default `both`), `limit` | `nodes`, `edges`, `truncated` |
| A8 | POST | `record-graph-changes` | `changes` | `recorded`, `refused` |
| A9 | POST | `read-graph-changes` | `since`, `until`, `after`, `limit` | `changes`, `next` |
| A10 | POST | `write-graph-proposals` | `run_id`; `proposals`: `kind`, `node_ids`; `checked_ids` | `proposals`, `unseen`, `refused` |
| A11 | POST | `retire-graph-records` | `ids`, `history_only_ids`, `month`, `expire_cold_months_before` | `counts`, `refused`, `expired_ids` |
| A12 | POST | `checkpoint-graph-store` | `change_retention_days`, `change_months` | `integrity`, `violations`, `violation_count`, `file`, `change_files`, `removed_files`, `counts` |
| A13 | GET | `get-store-graph-health` | none | `store_open` |
| A14 | GET | `get-store-graph-schema` | none | the JSON Schemas of every operation and record |

Every request carries `version`, the contract date `2026-12-27`. The shapes are declared once, as strict zod objects, in `services/store-graph/src/declare-graph-contracts.ts`.

## Run it

Start it as a child process and hold its stdin open; it stops when stdin closes, or on SIGINT or SIGTERM.

```text
bun run services/store-graph/src/serve-graph-api.ts
```

Once it listens it writes one line, `{"event":"graph_api_ready","pid":...,"port":...}`, to stdout; events go to stderr. A refused setting writes `store_graph_failed` with `GRAPH_STARTUP_FAILED` and exits 1. `--port` overrides the configured port. It needs the locked packages of `packages/common-contracts`, `packages/ledger-file-writer`, `services/serve-pipeline-apis` and its own. A large checkpoint takes seconds, so a caller sends it without a short timeout.

`open-graph-store` copies the directory's `graph.sqlite` into a working file under `backend/var/store-graph/`; a directory without one starts empty. The directory keeps the loaded file until a checkpoint replaces it. Opening again drops the store held before, with any writes not yet checkpointed. A file that is not a graph store, or has another schema version, is refused.

## Records

Table B - Records

| Id | Record | Fields |
| --- | --- | --- |
| B1 | node | `id`, `kind` (`story`, `story_cluster`, `event`, `topic`), `name`, `props`, `state` (`emerging`, `active`, `fading`, `dormant` or null), `created_at`, `last_report_at`, `retired_at`, `cold_month` |
| B2 | edge | `id`, `kind` (`member_of`, `follows`, `related`), `source_id`, `target_id`, `weight`, `weight_kind` (`cosine`, `join_probability`, `relation`), `weight_version`, `evidence`, `created_at`, `retired_at` |
| B3 | change | `change_id`, `op`, `level`, `subject_id`, `from_ids`, `to_ids`, `weight`, `evidence`, `reason`, `rule_version`, `decided_at`: the [tree-change contract](../../packages/common-contracts/src/schemas/tree-change.schema.ts), which the topic job writes |
| B4 | proposal | `id`, `kind` (`merge`, `split`), `node_ids`, `first_seen_at`, `agreeing_runs` |

- An upsert replaces every field but `created_at`. To retire an edge, send it with `retired_at`; to recover a stub, send the node with `retired_at` and `cold_month` null.
- A node batch names each node once. The store writes parents that come back before their members, and members that retire before their parents, so one batch can do either.
- The store derives an edge id from its source, target and kind, so sending an edge again updates it.
- `member_of` points from a member to its parent. Its weight is a join score (`cosine` or `join_probability`) or nothing. `follows` points from a story cluster to an earlier one; `follows` and `related` always weigh a `relation`.
- A weight names its kind and version, or all three are null. Instants are UTC and stored with milliseconds.

## What the database refuses

A refused record leaves the rest of its batch written; the answer lists its `index`, `id` and `code`. A body that breaks the contract is refused whole.

Table C - Record refusals

| Id | Code | When |
| --- | --- | --- |
| C1 | `UNKNOWN_ENDPOINT` | An edge end is not a node. |
| C2 | `SELF_EDGE` | An edge starts and ends on one node. |
| C3 | `PARENT_KIND` | A parent is not the next level up, or settings do not allow it. |
| C4 | `SECOND_PARENT` | The member already has an active parent. Retire that edge in the same batch: retirements apply first. |
| C5 | `LINK_KIND` | `follows` or `related` between anything but two story clusters. |
| C6 | `KIND_CHANGED` | A node changes its kind. |
| C7 | `ID_ALIASED` | A node id that was merged away. A merged id is never free again, even after its heir leaves the store. |
| C8 | `SELF_ALIAS`, `ALIAS_CYCLE`, `ALIAS_KIND`, `HAS_MEMBERS` | An alias to itself, back to itself through an earlier alias, across levels, or from a node that still has live members. |
| C9 | `HAS_LIVE_MEMBERS` | Retiring a node, by `retire-graph-records` or an upsert, while live events or members hang from it. |
| C10 | `RETIRED_PARENT` | A live node under a stub: an active parent edge to a retired node, or a node coming back before its parent. |
| C11 | `CHANGE_ID_TAKEN` | Another change under a recorded id. The same change again is accepted. |
| C12 | `UNKNOWN_ID` | A retirement, alias target or proposal names no node. |

## Merge

Move the live members to the heir with one edge batch, then alias the old id to the heir. The old node and its edges leave the store; its stubs move to the heir with it, their join scores dropped, and ids merged into it earlier now resolve to the heir. An alias is kept for good, so `resolve-graph-ids` answers a merged id with its heir even after the heir has left.

## Retire and expire

`retire-graph-records` turns each node in `ids` into a stub: it keeps its name, `last_report_at`, `cold_month` and parent, and its state becomes `dormant`. Its members leave, except story clusters that a staying story cluster still links with `follows` or `related`, along the whole thread; they stay as stubs so no link loses an end. Staying means outside what is retiring, or already a stub. `history_only_ids` names dormant events too small for a signature: nothing could find them again, so they leave the same way but keep no stub of their own. A node already retired is left as it is; a refusal's `index` counts through `ids`, then `history_only_ids`. `expire_cold_months_before` removes stubs filed before that month, with their edges, but never a stub a live node hangs from: pass the oldest month whose signatures are still kept. The answer lists the expired stubs in `expired_ids`, so the caller drops their signatures.

## Changes and proposals

- `read-graph-changes` answers changes from `since` (included) to `until` (excluded), oldest first, from the store and the month files the window covers. Pass `next` back as `after`.
- `write-graph-proposals` sends the proposals a run found and the nodes it checked. A proposal is the same one only when its kind and node set match, so a split names the node it leaves and every node that moves out, up to 100,000 of them. `run_id` is the workflow run's id (`GITHUB_RUN_ID`), the same on every attempt. Each run that sends a proposal adds one to `agreeing_runs`, however many calls it takes. A held one that names a checked node and that the run has not sent is marked `unseen` until a later call sends it, and the run's checkpoint drops what is still unseen, so send every pass before the checkpoint. The caller applies those that reach its own run count.

## Checkpoint

1. Every live node of `parent_required_kinds` has a parent, every parent is allowed, no live node hangs from a stub, no edge points at a missing node, and no `acyclic_kinds` edge forms a cycle. Otherwise `integrity` is `invalid`, `file` is null and the directory is unchanged: do not publish it.
2. Changes older than `change_retention_days` move to `changes-<YYYY-MM>.jsonl.gz`, and month files that ended more than `change_months` ago are deleted.
3. Proposals still unseen are dropped, and `graph.sqlite` is written with `VACUUM INTO`: one compact file with no journal.

The caller adds `file` to the snapshot draft's `files`, replaces its `changes-*` entries with `change_files`, and sets the draft's `integrity`.

## Refusals

Table D - Refusals

| Id | Status | Code | When |
| --- | --- | --- | --- |
| D1 | 400 | `GRAPH_INVALID_REQUEST` | The body breaks its contract or passes a configured limit. |
| D2 | 413 | `GRAPH_BODY_TOO_LARGE` | The body is over `max_request_bytes`. |
| D3 | 404 | `GRAPH_UNKNOWN_ID` | A neighbourhood starts at no node. Resolve a merged id first. |
| D4 | 409 | `GRAPH_NOT_OPEN` | No store is open. |
| D5 | 409 | `GRAPH_DIRECTORY_MISSING` | The directory does not exist. |
| D6 | 409 | `GRAPH_UNUSABLE` | `graph.sqlite` or a month file breaks its contract. |
| D7 | 409 | `GRAPH_HISTORY_MISSING` | A month file the store needs is not in the directory. |
| D8 | 500 | `GRAPH_OPERATION_FAILED` | SQLite or the disk failed. |

A refusal body is `{ "version", "status": "refused", "code" }`. Unknown paths return 404, wrong methods 405. Events on stderr are `graph_store_opened`, `graph_records_written`, `graph_store_checkpointed` and `store_graph_failed`; none holds a stored name or text.

## Settings

Table E - `config/store-graph.json`

| Id | Key | Meaning |
| --- | --- | --- |
| E1 | `allowed_parent_kinds` | Which parent each node kind may have; only the next level up is accepted. |
| E2 | `parent_required_kinds` | Kinds a checkpoint requires to have a parent. An event without a topic is allowed by default. |
| E3 | `acyclic_kinds` | Edge kinds a checkpoint requires to have no cycle. |
| E4 | `max_batch_records`, `max_read_records`, `max_neighbourhood_depth` | Bounds on one write, one read and one walk. |
| E5 | `listener` | Loopback host and port. |
| E6 | `max_request_bytes`, `body_read_timeout_ms` | Bounds on reading a request. |

## Design rationale

SQLite is built into Bun, so the store adds no dependency. Strict tables, one partial unique index and a few triggers make the database itself refuse a broken tree, whatever a caller does. An in-memory graph library is not a store, and a table in the vector store has no unique or foreign keys.

The store works on a copy and writes the directory only at a checkpoint that passes, so a failed run cannot publish half-written state.

Retirement keeps linked story clusters as stubs, so a link across months still resolves. Threads are kept whole, so a long one keeps all its stubs until they expire: watch the graph file's size. The history of what left lives in the change records. An alias outlives its heir, because a merged id that became free could be minted again for another story.

The checkpoint takes the change retention as input because it is part of the tree method's settings, not the store's.

## See also

- [api-routing.md](api-routing.md#current-store-graph-family) - the dated route convention and the other families.
- [persist-state-api.md](persist-state-api.md) - the snapshot the graph file travels in.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - the shared listener code and its cleanup.
- [../architecture/track-topics.md](../architecture/track-topics.md) - the topic method that builds the tree.
