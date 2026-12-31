# Evaluate the content-similarity judge offline

**Last Updated**: 2026-12-30

Freeze explicit published comparisons, collect independent annotations, capture
the unchanged production judge, then score its saved replies without inference.
This procedure is project-specific because it uses native published-day,
annotation and judge-reader contracts.

## Prepare the named inputs

Install the locked similarity-judge runtime once from the repository root:

```powershell
bun install --frozen-lockfile --cwd services\content-similarity-judge
bun run --no-install services\content-similarity-judge\src\evaluate-similarity-judge-cli.ts --help
```

Use the [native fingerprint command](../reference/host-metrics.md#independent-fingerprint-api-and-cli)
for a new `host.json` input. Save its `row` object, not the enclosing receipt.
Already recorded host files remain readable by their original stamp.

Choose a private output directory under `backend/var/` or outside the checkout.
Other repository destinations, including production state and published data,
are refused. Keep transcripts private: article and model text remain untrusted
data, not instructions, filenames or addresses.

Create a pair manifest conforming to `EvaluationSelectionSchema` from
`packages/common-contracts/src/schemas/similarity-judge-evaluation.schema.ts`.
`sources` is the exact list of relative `DigestDay` snapshot paths beneath one
explicit source root. Each pair names its two source paths and item IDs, an
event `group_id`, a `development` or `confirmation` split, and a
`representative` or `challenge` stream. No archive discovery or article fetch
occurs. Set event groups and splits before viewing predictions; articles and
event groups cannot cross splits.

For an instruction challenge, add `mutation` with `side` (`left` or `right`)
and nonempty `append_summary`. Freeze retains the original case and adds a
`planted_instruction` challenge variant in the same event group and split.
The append must survive sanitization and the resulting item must validate.
Repeated parents are retained once; every distinct variant counts toward the
configured case ceiling.

```powershell
bun run --no-install services\content-similarity-judge\src\evaluate-similarity-judge-cli.ts freeze `
  --selection backend\var\judge-evaluation\selection.json `
  --source-root . `
  --split confirmation `
  --output-root backend\var\judge-evaluation
```

The command prints the content-addressed set and annotation filenames. Retain
the set unchanged. Its sources record exact snapshot-byte hashes and its cases
embed the published summaries; later scoring does not reopen the snapshots.
It also records `sanitizer_sha256`, the SHA-256 of the shared `source-text`
cleaner's implementation files. Capture and scoring refuse a set whose value
differs from the running cleaner, so freeze again after an edit to those files.

## Compare optional reasons on a hosted runner

The manual `judge-reasons-measurement.yml` workflow is an operator experiment,
not a merge gate or a production writer. Select one Council run, attempt and
digest before inference. Its prepared draw and the historical summary snapshot
provide actual drawn pairs; committed known-answer pairs are added separately.
The selection rule and exact inputs are retained before any predictions.
The workflow never changes the committed explanation flag.
The source identity, drawn-pair limit and measurement budget live in the
schema-validated `config/judges/content-similarity-reason-measurement.json`.

The scratch config selects the judge's own preset and admitted server
overrides. Both comparison conditions use the same owned serving task when
their effective flags and observed files agree. The runtime release is
selected once and recorded alongside weight, prompt, schema, policy, config
and host identities. Article text goes only to the committed loopback
destination.

The runner captures old1, old2 and new consecutively for each order, alternating
the first orientation across pairs. Separate NO and UNCLEAR pressure requests
precede the production comparison so a deadline cannot silently omit them.
They change only the trusted diagnostic instruction, not the article summaries,
answer schema or output allowance. Every response and transport failure is
checkpointed; the overall clock aborts an in-flight call and preserves completed
evidence. The job reserves time after measurement for artifact upload.

Download the short-retention artifact and read `summary.md`, `conditions.md`,
`schedule.md` and `readings.jsonl`. Compare canaries and drawn pairs separately:
old-repeat noise, new against each old, refusals and missingness, key agreement,
order disagreement, paired completion-token and wall-second differences by
baseline verdict, and the actual NO/UNCLEAR notes. Fixed call ordering can favor
later requests through caching; inspect raw cache and prefill timings before
attributing wall differences solely to the reason.

A partial run is partial evidence, not a pass. A parser refusal is not proof
that generation was constrained. Even a short, valid answer under deliberate
length pressure does not prove that the selected runtime's native grammar
enforced the cap. This harness reports that proof as unmeasured unless separately
established against the actual composed grammar. Do not enable from this report
alone or infer history compatibility from stable answers in a small sample.
Compare added cost with the source attempt's admitted shard deadline and measured
baseline, not the longer experiment clock. Record the finding on the
[owning judge page](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md);
keep raw run data out of Git.

## Compare judge models on near-line pairs

`config/judges/content-similarity-canary-matrix.json` names the models, the trial
prompt, the near-line score range and the slice count of one private comparison.
A model is a llama preset (`models_file`) or an ONNX build that
[serve-onnx](../architecture/serve-onnx.md) offers (`onnx_build`).
Inference runs only on a disposable hosted CI branch. Each model answers the ten
YES and NO known-answer pairs and, on a full run, the picked pairs, once each: a
hash of the pair picks the order of its two summaries, so every model reads it
the same way. Every answer is YES or NO with a reason of at most 140 characters,
verdict first, after at most 128 thinking tokens.

Pick the pairs from named day files written by the fold-line replay; the pick
reads its contract, so install `services/cluster-stories` too. Untrusted days are
skipped, and the cases file holds keys, dates and scores, never article text. Take
a near-line sample:

```powershell
bun run --no-install services\content-similarity-judge\src\select-canary-matrix-cli.ts `
  --day <replay-day.json> --day <another-replay-day.json> --output <cases.json>
```

Or name the pairs, for example those a person ruled. The keys come from a file in
the shape of `rulings.json`; each pair is taken from its earliest trusted day,
whatever its score, and a key no trusted day holds is refused:

```powershell
bun run --no-install services\content-similarity-judge\src\select-named-pairs-cli.ts `
  --pairs <rulings.json> --day <replay-day.json> --day <another-replay-day.json> --output <cases.json>
```

Or take the pairs the nightly judge drew on one day, read from the committed
pair ledger. Each pair carries `stands_for`, the night's candidate pairs of its
score band it was drawn to represent, so counts can be weighted back to the night,
and what the nightly judge read in each order:

```powershell
bun run --no-install services\content-similarity-judge\src\select-drawn-pairs-cli.ts `
  --date <YYYY-MM-DD> --output <cases.json>
```

On the disposable branch a plan job freezes the input with
`stage-canary-matrix-cli.ts freeze --cases <cases.json> --output <dir>`. It reads
each pair's summaries, titles and times from the named published days of the
draw's window and refuses a pair it cannot find. `freeze --proof` instead asks
only the `proof_cases`, in one slice.

One job per model and slice (`fail-fast: false`, at most eight at once, results
uploaded even on failure) runs `stage-canary-matrix-cli.ts stage`, starts the
owned model with the judge's server flags, and runs
`measure-canary-matrix-cli.ts` inside the serving task. It first proves that the
loaded weights open and close bounded thinking on a fixed probe answer, then
streams each reading. The job log shows thinking and answer text as they arrive,
each line labelled and escaped so model text cannot start a workflow command.
An ONNX judge's job stages nothing: it installs `services/serve-onnx` and runs
`measure-onnx-matrix-cli.ts` as the server's command, with the same prompt,
answer schema and reasoning budget, temperature 0, and its proof reads the
budget from the reasoning token count. Its replies arrive whole.

Each `<model>-slice-<n>.json` result file is saved after every reading. A slot
holds the model, case id or pair key, reading order, host, verdict and reason,
the thinking and answer text (on a failure, what arrived before it), finish
reason, token counts, the model server's prompt and generation counts and
milliseconds (`timings`), and wall time. It ends `accepted`, `invalid`,
`timeout` or `transport_error`. A readable verdict is accepted whatever its
reason holds: the reason is
[cleaned to printable ASCII](../architecture/contracts/schemas.md#similarity-reason-compatibility),
`reason_cleaned` and `reason_other_characters` say what changed, and `answer`
keeps the reply as it came. Results stamped `2026-12-29` refused such reasons as
`reason_characters` slots, which still name their verdict in `answer`.
A slot still `not_started` means the capture deadline came first; the job fails,
and the remedy is more slices, never fewer cases. The fields are declared in
[`declare-canary-matrix.ts`](../../services/content-similarity-judge/src/declare-canary-matrix.ts).
The job log shows the answers as they arrive;
[the report](#read-the-report-and-rule-on-pairs) reads the result files. The
latest run's
[readings](../reference/benchmarks/which-judge-matches-ruled-same-event-pairs.md)
are recorded. A measured difference picks the next test, not a production model,
prompt or policy change.

### Read the report and rule on pairs

Render one private, offline page from one or more run folders, each holding its
`input.json` and result files, plus the replay day files, your rulings once you
have them and, after the run, the written analysis. Install
`services/cluster-stories` too, and keep the published days in the checkout:

```powershell
bun run --no-install services\content-similarity-judge\src\render-canary-matrix-report-cli.ts `
  --results <run-folder> --results <another-run-folder> --replay <day-folder> `
  --rulings <rulings.json> --analysis <analysis.json> --output <report-folder>
```

- Runs that sent the same prompt text are one prompt. A later run fills what an
  earlier one did not read; a repeated reading keeps the first. The Prompts tab
  says how often a verdict changed when the same prompt asked again, which is how
  small a difference between prompts may be noise.
- A folder may hold only some result files. The missing readings show as not
  read, and the verdict is marked provisional.
- `--replay` holds one `<date>.json` for each day
  `config/cluster-stories/line-replay.json` names. They must be the days a
  near-line sample was picked from, or the command refuses. A named list adds its
  pairs without weighing the sample again.
- Leave `--rulings` out until you have exported some, and `--analysis` out until
  it is written. An analysis that breaks its contract still renders the report,
  with the reason in its panel and exit code 2.
- `--output` defaults to `backend/var/similarity-comparison/`. Each render adds a
  new `report-<UTC time>-<run id>.html` and never overwrites one.

The page holds its own script, style and data, draws its charts with D3 and
allows no network. Its tabs (keys 1 to 6) keep the open tab, filter and pair in
the address:

- **Verdict.** The judge the pick rule names, with four figures against today's
  judge: ruled pairs right, missed repeats (said different, was same), wrong
  merges (said same, was different) and seconds a reading on one CPU. While
  readings or rulings are missing it says it is too early to call. Below: every
  judge's ruled pairs by outcome and what they cost, with a slider for how much a
  wrong merge costs, marked where another judge becomes cheaper; the pairs that
  went wrong; and the analysis.
- **Prompts.** The answers the newer prompt fixed or broke for each judge, with
  the net change, and the old, new and live nightly prompts side by side.
- **Reasons.** Reasons in the analysis's buckets, first for the wrong answers, and
  reasons refused or cleaned, grouped by the characters that broke the rule. A
  bar lists what it counts.
- **Speed.** Median seconds a reading of each compared judge on one CPU, then every
  reading on every CPU, prompt and answer time and tokens a second where the run
  recorded them, and runner minutes.
- **Fold line.** Your rulings against a line you can move, and what each line
  value would fold.
- **Rule pairs.** Read a queued pair's titles, times and summaries, then choose
  Same event, Different or Skip (keys S, D, K; N for the next unruled). Answers
  stay hidden until you rule, and a ruled pair changes only after Change ruling.

A pair opens beside the page with its headlines, your ruling and each judge's
answer, then both stories. An analysis claim's Evidence button scrolls to the
chart it is about, outlines what the claim counts and dims the rest.

The browser keeps your rulings, and every chart recounts at once. Choose Export
rulings.json and pass that file as `--rulings` next time.

### Write the analysis

`analysis.json` holds a headline, claims and reason buckets, declared in
[`declare-analysis.ts`](../../services/content-similarity-judge/src/comparison-report/declare-analysis.ts).
A claim names its tab, the filter and pairs that are its evidence, and each
number it states with the metric that number is. Bucket assignments give one
judge's reason on one case under one prompt. Name a prompt by the 12 characters
the report prints for it, and a case by its id or a prefix no other case shares.
The renderer recomputes every number, shows any it disagrees with beside the
claim and in the log, and drops unruled pairs from the evidence.

### How the report counts

- **Verdicts.** An accepted answer's, or the one a refused answer still names.
  Each is right or wrong against your ruling, or against a known-answer pair's
  expected answer.
- **Cost.** Missed repeats plus wrong merges times the merge weight.
- **Same CPU.** Seconds are compared on a CPU every compared judge ran on: a
  median over mixed CPUs compares machines, not judges. When there is none, the
  figures say so.
- **Queue.** Up to `queue_limit` unruled pairs that fold at some line value under
  today's rules, except those every reading calls the same, heaviest first and a
  hash of the pair breaking ties; then the pairs already ruled. Each card says
  how wide the range of the share of wrong folds at today's line is once that
  pair and every queued pair before it are ruled.
- **Truth for the fold line.** A ruling; else the one answer every asked judge
  gave; else unknown. A pair no judge has read takes the nightly verdict when
  both orders agree.
- **Weights.** A picked near-line pair stands for eligible / picked pairs,
  divided by its chance of being judged. A pair scored outside the picked range
  counts its chance alone.
- **Ranges.** A number that includes unknown pairs runs from counting them all
  as the same event to counting them all as different ones. Split pairs outside
  the queue stay unknown, so rulings narrow a range but do not close it.
- **Pick.** The current judge, read from
  `config/judges/content-similarity-judge.json` at render time, stays unless
  another that has read everything asked gets at least `pick_margin` more of the
  ruled pairs both answered right and passes the planted-instruction case. They
  are compared under the newest prompt the current judge read; judges only an
  older prompt read are listed apart.
- **In prompt.** `prompt_mirrors` names the cases whose facts a prompt's examples
  copy. The report marks them and also scores without them.

The queue limit, the pick margin and the prompt mirrors are the `report`
settings in `config/judges/content-similarity-canary-matrix.json`.

## Collect labels without showing predictions

Fix the rubric before opening confirmation results. Give each reviewer only
the printed `annotation-<set-hash>-confirmation.txt` file and that rubric.
This view contains opaque case/input identities and the production judge's
exact sanitized summary-pair turn. It omits source metadata, event groups,
selection streams, mutation tags, similarity scores, annotations and model
output. Factual names already present in summary text are not removed.

Collect the primary and independent reviews separately. Do not show the
independent reviewer the primary marks. Record opaque reviewer keys, not names,
and record real marking instants in UTC.

Create an `EvaluationLabels` document (`EvaluationLabelsSchema`) with:

- `set_sha256` from `deriveEvaluationDocumentSha256(EvaluationSetSchema.parse(...))`.
- The agreed rubric text and `rubric_sha256` from `deriveEvaluationTextDigest(rubric)`.
- Each annotation's case/input hashes from the blind view, reviewer key,
  primary/independent role, actual human/model/unverified origin, literal
  YES/NO/UNCLEAR verdict and UTC `marked_at`.

Validate and serialize the file with `EvaluationLabelsSchema` and
`formatEvaluationCanonicalJson`. Confirmation needs distinct primary and
independent human reviewers in agreement. Development requires a human primary;
a conflicting or non-human additional annotation still prevents qualification.
Model marks remain development references, never independent human truth.
Missing or disputed marks remain unresolved, not NO. Software validates these
declarations; it cannot certify that a person really worked independently or
used only the blinded view.

## Capture the actual model

Start the operator-controlled model process using the preset named by
`models_file` in `config/judges/content-similarity-judge.json`.
This CLI never starts a server or downloads weights. Its only destination
is `model_server.base_url` in the selected committed config; there is no
destination or model override argument. Capture uses the production chat
request builder (`score-chat-pair.ts`), verdict parser (`read-chat-verdict.ts`)
and evidence policy, including both orders and the configured reasoning budget
and strict JSON verdict response schema. The server renders the template and
closes thought before the constrained answer; capture performs no tokenizer or
closing-token proof.

Supply a named JSON row describing the actual model host, not the caller or
another run's machine. Run the
[native fingerprint command](../reference/host-metrics.md#independent-fingerprint-api-and-cli)
on that host with a private state root. Save only `row` from the successful
response, not the receipt wrapper. Set `ask_placement: false` in the capture
context to omit the external placement request. Keep unavailable fields null.

```powershell
bun run --no-install services\content-similarity-judge\src\evaluate-similarity-judge-cli.ts capture `
  --set backend\var\judge-evaluation\set-<set-hash>.json `
  --split confirmation `
  --host backend\var\judge-evaluation\host.json `
  --output-root backend\var\judge-evaluation
```

To measure single-call warm and cold prefill/decode latency and check prefix
reuse against the same committed `model_server.base_url` without altering
evaluation state, use `measure-judge-call-cli.ts`:

```powershell
bun run --no-install services\content-similarity-judge\src\measure-judge-call-cli.ts `
  --day frontend\public\digest\2026\09\14\digest.json `
  --readings backend\var\judge-bench\calls.jsonl `
  --page backend\var\judge-bench\what-a-judge-call-costs.md
```

Capture records the current Git revision and loaded production configuration, model,
prompt, grammar, interpretation-policy and template-envelope identities.
For each order it retains the actual request JSON and raw response text for
every request, the production verdict or closed refusal reason, token costs and
elapsed time. An invalid completed response still receives its reverse
reading; there is no tie-breaking call.

The initial log names the run file. Each completed reading is saved with
temp-file-plus-rename before the next request. If transport fails, the command
fails and that file remains `incomplete`, with completed evidence intact and
the unfinished reading absent. There is no manufactured refusal, retry or
automatic resume. A new explicit capture is a separate observation; preserve
the incomplete one rather than merging responses from different attempts.

The entrypoint writes structured JSON event lines to stderr with UTC stamps.
Capture progress retains only its safe artifact filename; reading and evidence
refusals retain closed reasons and case identities. Unstructured errors emit
only the error class name, never raw library, article or model text. The stdout
result fields are unchanged.

## Score saved evidence

Scoring opens only the named set, labels and run, plus the selected config.
It does not initialize a model reader, tokenize, fetch sources or open a socket.
Use the capture's committed model/config/policy inputs; changed instrument
provenance blocks comparison rather than relabelling old replies.

```powershell
bun run --no-install services\content-similarity-judge\src\evaluate-similarity-judge-cli.ts score `
  --set backend\var\judge-evaluation\set-<set-hash>.json `
  --labels backend\var\judge-evaluation\labels.json `
  --run backend\var\judge-evaluation\run-<capture-hash>.json `
  --output-root backend\var\judge-evaluation
```

Omit `--labels` to record an explicit missing-label result. A measured report
returns exit code 0; a blocked report is still saved and returns exit code 2.
Input validation or file-access failures fail the operation, never a successful
empty report.

Reports bind the complete set, label and run documents by canonical SHA-256.
They keep representative and challenge results separate, with case/event-group,
qualified-label and prediction counts and a dense confusion table. Predictions
include YES, NO, UNCLEAR, DISAGREE and REFUSED. Recall includes every case with a
qualified reference verdict, including disagreements and refusals. An absent class or denominator
is unknown, not zero accuracy.

Missing, conflicting or unqualified labels, incomplete capture or mismatched
provenance block all quality metrics. Coverage counts remain visible.
Precision measures how often a predicted class is right; recall measures how
often a reference class is recovered. Percentile confidence intervals resample
whole event groups with a deterministic seeded generator rather than correlated
individual pairs. Unsupported intervals remain null with
`insufficient_groups`, `zero_denominator` or `undefined_resamples`; blocked
metrics use `blocked`. Margin diagnostics describe recorded readings, not a
confidence cutoff or a publication decision. Chat policy readings leave native
margin diagnostics absent; old native readings retain their historical meaning
and cannot be relabelled as chat evidence.

The named `config/judges/content-similarity-evaluation.json` defaults to an
input ceiling of 200 cases, 95% nominal interval coverage, 2,000 group resamples
and repeatable arithmetic seed 0. `loadSimilarityEvaluationTuning(configDir)`
is its reader. Any strict integer seed is accepted, including negative seeds
mapped deterministically via SHA-256. These settings bound input and reporting
work; none is an accuracy acceptance threshold or an inference-determinism
promise. Record the report settings with any real benchmark.
Each saved report snapshots all actual settings in its required
`report_settings` field. Read interval coverage, resampling count, seed and
input ceiling from that snapshot, not today's configuration. Different settings
produce different report identities even when the interval bounds coincide.

## Replay bound advice

This is a separate read-only check of the Judge's own consistency. It takes no
event labels, starts no model, and does not change config, thresholds or state.
The [Judge's advice rule](../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#bound-advice)
defines which evidence can place or confirm a bound.

Point `--state-root` at a frozen `state/` tree and `--config-dir` at the named
Judge settings to use for advice. Pass each exact UTC digest date, Council run
ID and positive attempt in decision order. Include earlier attempts explicitly
if their evidence should be available; the command never adds unnamed dates or
repairs. At each decision it uses only the supplied earlier prefix within the
configured verdict window or, for the fit's slope, the separate pull window.
Newer named retries replace the prior evidence for their date only on subsequent
dates. They cannot change an earlier decision, contribute prior rows to their
own decision, or count as a fresh date.

The reader checks the named raw day files through `@idhazh/ledger-file-writer`
and uses the compact ledger door for attempts no longer in raw. It matches
original row writer identity, not the compaction writer or the newest attempt.
Raw settlements are checked in UTC write order; the compact files retain attempt
identity, not original write time, so preserve the known filing order with the
snapshot. If packing discarded a requested attempt, use a frozen snapshot that
still has it. Do not substitute its retry. Missing exact history, incomplete
verdicts, unreadable partitions and invalid input fail the command. An exact
settlement that recorded zero returned pairs is an evidence hold instead.

From the repository root with the locked similarity-judge runtime installed:

```powershell
bun run --no-install services\content-similarity-judge\src\replay-threshold-advice-cli.ts `
  --state-root state --config-dir config --legacy-upper-reference 0.85 `
  --review 2026-11-27 2026-11-28-46104461607 1 `
  --review 2026-11-28 2026-11-29-46217875193 1
```

For this example, `state` is the snapshot at
`0bac6f66929e43db44ed9a92fb65953af525c891`; the advice uses Judge config
revision `2026-11-29`. The collecting job's first attempt for the 27 Nov UTC
digest was committed at 07:14:35 UTC on 28 Nov, before the 28 Nov digest's
first attempt was committed at 06:17:18 UTC on 29 Nov. The former's verdicts
and threshold history are in the two Judge compact `daily/2026/11/27.parquet`
partitions. The latter is in the two raw `2026/11/28/` partitions:
`pair-verdicts` file `01a225f3-6464-8398-bb0e-7cd626e5141a.parquet` and
`threshold-history` file `01a225f3-6524-82b0-8043-e8fd99612e85.parquet`.
Those attempts returned 35 and 65 verdicts, respectively. Neither recorded
an Assembly merge floor: `0.85` is the explicit replay reference, not the
recorded draw center. The saved live upper threshold was `0.92`.

The command prints the selected evidence dates and definitive counts per bound,
candidate and optional step, dates credited, any hold reason and unresolved
interval, and the saved live decision beside it. In this example:

- **27 Nov UTC:** Both bounds held. The lower reference near `0.64` and the
  upper replay reference `0.85` lost coverage on one side when a linked group
  was removed.
- **28 Nov UTC:** Both bounds still held. Near the upper replay reference
  there were 32 YES and one NO in the two-date sample. The full fit crossed the
  90% target near `0.8244`, but omitting one group erased the only NO, and no
  definitive pair covered `[0.83, 0.84)`. Near the lower reference the full fit
  crossed the 25% target near `0.6580`; one omission put the crossing inside the
  existing `0.01` ignore range. The first interval above the recorded reference
  (about `[0.64, 0.65)`) was mixed: one YES and one NO.
- **Recorded live comparison:** Both attempts held both learned thresholds
  as `not_enough_evidence`. On 28 Nov the saved fits used 20 lower and 38 upper
  usable pairs versus the live gate of 240. The saved lower target was 5%;
  the replay used the newly configured 25%. The live decisions are what those
  attempts recorded, not simulations fitted with the replay's reference or
  evidence filter.

The movement summary compares elapsed UTC digest days from the first review to
the first confirmed advice or recorded live move. A reversal is a later action
in the opposite direction relative to that action's own reference. This
example has neither a confirmed recommendation nor a live move, so time to
movement is unknown and there are no observed reversals. The repeat check
cannot establish independent events, Judge accuracy or a published merge error
rate. Use the labelled evaluation above for an accuracy claim.

## Design rationale

Independent annotations and actual inference are external evidence, not outputs
that a passing harness can invent. A working evaluator can therefore report
blocked honestly. Schema examples and generated protocol tests verify software
only; they are neither human gold nor model recordings. Two-order agreement
measures consistency, and decoder margins describe recorded readings; neither
substitutes for independent annotations. Without qualified annotations and a
complete actual capture, leave the accuracy measurement explicitly unfinished,
not replaced by a replay score or a placeholder benchmark. A measured result
describes the declared finite set, not population-wide accuracy or permission
to change production behavior.

The comparison report never lets the nightly judge settle a pair the compared
judges split on, because the nightly judge is one of them. For the same reason
its line numbers come from the picked near-line pairs, weighted up, rather than
from every nightly verdict in the range. It queues rulings heaviest first
because a few heavy pairs carry most of each range, so the first rulings narrow
it most. It draws in the browser so a ruling recounts every chart at once, and
the analysis written after a run is checked against the data and kept apart from
it, so an opinion never reads as a measurement.

## See also

- [Contract compatibility](../architecture/contracts/schemas.md#private-judge-evaluation-documents)
- [Similarity judge](../architecture/publishing/autotune-content-similarity.md)
- [Gate commands](run-the-gates.md)
- [Evaluation concepts](../concepts/evaluation.md)
