# Run spaCy text analysis and inspect results

**Last Updated**: 2026-12-27

How to dispatch `ner-tests.yml` for one source and inspect the native spaCy
result. This procedure is project-specific because it uses the committed
spaCy provider and its dedicated loopback listener.

## Select the ref and inputs

The workflow definition must exist on the default branch before GitHub accepts
a dispatch by filename. Select the implementation branch or tag; GitHub
resolves it to `github.sha`, and the workflow checks out and verifies that
commit without retaining checkout credentials.

The required `text` input is the source for spaCy. Its editable default is in
the workflow dispatch definition. The platform retains dispatch inputs, and the
source is visible in the summary and saved request to anyone who can view the
run. Do not submit secrets or private material.

spaCy runs in English. `profile` defaults to `lg`, with `sm` and `md` also
available. `feature_mode` defaults to `default`; `all` selects every supported
English feature reported by spaCy health. Default mode omits `features` from
the request so the API selects its configured defaults.

Send the JSON form through standard input so text is not a shell argument:

```powershell
$inputs = @{
  profile = 'lg'
  feature_mode = 'default'
  text = Get-Content -Raw .\text-analysis-input.txt
} | ConvertTo-Json -Compress

$inputs | gh workflow run ner-tests.yml --ref '<implementation-branch-or-tag>' --json
```

## Inspect the results

```powershell
gh run list --workflow ner-tests.yml --limit 5 --json databaseId,headSha,status,conclusion,url
gh run view <run-id> --log
gh run download <run-id> --dir <results-directory>
```

The job is named `spaCy text analysis`. Its Summary shows a collapsed `Source
text` disclosure, then the spaCy configuration and results. The source is
escaped ordinary prose, with native wrapping and explicit source line breaks.
Native prose collapses repeated spaces and tabs and normalizes CR/LF while
displaying breaks. The saved native request text remains exact, including
whitespace and Unicode.

The report keeps native feature order. Expandable tables show named entities
and important terms; requested optional features retain their native fields and
response order. Extra configured entity types get their own table rather than
being filtered out. Entity rows keep stable identifiers, original text,
occurrence count and source positions. Groups sort by occurrence count
descending, then earliest source position, then original group order.
Occurrences sort by source position; native JSON order is unchanged.

Named entities retain the configured group, first spelling and case rule.
Offsets are zero-based, half-open Unicode code points, and sentence indexes
remain native. Important Terms shows rank, phrase, occurrence count, native
YAKE score and positions in native term order. Lower scores rank higher within
the same article and settings; scores are not percentages, confidence
probabilities or editorial quality grades. Counts are frequency, not weights.
Existing native term limits appear in the configuration table, not as another
report cap.

Configuration contains spaCy request values, model metadata and effective
settings. An omitted `features` field stays omitted in the saved request.
Returned feature order is preserved. Model metadata comes from the response;
entity mapping, case rules and important-term settings come from saved native
settings.

Only this provider artifact is uploaded:

- `spacy-results-YYYYMMDD-<run_id>-<attempt>`

The UTC date is captured once near job start and reused across midnight. The
artifact contains the available exact native `request.json`, `response.json`
and validated `settings.json`, plus a complete standalone `report.md` and
`events.jsonl`. The upload runs even after failure. The existing retention
policy is unchanged. Files are written atomically under a run-owned
runner-temporary directory.

Successful empty collections say no results were returned; unselected features
say not requested. Failed features show native errors without hiding completed
siblings, and partial status remains partial. Startup, transport,
configuration, invalid-response and process-cleanup failures are explicit rather
than empty successes. Missing native output stays missing. Available reports
and files are uploaded after failure and execution exits nonzero. If the report
exceeds GitHub's 1 MiB per-step summary limit, the Summary points to the
complete artifact report rather than truncating it.

The manual workflow reports one observation, not recognition quality,
performance or API correctness. It prepares one selected spaCy model, makes
one spaCy analysis POST (`127.0.0.1:3020`) and stops the API after collection.
No live-check suite, inference retry or second request runs in this workflow.
Ordinary required CI is separate. See the
[independent API procedure](run-ner-api-tests.md) for preparation and process
ownership.

## Console and saved events

The API emits validated native CloudEvents to stderr, not HTTP response bodies.
The caller mirrors every emitted event immediately to the workflow console and
to the artifact's `events.jsonl`. Records retain their exact bytes, UTC times,
event identities, traces and diagnostic data.

Capture begins before readiness and continues through process cleanup and
confirmed stderr EOF. It retains startup, readiness, operation, failure and
shutdown records whenever the native service emits them. Malformed, unknown,
oversized or incomplete records fail capture without printing their raw
contents. Capture, console, file and cleanup failures are explicit process
errors and make the job fail while retaining available validated events and
successful processing artifacts.

The full response body remains in `response.json`; it is not dumped to the
console or event file. The API has no file sink, and report regeneration does
not read or rewrite diagnostics. Capture covers emitted native diagnostics,
not every internal model action. A `FEATURE_FAILED` outcome identifies the
failing feature but omits the underlying exception and traceback. Preparation
runs before API startup and therefore has no API events.

## Regenerate reports without inference

Download the artifact into one results directory, then run:

```powershell
bun run .\tools\text-analysis-caller\src\write-reports.ts <results-directory>
```

This command reads the named saved native files and rewrites
`spacy/report.md`. It does not import the provider runtime, access the network
or load the current spaCy configuration. Source comes from the saved native
request. Regeneration cannot recover source when no request was saved.
Saved failures or missing responses remain failures, with a nonzero exit.

The bounded caller checks do not install or import the Python provider:

```powershell
bun install --frozen-lockfile --cwd .\packages\common-contracts
bun install --frozen-lockfile --cwd .\tools\text-analysis-caller
bun run --cwd .\tools\text-analysis-caller check
bun run --cwd .\tools\text-analysis-caller test
npm --prefix frontend run test:changed -- --list
```

Ordinary CI runs the caller's TypeScript type-checks, Zod contract validation,
report projections, stream-framing tests and loopback supervision checks in
the selected Bun gate without starting a Python ML provider.

## Design rationale

Native disclosure and ordinary prose provide wrapping without code styling.
Escaped character references keep source markup literal; explicit breaks retain
source paragraphs. Exact whitespace stays in the saved request rather than
relying on preformatted text or styles that GitHub's sanitizer can remove.
One provider artifact preserves the exact report when the combined step summary
exceeds GitHub's size limit.

## See also

- [GitHub Actions workflows](../reference/github-actions.md)
- [Dispatch input rules](../reference/ci-dispatch-inputs.md)
- [Gate commands](run-the-gates.md)
