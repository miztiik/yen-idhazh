# Run the independent spaCy text-analysis API

**Last Updated**: 2026-12-27

How the manual reporting workflow collects one result from the standalone
spaCy loopback API at `127.0.0.1:3020`. This procedure is project-specific
because it uses the committed settings and registered `ner-tests.yml`.

## Dispatch and inspect

Follow [the text-analysis dispatch procedure](run-spacy-tests.md) for the
selected ref, profile, feature mode, source disclosure and report. For a
candidate observation, inspect one Linux run at the intended commit and compare
its saved request and response with the summary. Ordinary required pull-request
CI remains separate. A run on the default branch does not verify a different
candidate.

## Prepare and collect on Linux

Follow the [local execution boundary](run-the-gates.md#independent-text-analysis-service).
The workflow verifies the named native locks, syncs
`services/text_analysis/spacy` in its own `uv` environment, installs
`@idhazh/text-analysis-caller` with Bun and prepares the selected spaCy wheel.

The TypeScript caller (`tools/text-analysis-caller/src/run-analysis.ts`) starts
`python -m text_analysis --root .` on `127.0.0.1:3020`. It uses bounded
readiness checks, sends one spaCy analysis POST and stops the owned process
group in a `finally` path. The API's stderr pipe is drained from before
readiness through cleanup, confirming EOF and finalizing `events.jsonl` before
reporting and upload. The
[event inspection guide](run-spacy-tests.md#console-and-saved-events) owns
console mirroring and capture-failure handling.

Before startup, the caller saves an exact copy of the provider settings bytes
after validation with the strict Zod v4 contract. It renders available results
from saved request, response and settings files, and uploads one spaCy
artifact even after failure. The artifact has a complete standalone report
with its source and the same section used in the Summary. Missing native output
is not manufactured. The
[dispatch guide](run-spacy-tests.md#inspect-the-results) describes partial,
empty, not-requested and failed results.

[Pure regeneration](run-spacy-tests.md#regenerate-reports-without-inference)
uses saved native files without loading later configuration or the provider
runtime. The report does not establish recognition quality, throughput or news
pipeline integration.

Readiness and cleanup are operational steps, not inference tests. There are no
synthetic probes, warm repeats or automatic inference retries. The caller uses
HTTP rather than provider internals; the API writes no report files.

## Start the standalone provider

After preparing the Linux environment and configured model asset:

```bash
uv run --project services/text_analysis/spacy --no-sync python -m text_analysis --root .
```

The command binds the loopback listener from
`config/text-analysis/settings.json` (`127.0.0.1:3020`).

## See also

- [Dispatch and results](run-spacy-tests.md)
- [Gate ownership and local execution boundary](run-the-gates.md)
- [Complete-application hosting](../architecture/local-api-host.md)
- [Native spaCy lifecycle](../architecture/text-analysis/text-analysis-api.md)
- [Exact spaCy API contract](../reference/text-analysis-api.md)
