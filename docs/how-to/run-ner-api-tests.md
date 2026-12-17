# Run the independent text-analysis APIs

**Last Updated**: 2026-12-17

How the manual reporting workflow collects results from both standalone
loopback providers (`127.0.0.1:3020` for spaCy and `127.0.0.1:3021` for GLiNER).
This procedure is project-specific because it uses their committed settings and
registered `ner-tests.yml`.

## Dispatch and inspect

Follow [the text-analysis dispatch procedure](run-spacy-tests.md) for the
selected ref, profile, source disclosure and report. For a candidate
observation, inspect one Linux run at the intended commit and compare its
saved requests and responses with the summary. All operations use the same
source. This observation is not a test suite or a quality assessment.
Ordinary required pull-request CI remains separate.
For a replacement candidate, let its existing CI pass before dispatching this
workflow on that exact feature ref. Confirm the run's `headSha`, successful
conclusion, saved `text`/`schema` requests, `result` envelopes and
`analyze-text-gliner` operation events before removing superseded inference
code. A run on the default branch does not verify a different candidate.

## Prepare and collect on Linux

Follow the [local execution boundary](run-the-gates.md#independent-text-analysis-service).
The workflow verifies the named native locks, syncs `services/text_analysis/spacy`
and `services/text_analysis/gliner` (`--extra model --no-dev`) in their own
independent `uv` environments, installs `@idhazh/text-analysis-caller` with Bun,
and prepares the selected spaCy wheel and configured GLiNER snapshot.

The TypeScript caller (`tools/text-analysis-caller/src/run-analysis.ts`) starts
`python -m text_analysis --root .` (`127.0.0.1:3020`) and
`python -m gliner_api --root .` (`127.0.0.1:3021`) as separate child process
groups. It uses bounded readiness checks on each dedicated listener, sends one
spaCy analysis POST, and dispatches one combined GLiNER entity/event extraction
POST and one classification POST concurrently to `analyze-text-gliner`, using
independent native schemas. Both GLiNER outcomes are awaited alongside spaCy
before the caller stops both owned process groups in a `finally` path. Each
provider's stderr pipe is drained independently before readiness and throughout
cleanup, confirming EOF and finalizing each provider's `events.jsonl` before
reporting and upload. The
[event inspection guide](run-spacy-tests.md#console-and-saved-events) owns
console mirroring, source isolation and capture-failure handling.
The native GLiNER provider still serializes its
operations on one loaded model; caller concurrency adds no second model,
server or download. Readiness and cleanup are operational steps, not inference
tests. There are no synthetic inference probes, warm repeats or automatic
inference retries. The caller uses HTTP rather than provider extraction
internals; neither API writes report files.

Before startup, the caller saves an exact copy of each provider's settings
bytes after validation with strict Zod v4 contracts. It renders available
results from saved requests, responses and settings. Taxonomy-derived label
definitions are retained in the classification request, not reconstructed
from later configuration. It uploads two
independent provider artifacts even after failure. Each has a complete
standalone report with its source and the same provider section used in the
combined Summary. GLiNER extraction and classification keep independent outcomes:
failure of either does not hide the other's successful evidence. Missing
native output is not manufactured. The
[dispatch guide](run-spacy-tests.md#inspect-the-results) describes partial,
empty, not-requested, failed and oversized results, and
[pure regeneration](run-spacy-tests.md#regenerate-reports-without-inference)
uses saved native files without loading later configurations or a provider
runtime. The report does not establish recognition quality, parallel native
inference, throughput or news-pipeline integration. The
[dispatch guide](run-spacy-tests.md#select-the-ref-and-inputs) owns task
selection from the active taxonomy.

The [caller configuration](run-spacy-tests.md#select-the-ref-and-inputs)
owns the ordered entity descriptions, optional native event structure and
explicit output flags. Its Zod v4 configuration (`CallerSettingsSchema`) is
validated before the GLiNER requests, with no second entity vocabulary or extra
inference operation. The committed reporting profile requests detailed evidence;
provider defaults remain compact. Inspect candidate bindings and present
metadata, not just row counts. A successful empty/omitted record root is
different from not requested, failed or malformed evidence. Regeneration
uses only saved native requests/results and never loads this configuration.

## Start the standalone providers

After preparing each Linux environment and its configured model assets:

```bash
uv run --project services/text_analysis/spacy --no-sync python -m text_analysis --root .
uv run --project services/text_analysis/gliner --no-sync python -m gliner_api --root .
```

Each command binds its dedicated loopback listener from
`config/text-analysis/settings.json` (`127.0.0.1:3020`) and
`config/text-analysis/gliner/settings.json` (`127.0.0.1:3021`).

## See also

- [Dispatch and results](run-spacy-tests.md)
- [Gate ownership and local execution boundary](run-the-gates.md)
- [Complete-application hosting](../architecture/local-api-host.md)
- [Native GLiNER lifecycle](../architecture/text-analysis/gliner-api.md)
- [Exact GLiNER API contract](../reference/gliner-api.md)
