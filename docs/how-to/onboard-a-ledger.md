# Onboard a Ledger That TypeScript Writes and Reads

**Last Updated**: 2026-12-24

Which edits does a new ledger need before a TypeScript job can write it and
TypeScript code can read it, and which check refuses each one left out? A
**ledger** is committed data under `state/` that one run writes and a later run
reads. Rows go through the **ledger door**, the shared code that files and reads
ledger rows: a writer adds files under `state/raw/`, and the gardener (the
scheduled maintenance job) packs them under `state/compact/`.

Make every edit in one change. The steps assume that only TypeScript writes and
reads the rows, so TypeScript declares them and there is no Pydantic model. If
Python writes or reads them too, apply
[these changes](#when-python-also-reads-or-writes-the-rows) to the steps. Either
way, [some steps edit Python](#which-steps-still-need-python). This procedure is
project-specific because it uses this repository's ledger registry, ledger door
and gardener compaction. The registry itself is described in
[ledger-registry.md](../architecture/contracts/ledger-registry.md), and how the
door files rows in
[persistence.md](../architecture/contracts/persistence.md#the-door).

The examples add `example-notes`, a ledger holding one dated note per run.

## Decide these first

| Decide | Rule |
| --- | --- |
| Name | Lowercase words joined by hyphens that name what the ledger holds, never its kind: [one typed name for one ledger](../architecture/contracts/ledger-registry.md#one-typed-name-for-one-ledger) |
| Folder | Its own family (`<name>/`), or a folder inside an existing family (`<family>/<name>/`). No ledger folder sits inside another's |
| Row | The fields, and whether one of them is `date`. A row without `date` files under the day the writer names |
| Key and settle rule | The row fields that identify a row, and which row wins when two hold the same key |
| Writer | The job, its pipeline and task names, run number, attempt and commit |

The door writes `ledger`, `covers`, `run_id`, `attempt`, `job`,
`pipeline_name`, `task_name`, `shard` and `unit_id` on every row. A row field
with one of those names takes that cell, so it must hold the writer's value.
The write refuses a different `attempt`, `unit_id`, `pipeline_name` or
`task_name`. It writes a different `run_id`, `job` or `shard`, and the
TypeScript readers then refuse the file. A ledger whose rows name another run in
`run_id` joins `SOURCE_RUN_LEDGERS` in
`packages/ledger-file-writer/src/row-identity.ts`.

Two things are not choices: every production ledger packs under the standard
retention policy, and every raw-and-compact ledger is offered to the Data
explorer. The planner ledgers and two similarity-judge ledgers take routes
through the door that the code names for exactly those ledgers; these steps do
not add to them.

## Which steps still need Python

Python neither declares, writes nor reads the row, but it still checks every
ledger:

| Python edit | Why it is needed |
| --- | --- |
| The `LedgerName` member (step 2) | The registry refuses to load a name that has none |
| A new family in one registry test (step 2) | The test names every folder the registry claims |
| Three test lists (step 4) | Unless a list says TypeScript owns a ledger's row, the tests look for a Python model of it |
| The writer row (step 5) | `test_ledger_staging.py` requires one for every ledger name |
| A `row_columns()` entry, only when a console panel queries the ledger (step 7) | The panel test checks each query's columns against the row |

There is no Pydantic model, and no entry in the Python door table in
`backend/idhazh/ledger/keys.py`.

## Steps

### 1. Declare the row in TypeScript

Create `packages/common-contracts/src/schemas/example-note-row.schema.ts`:

```ts
/** What note did one example run record? */
import { z } from "zod";
import { RunIdSchema, SchemaVersionSchema } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const EXAMPLE_NOTE_ROW_VERSION = "2026-12-24" as const;

export const ExampleNoteRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(EXAMPLE_NOTE_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day of the run."),
  run_id: RunIdSchema.describe("The run that recorded the note."),
  note: z.string().min(1).max(200).describe("What the run noted."),
}).meta({
  version: EXAMPLE_NOTE_ROW_VERSION,
  changelog: [{ version: EXAMPLE_NOTE_ROW_VERSION, change: "Initial shape.", why: "Records the note." }],
});
export type ExampleNoteRow = z.infer<typeof ExampleNoteRowSchema>;
export const ExampleNoteRowContract = { schemaVersion: EXAMPLE_NOTE_ROW_VERSION, schema: ExampleNoteRowSchema } as const;
```

- This is the only declaration of the row
  ([CLAUDE.md](../../CLAUDE.md) Guardrail #3). It is a strict object with
  `version` first and defaulted, so a row without a stamp takes the current one.
  Describe every other field, and say UTC for a date or an instant.
- Field order is the column order of the file. `z.int()` files an int64 column,
  and `z.number()` a float64 column.
- A rule that spans two fields goes in `.superRefine` with `reject(ctx, "...")`
  from `primitives.ts`.
- The changelog is newest first, at most five `{ version, change, why }` lines
  of one line each ([CLAUDE.md](../../CLAUDE.md) section 10).
- Export the file from `packages/common-contracts/src/index.ts`.

Then test what the row refuses. Add `ExampleNoteRowContract: "2026-12-24",` to
`STAMPS` in `packages/common-contracts/test/ledger-row-contracts.test.ts`, and a
table to `LEDGER_ROW_CASES` in `ledger-row-cases.ts`, with at least one row it
accepts and one it refuses. `pythonFieldOrder` is the row's field order:

```ts
const exampleNote = { version: "2026-12-24", date: "2026-12-24", run_id: "2026-12-24-1", note: "one note" };
const exampleNoteCases = casesFor(exampleNote);

// Inside LEDGER_ROW_CASES:
ExampleNoteRowContract: {
  pythonFieldOrder: ["version", "date", "run_id", "note"],
  cases: [
    exampleNoteCases.accept("a complete row"),
    exampleNoteCases.refuse("an empty note", { note: "" }),
    exampleNoteCases.refuse("a date that does not exist", { date: "2026-02-30" }),
  ],
},
```

These tests check the stamp, the changelog, the field order and each case. No
check requires the table, so without one nothing tests what the row refuses.

### 2. Register the name

Add a family to `config/ledgers.json`:

```json
{
  "name": "example-notes",
  "lifecycle_status": "active",
  "description": "One note per example run.",
  "onboarded": "2026-12-24",
  "ledgers": [
    {
      "name": "example-notes",
      "publish_to_data_explorer": true,
      "grain": "raw-and-compact",
      "prefix": ["example-notes"],
      "suffix": null
    }
  ]
}
```

A ledger inside an existing family adds only the inner entry to that family's
`ledgers`, with `"prefix": ["<family>", "<name>"]`.

- Add `EXAMPLE_NOTES = "example-notes"` to `LedgerName` in
  `backend/idhazh/contracts/ledger_name.py`. Inside a family, the member name
  starts with the family: `CONTENT_SIMILARITY_JUDGE_PAIR_VERDICTS`.
- Add `"example-notes"` to `LedgerNameSchema` in
  `packages/common-contracts/src/schemas/envelope.schema.ts`. The TypeScript
  writer refuses a name that is not there.
- For a new family, add its name to the expected set in
  `test_the_claimed_roots_differ_from_the_base_only_by_the_names_given`
  (`backend/tests/contracts/test_ledger_registry.py`).

The registry load check and `test_native_typescript_bindings.py` refuse a name
that one side holds and the other lacks. Add no other list of ledger names or
folders: the site reads the catalog.

### 3. Declare how rows with one key settle

To **settle** is to keep one row where several files hold rows with the same
key. Add the ledger to `LEDGER_DECLARATIONS` in
`packages/ledger-file-writer/src/declare-ledger-settlement.ts`, importing the
contract from `@idhazh/common-contracts`:

```ts
"example-notes": declareDoorLedger("example-notes", {
  key: ["date", "run_id"], rule: firstWins, admission: admitCurrentContract(ExampleNoteRowContract),
}),
```

Once the name is in `LedgerNameSchema`, a missing entry does not compile, and
neither does a key that names anything but row fields. `firstWins` keeps the
first row; `preferring(...)` ranks rows with your own function (both in
`settle/settle-units-then-key.ts`). `admitCurrentContract` reads every recorded
row through the current contract. A row without `date` also sets
`dateless: true` and joins the dateless list in
`packages/ledger-file-writer/test/ledger-declarations.test.ts`.

### 4. Tell the Python checks that TypeScript owns the row

- In `backend/tests/ledger/test_ledger_column_parity.py`, add `"example-notes"`
  to `OWNED_IN_TYPESCRIPT`, and `"ExampleNoteRowContract"` from the case table
  of step 1 to `TYPESCRIPT_ONLY_CASES`. The test refuses a raw-and-compact
  ledger that neither it nor a model covers, and a case table no list names.
- In `backend/tests/ledger/test_ledger_files.py`, in
  `test_every_ledger_the_registry_files_under_the_two_roots_has_a_key_and_a_reader`,
  take the ledger out of `native` beside the Pages run records, or the test
  reports that it has no key and no row contract:

```python
native = door - planner - {LedgerName.PAGES_PUBLICATIONS, LedgerName.EXAMPLE_NOTES}
```

### 5. Name the writer

Add a row to `REGISTRY` in `backend/idhazh/ledger/staging.py`:

```python
LedgerName.EXAMPLE_NOTES: LedgerStaging(
    writer=(
        "TypeScript services/<service> through packages/ledger-file-writer, "
        "called by <workflow>.yml"
    ),
    symbol=None,
    job_labels=frozenset(),
),
```

`job_labels` names commit jobs in `digest.yml`, so a ledger written elsewhere
leaves it empty. `test_ledger_staging.py` refuses a `LedgerName` without a row;
no check proves that the writer you name exists.

### 6. Declare compaction

Compaction packs raw files into one file per day, month and year, and deletes
what has passed its retention. Create
`config/gardener/compact-example-notes.json`. The file name is `compact-` plus
the ledger's folder, with each `/` written as `-`:

```json
{
  "compact_after_days": 1,
  "daily_keep_days": 45,
  "dry_run": false,
  "kind": "compaction",
  "ledger": "example-notes",
  "lifecycle_status": "active",
  "max_deletes_per_run": null,
  "max_periods_per_run": 8,
  "max_raw_files_per_period": 2000,
  "month_deletes_dry_run": false,
  "monthly_keep_days": 93,
  "monthly_window": { "unit": "forever" },
  "owns": ["state/raw/example-notes", "state/compact/example-notes"],
  "prune_refusal": "TypeScript owns this row, and the hand prune cannot rebuild its packed files. Only the configured yearly expiry removes old rows.",
  "window": { "unit": "forever" },
  "yearly_keep_months": 36,
  "yearly_prune_enable": true
}
```

Then add `"compact-example-notes"` to `task_names` in
`config/gardener/config/idhazh_gardener.json`. A declaration that is not listed
there is not loaded, and `test_door_ledgers_keep_no_csv_path.py` then reports a
ledger with no compaction. `test_gardener_config.py` requires the standard
[retention values](../concepts/config/idhazh-gardener.md#the-compaction-declarations-that-ship).

`prune_refusal` makes the hand prune (`idhazh telemetry prune`) refuse this
ledger with your sentence. Without it, pruning a packed day fails with
`has no key and no row contract in the door table`, because the prune rebuilds a
packed file through a Python model. No check requires the sentence.

### 7. Offer the ledger to the Data explorer

- In `config/idhazh.json`, add a size limit for the ledger's compact indexes to
  `page_weight.payload_ceilings_bytes`:

```json
"state/compact/example-notes/index/": 2200,
```

  Most ledgers use 2200 bytes. `test_page_ceilings.py` requires at least twice
  the heaviest index the retention periods can produce. It also requires the
  `config/ledgers.json` limit to be at least twice that file's compressed size,
  so a new family can require raising it.
- In `tools/check-publication/src/published-ledger-contracts.ts`, import the
  contract from `@idhazh/common-contracts` and add
  `"example-notes": ExampleNoteRowContract,` to `nativeContracts`. Without it
  the check of the built site fails in CI with `No native published-column
  contract is declared for catalog ledger example-notes`, even before the ledger
  has a file.

The `ledger-catalog.spec.ts` browser test refuses a raw-and-compact ledger that
sets `publish_to_data_explorer` to `false`.

Add no Data explorer example query
(`appearance.console.explorer_examples`, committed or default) that names this
ledger: `test_explorer_examples_bind.py` binds each example against Python row
contracts. A console panel query over the ledger also needs its columns in
`row_columns()` in `backend/tests/contracts/test_panel_queries.py`;
`pages_publication_columns()` there reads them from the TypeScript schema.

### 8. Write rows

A producer passes `persistLedger` the catalog entry, the ledger settings from
`config/idhazh.json` and its own identity:

```ts
import { join, resolve } from "node:path";
import { CompressionSchema, ExampleNoteRowContract } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { z } from "zod";

const LEDGER = "example-notes";
const SettingsSchema = z.object({
  ledger: z.object({ format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema }),
});

export async function recordExampleNote(
  root: string, day: string, note: string, runNumber: number, attempt: number, headSha: string,
) {
  const readConfig = (name: string): Promise<unknown> => Bun.file(join(root, "config", name)).json();
  const catalog = parseLedgerCatalog(await readConfig("ledgers.json"));
  const family = catalog.families.find((held) => held.ledgers.some((entry) => entry.name === LEDGER));
  const entry = family?.ledgers.find((held) => held.name === LEDGER);
  if (family === undefined || entry === undefined || entry.grain !== "raw-and-compact") {
    throw new Error(`${LEDGER} is not a registered raw-and-compact ledger`);
  }
  const row = ExampleNoteRowContract.schema.parse({ date: day, run_id: `${day}-${runNumber}`, note });
  return persistLedger({
    ledger: LEDGER,
    rowContract: ExampleNoteRowContract,
    outputRoot: resolve(root, "state"),
    registryEntry: {
      name: entry.name, family: family.name, grain: "raw-and-compact",
      lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
    },
    ledgerSettings: SettingsSchema.parse(await readConfig("idhazh.json")).ledger,
    writerContext: {
      job: null, pipeline_name: "example", task_name: "record", shard: 0,
      run_id: row.run_id, attempt, producer: "example.record", git_sha: headSha,
    },
    period: { tier: "raw", covers: row.date },
    rows: [row],
  });
}
```

- The result's `status` is `written`, `empty` (no rows) or `skipped` (the
  family is paused or retired, with one warning on stderr). `files` lists each
  written file's `path`, relative to `state/`.
- Files land at `state/raw/<folder>/YYYY/MM/DD/<file id>.parquet`, under the
  row's `date`, or under `covers` for a row without one. Never build a file
  name yourself.
- `run_id` is `YYYY-MM-DD-N`, `attempt` is 1 or more, `git_sha` is 40 hex
  characters, `pipeline_name` and `task_name` are both set or both null, and
  `job` is null or equal to `task_name`.

### 9. Commit and push the files

A write only changes the job's checkout. Deliver the files with
`@idhazh/data-delivery`, as
`services/pages-publication/src/record-publication.ts` does. In the function of
step 8, replace `return persistLedger({...})` with
`const written = await persistLedger({...});` and continue:

```ts
// Add these imports to the file from step 8.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";

const writes = await Promise.all(written.files.map(async (file) => ({
  path: `state/${file.path}`,
  sha256: createHash("sha256").update(await readFile(join(root, "state", file.path))).digest("hex"),
  immutable: true,
  baseline: null,
})));
const delivery = await landCompletedMainBatch({
  authority: {
    write_permissions: ["state/raw/example-notes"],
    delete_permissions: [],
    committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
    retry: PushRetrySchema.parse(await readConfig("push-retry.json")),
    task_key: "example-record",
  },
  request: { source_tip: headSha, writes, deletions: [], message: `example: record ${day}` },
}, { repository: root, sourceRoot: root });
return { written, delivery };
```

`headSha` is the checked-out commit. A `delivery.status` of `landed`,
`already-on-main` or `no-changes` means success.

- Give the workflow job `permissions: contents: write`, a checkout of the
  default branch and the packages: the `record` job in
  `.github/workflows/pages.yml` is the pattern.
- A sparse checkout that reads the ledger includes `/state/raw/<folder>/` and
  `/state/compact/<folder>/`.
- Add a new package under `services/` to `other_services` in
  `.github/workflows/ci.yml`.

### 10. Read rows

`readLedgerDay` reads one UTC day from the compact file that covers it, or else
from the raw files. Raw rows come unsettled, so settle them with the ledger's
declaration:

```ts
import { resolve } from "node:path";
import { ExampleNoteRowContract } from "@idhazh/common-contracts";
import { LEDGER_DECLARATIONS, readLedgerDay } from "@idhazh/ledger-file-writer";

export async function readExampleNotes(root: string, day: string) {
  const index = (period: "daily" | "monthly" | "yearly") =>
    resolve(root, `state/compact/example-notes/index/${period}.json`);
  const held = await readLedgerDay({
    ledger: "example-notes",
    day,
    contract: ExampleNoteRowContract,
    indexes: { daily: index("daily"), monthly: index("monthly"), yearly: index("yearly") },
    rawDirectory: { root, path: `state/raw/example-notes/${day.replaceAll("-", "/")}` },
  });
  const rows = held.tier === "raw"
    ? LEDGER_DECLARATIONS["example-notes"].settle(held.files.map((file) => file.rows)).rows
    : held.rows;
  return { status: held.status, notices: held.notices, rows };
}
```

- `status` is `rows`, `empty`, `missing` or `lost`. Read it, and `notices`,
  before treating an empty answer as no data.
- Each element of `rows` is `{ identity, row }`: the writer's identity beside
  the row.
- `services/feed-ingest-plan/src/read-ledger-history/read-exclusion-evidence.ts`
  reads several days this way.

### 11. List the ledger in the reference pages

Add it to [what each ledger answers](../architecture/contracts/state-ledgers.md#what-each-ledger-answers)
and to [the ledgers on the door](../architecture/contracts/persistence.md#the-ledgers-on-the-door).
No check requires either.

## When Python also reads or writes the rows

Then Python declares the row, and the TypeScript row from step 1 becomes its
hand copy, with the same field order, stamp, changelog and rules.

- Declare a Pydantic model in `backend/idhazh/contracts/`, import it in
  `contracts/__init__.py` and add it to `CONTRACTS` and `__all__`. Add one
  minimal payload to `IN_MEMORY_PAYLOADS` in
  `backend/tests/contracts/_fixtures.py`, which `test_schema_drift.py`
  requires.
- Instead of step 4, add
  `ParityEntry(LedgerName("example-notes"), "ExampleNoteRowContract", shared_cases=True)`
  to `ENTRIES` in `backend/tests/ledger/test_ledger_column_parity.py`, which
  compares every column of the two declarations.
- Add the same key and `dateless` setting to `_DOOR_SHAPES` in
  `backend/idhazh/ledger/keys.py`, and a preference rule's Python twin to
  `_PREFERENCES` there. `test_ledger_settlement_typescript.py` compares the key
  and `dateless`; no check compares the two rules.
- List the row fields that share a name with a file-header key, such as
  `run_id`, in `ENVELOPE_NAMED_FIELDS` in
  `backend/tests/contracts/test_door_ledgers_keep_no_csv_path.py`:
  `LedgerName.EXAMPLE_NOTES: frozenset({"run_id"}),`.
- In step 6, `prune_refusal` may be `null`, because the hand prune can rebuild
  the packed files.

If Python writes the rows, it calls `ledger.persist` instead of steps 8 and 9,
and the writer row of step 5 names the function as `symbol`, plus `job_labels`
when a `digest.yml` job commits it. `identity` is a `WriterIdentity` from
`idhazh.contracts.file_envelope`:

```python
ledger.persist(state_dir, rows, ledger=LedgerName.EXAMPLE_NOTES, covers=day, identity=identity)
```

## Check your work

Use the [shared local selector](run-the-gates.md#select-local-checks-and-let-ci-verify-the-change).
These commands run the checks named above:

```powershell
ruff check .
mypy
pytest backend/tests/contracts backend/tests/ledger backend/tests/workflows/test_ledger_staging.py backend/tests/test_canary_packing.py
bun run --cwd packages/common-contracts check
bun run --cwd packages/common-contracts test
bun run --cwd packages/ledger-file-writer check
bun run --cwd packages/ledger-file-writer test
bun run --cwd tools/check-publication check
bun run --cwd services/gardener test test/bind-committed-declarations.test.ts test/check-declaration-set.test.ts
```

Run `check` and `test` for your service too. The parity and panel tests need
`bun` and the installed packages. The check of the built site and
`ledger-catalog.spec.ts` run in CI.

## See also

- [ledger-registry.md](../architecture/contracts/ledger-registry.md) - the registry, its fields and the lifecycle statuses.
- [persistence.md](../architecture/contracts/persistence.md) - the door, the file layout and compaction.
- [state-ledgers.md](../architecture/contracts/state-ledgers.md) - what each ledger answers.
- [run-the-gates.md](run-the-gates.md) - the environment and the commands.
- [CLAUDE.md](../../CLAUDE.md) - Guardrail #3 and section 10, contracts and versions.
