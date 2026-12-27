# Store-vectors API

**Last Updated**: 2026-12-27

Which local HTTP operations does the vector store serve, what does each table hold, and what must a caller do?

`services/store-vectors` keeps story, event and signature vectors in a LanceDB database for the job that runs it, and searches them by meaning, by words or both. It reads and writes the table files that [persist-state](persist-state-api.md) keeps between runs. Its tables and limits are declared in `config/store-vectors.json`.

## Run it

Start it as a child process and hold its stdin open; it stops when stdin closes, or on SIGINT or SIGTERM.

```text
bun run services/store-vectors/src/serve-vector-api.ts
```

Once it listens it writes one line, `{"event":"vector_api_ready","pid":...,"port":...}`, to stdout; events go to stderr. `--port` overrides the configured port. It needs the locked packages of `packages/common-contracts`, `services/persist-state` (for the recipe and draft shapes), `services/serve-pipeline-apis` and its own. An open or a checkpoint answers once every table is read or written, so a caller sends it with no request timeout.

## Operations

Table A - Vector store operations

| Id | Method | Path | Request (beside `version`) | Answer (beside `version`) |
| --- | --- | --- | --- | --- |
| A1 | POST | `/api/2026-12-27/open-vector-store` | `directory`, `recipe` | `tables` (name, rows), `stale` |
| A2 | POST | `/api/2026-12-27/upsert-vector-rows` | `table`, `month`, `rows`, `replaces`, `replace_stale` | `written` (id, table, revision), `refused` (id, code, revision) |
| A3 | POST | `/api/2026-12-27/search-vector-rows` | `table`, `month`, `column` and `vector`, `text`, `filter`, `limit` | `hits` (id, rank, scores), `stale` |
| A4 | POST | `/api/2026-12-27/read-vector-rows` | `table`, `month`, `ids` | `rows`, `missing`, `stale` |
| A5 | POST | `/api/2026-12-27/delete-vector-rows` | `table`, `month`, `ids` | `deleted`, `stale` |
| A6 | POST | `/api/2026-12-27/retire-vector-rows` | `month`, `anchors`, `replace_stale` | `retired`, `removed` (table, rows), `stale` |
| A7 | POST | `/api/2026-12-27/checkpoint-vector-store` | none | `files` (file, table, rows), `removed` |
| A8 | GET | `/api/2026-12-27/get-store-vectors-health` | none | `precision`, `story_weeks`, `open` |
| A9 | GET | `/api/2026-12-27/get-store-vectors-schema` | none | the JSON Schemas of every operation and the declared tables |

`version` is the contract date `2026-12-27`. The shapes are declared once, as strict zod objects, in `services/store-vectors/src/declare-vector-contracts.ts`. `month` is `YYYY-MM`; a monthly table needs it and no other table takes it. Operations run one at a time, in arrival order.

## Tables

Table B - Declared tables

| Id | Table | Key | Saved as | Columns beside the key |
| --- | --- | --- | --- | --- |
| B1 | `stories` | `story_id` | `stories-<YYYY>-W<ww>.tar`, one per ISO week of `observed_at` | `revision` (computed), `text` (full-text index), `meaning` vector, `facts` JSON or null, `observed_at` |
| B2 | `events` | `event_id` | `events.tar` | `topic`, `founder` and `sum` vectors, `recent` list of vectors, `count`, `signature` |
| B3 | `clusters` | `story_cluster_id` | `clusters.tar` | `event_id`, `meaning` vector, `first_seen_at` |
| B4 | `anchors` | `event_id` | `cold-<YYYY-MM>.tar`, one per month | `founder` and `recent_centroid` vectors, `retired_at` |
| B5 | `signatures` | `event_id` | `signatures.tar` | `cold_month`, `founder_story_id`, `founder_day`, `text` (full-text index) |

A vector is an array of numbers as long as the recipe's `dimensions`, stored as float32, and never all zero. A timestamp is an ISO 8601 UTC instant with `Z`, kept to the millisecond. A row names every column; only a nullable one may be left out. A row that breaks its table refuses the whole request and writes nothing.

## Open

