# What the digest payload costs to grow

**Last Updated**: 2026-12-25

The Pipelines panel leads with measured digest payload bytes per published
article. Its publishing-day estimate applies to the digest payload only.
[Site weight](../../reference/site-weight.md#growth-estimates) owns the
separate questions about the built site.

## What is measured

The Publisher records `site_bytes` and `site_files` from the public inventory
for `frontend/public/digest/`, after accounting for the candidate day and
charts but before replacing `run.json`. An existing manifest counts at its
exact base size; a first run does not count its own new manifest. A retry
remeasures against its new base. The Console uses the
last run per digest day from the existing bounded manifest read. Published
article counts come from the corresponding digest payloads, not planned or
attempted work. Missing size values stay unknown.

Each day in the selected window contributes a cost only if it published an
article and both its size and its preceding held manifest's size were
recorded. The predecessor can be outside the selected window. The daily
change divided by articles published on that day gives a signed cost.
Decreases remain readable below the chart; unmeasured days are gaps.
The chart leads with the median and marks distances greater than the
root-mean-square distance from that median. One paired day has no measured
spread. The size delta needs measurements at both selected-window endpoints.

## Estimated publishing days

Use the latest valid dated size in the held manifests, ordered by when the
measurement was recorded, not by digest date. Starting from that dated size,
divide the remaining bytes to the existing 1 GiB reference by the median
bytes per article times the median article count per publishing day. Both
medians use the same paired measurement days, including measured decreases.
Say which size was recorded and on what UTC day. No dated size or no positive
growth rate means no estimate. At or above the reference, state that fact
instead of printing a negative duration.

## Design rationale

Calendar years would require knowing how often publication happens. The
deployed site includes assets other than the digest, so this estimate cannot
say when a deployment would exceed its limit. Comparing to the reference
only describes growth of the payload tree; the actual build check is
independent.

## See also

- [Pipelines readings](what-the-pipelines-route-draws.md)
- [Run manifest contract](../../../packages/common-contracts/src/schemas/digest-run-manifest.schema.ts)
- [Site size check](../../how-to/run-the-gates.md#the-frontend-gates)