- `directory` is relative to the checkout and must exist; persist-state's load returns one. `recipe` is `preset`, `event_prefix`, `topic_prefix`, `dimensions` and `precision`, the shape of a snapshot manifest's `encoder`.
- The open reads the story weeks of the last `story_weeks`, the current one included, then `events`, `clusters` and `signatures`. A monthly table reads a month only when a request names it.
- A file with vectors made under another recipe is not loaded. It is listed in `stale` (a month is checked when first named), and the caller embeds those rows again. Text-only tables such as `signatures` load under any recipe. A stale month is handled as [Months](#months) says.
- To read a stale table's text and facts first, open once with the manifest's recipe, read, then open with the new one.
- An open replaces the store that was open; writes since the last checkpoint are lost.

## Revisions

The store computes a story's `revision`: SHA-256 of the recipe and the embedded `text`. A row whose revision differs from the stored one is refused as `REVISION_NOT_REPLACED` unless `replaces` maps its id to the stored revision. The same revision again rewrites the row, so a replay is safe. A story observed outside the kept weeks is refused as `OUTSIDE_KEPT_WEEKS`. A story id is unique across the kept weeks; each month keeps its own ids.

## Search

- A vector search names a vector column and ranks by cosine distance. A list column such as `events.recent` ranks each row by its closest member.
- A text search ranks by BM25 over the table's full-text column. `signatures` has no vectors, so it is searched by words only.
- With both, the two channels are fused by reciprocal rank (LanceDB's RRF reranker, `rrf_k`). Equal scores order by the vector rank, then the text rank.
- All kept weeks are searched as one table, so their scores compare directly. A new row is found before any index holds it.
- `filter` is a list of `{column, op, values}` on string, integer, timestamp, date or month columns, with `op` `in`, `not_in`, `at_least` or `below` (the last two take one value). It applies before ranking, to both channels.
- Vector search reads every row until a table holds more than `ann_index_above_rows`; then it builds an IVF index and the search is approximate.

## Retire

`retire-vector-rows` writes `anchors` rows into the month's table and removes rows of the same ids from the tables `config/store-vectors.json` lists under `retire` (`events` by `event_id`, `clusters` by `event_id`). Signatures are written with an upsert.

## Months

A month's file may hold the only copy of its anchors, so the store writes a month only when nothing is lost.

- A retire, upsert or delete into a month the snapshot holds and the directory lacks is refused as `VECTOR_MONTH_NOT_LOADED`. Load it first: a persist-state load of the same `directory` with `cold_months: [month]`. The store reads which months are carried from persist-state's `snapshot-draft.json`.
- A month made under another recipe is stale. Reads and searches find nothing in it; they, a delete and a retire name it in `stale`. A retire into it files nothing and removes nothing, and an upsert refuses its rows as `STALE_MONTH`. The checkpoint leaves its file as it is, in neither `files` nor `removed`.
- `replace_stale: true` on a retire or upsert replaces a stale month with the new rows.
- If a file of another recipe arrives for a month after rows were written there, every operation on that month and the checkpoint are refused as `VECTOR_STALE_MONTH`, and no file is written. Open again.

## Checkpoint

The checkpoint writes each changed table, week or month to its file in `directory`, and deletes the files of weeks past retention, of emptied tables, weeks and months, and of stale weeks, `events` and `clusters` not written again. Unchanged files are left as they are, so only changed ones are uploaded. A file is a tar of the live rows as one Arrow IPC file and a `table.json` with the recipe; it holds no old versions or indexes, and indexes are rebuilt at the next open.

`files` lists every file of the tables the store holds; `removed` lists the files it deleted. In persist-state's draft:

- the `stories`, `events`, `clusters` and `signatures` files are exactly those `files` lists;
- the listed `cold` files join `files`, the removed ones leave it, and other cold months stay as they were. A carried month cannot be written, so a listed file is never in `carried_files`.

Publish only after a checkpoint succeeds.

## Refusals

Table C - Refusals

| Id | Status | Code | When |
| --- | --- | --- | --- |
| C1 | 400 | `VECTOR_INVALID_REQUEST` | The body, a row, a table, a month, a column, a filter, the limit, the recipe's precision or the directory is wrong. |
| C2 | 413 | `VECTOR_BODY_TOO_LARGE` | The body is over `max_request_bytes`. |
| C3 | 409 | `VECTOR_NOT_OPEN` | A data operation before an open. |
| C4 | 409 | `VECTOR_MONTH_NOT_LOADED` | A write into a month the snapshot carries and the directory lacks. |
| C5 | 409 | `VECTOR_STALE_MONTH` | A file of another recipe arrived after its month was written. |
| C6 | 422 | `VECTOR_SNAPSHOT_UNREADABLE` | A file in the directory is not a table file, holds another table or has other columns, or the draft breaks its contract. |
| C7 | 500 | `VECTOR_OPERATION_FAILED` | LanceDB or the disk failed; do not publish. |

A refusal body is `{ "version", "status": "refused", "code" }`. Unknown paths return 404, wrong methods 405. Events go to stderr as CloudEvents: `vector_store_opened`, `vector_table_stale`, `vector_store_checkpointed` (with rows written and retired since the open, and bytes) and `store_vectors_failed`, which names the refused field but never its value.

## Settings

Table D - `config/store-vectors.json`

| Id | Key | Meaning |
| --- | --- | --- |
| D1 | `precision` | `float32`; a recipe with another precision is refused. |
| D2 | `story_weeks` | ISO weeks of stories kept, the current one included. |
| D3 | `ann_index_above_rows` | Rows above which a table gets a vector index. |
| D4 | `rrf_k` | The rank constant of the fusion. |
| D5 | `max_rows_per_request`, `max_search_limit` | Most rows or ids in a request, and most hits. |
| D6 | `listener`, `max_request_bytes`, `body_read_timeout_ms` | Loopback host and port, and bounds on reading a request. |
| D7 | `tables`, `retire` | Each table's file, partition, key, revision, full-text column and columns, and which rows a retire removes. |

## Design rationale

A snapshot file holds one week, so only the week that changed is uploaded and retention drops a whole file. In the job the kept weeks are one LanceDB table: BM25 then weighs every week alike, whereas merging per-week scores ranks a weak match in a full week above a strong one in a new week.

A file is the live rows as Arrow IPC rather than the LanceDB directory, so the store never lists a directory, a file carries no old versions to compact away, and it does not depend on LanceDB's storage format. Rebuilding the indexes at open costs a few seconds a run at five weeks of stories (estimate).

A week is rebuilt from the published days after a recipe change, but a cold month is not, and the job may not have downloaded it. So a month is written only once loaded, and a stale one only when the caller says to replace it; otherwise a checkpoint and publish would drop its anchors.

The native LanceDB package is about 250 MB installed on Linux. Its optional embedding helpers, `@huggingface/transformers` and `openai`, are installed with it and never loaded.

## See also

- [persist-state-api.md](persist-state-api.md) - how the table files travel between runs.
- [api-routing.md](api-routing.md#current-store-vectors-family) - the dated route convention and the other families.
- [serve-pipeline-apis.md](serve-pipeline-apis.md) - the shared listener code and its cleanup.
- [../architecture/track-topics.md](../architecture/track-topics.md) - the topic job.
