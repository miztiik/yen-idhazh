# Architecture overview

**Last Updated**: 2026-12-28

How the whole system fits together, in one page. Every box here has a deeper
document behind it; this page exists so you can find the right one.

## The shape

Two halves that never call each other. They meet only through committed files.

```mermaid
flowchart LR
 subgraph src["Sources"]
 F1["The curated feeds<br/>config/sources.json"]
 end

 subgraph ci["services/ and backend/ - Content refresh, on the UTC schedule in digest.yml"]
 direction TB
 P["planner<br/><i>fetch, extract, rank and dedupe</i>"]
 W["work shards<br/><i>summarize, score, decide a visual</i>"]
 AS["assemble<br/><i>build the day payload</i>"]
 P --> W --> AS
 end

 subgraph repo["The repository - the only interface"]
 direction TB
 D1["frontend/public/digest/&lt;Y&gt;/&lt;M&gt;/&lt;D&gt;/digest.json"]
 D2["...&lt;item_id&gt;.json"]
 D3["state/raw/summary-quality-evals/"]
 end

 subgraph fe["frontend/ - GitHub Pages"]
 direction TB
 B["prerender at build time<br/><i>home, archive, scores, console</i>"]
 S["a day page<br/><i>fetches the JSON in the browser</i>"]
 end

 F1 --> P
 AS --> D1 & D2 & D3
 D1 & D2 & D3 --> B
 D1 & D2 -->|"at read time"| S

 style ci fill:#eef2ff,stroke:#4c6ef5
 style fe fill:#f0fdf4,stroke:#16a34a
 style repo fill:#fefce8,stroke:#ca8a04
```

**Neither `services/` nor `backend/` runs at read time, and `frontend/` calls neither.** The
repository is the interface. That is what makes the published site plain files
and the pipeline replayable.

## What each stage owns

| Stage | Input | Output | Owns |
| --- | --- | --- | --- |
| planner | feed list | `selected-articles.json`, a workflow artifact that is never committed | Which URLs get worked today, their order and their worker. The TypeScript `plan-feed-ingestion` job; loads no model. |
| `work` | the planner's file, the articles assigned to one worker | `*.article.json`, `*.summary.json`, `*.eval.json`, `*.health.json` | Summarizing and scoring the articles the planner already fetched and sanitised. |
| `work` | the planner's file, the articles assigned to one worker | `*.article.json`, `*.summary.json`, `*.eval.json`, `*.health.json`, `*.visual.json` | Summarizing and scoring the articles the planner already fetched and sanitised, and deciding whether each gets a picture ([visuals](publishing/visuals.md)). |
| `assemble` | everything above | `digest.json`, `run.json`, ledger rows | The published day. |

Every stage is invocable on its own with a file in and a file out. A stage that
could only run inside the whole pipeline could not be tested. The job-by-job
layout of one run, with the canary jobs that test it, is in
[the pipeline loop](../concepts/pipeline-loop.md#one-digest-run-job-by-job).

## Asking the digest

The chat page answers questions about the digest in the reader's own browser. It
reads the same committed files as the rest of the site, and its models come from
the model host only when a reader asks; no server runs.

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  HOST["Model host"] -->|"chat model and two helpers"| BROWSER

  subgraph BROWSER["The reader's browser"]
    ASKED["A question"] --> QUERY["Query: rules pick the kind,<br/>the chat model adds a search query"]
    QUERY --> RETRIEVE["Retrieve: up to 30 stories<br/>by meaning and headline words"]
    RETRIEVE --> RERANK["Rerank: the reranker keeps the best"]
    RERANK --> REASON["Reason: the chat model writes a draft<br/>from the stories' closest sentences"]
    REASON --> RESPOND["Respond: the verifier checks each claim"]
    RESPOND --> SHOWN{"A claim supported?"}
    SHOWN -->|"Yes"| ANSWER["Show the supported claims, cited"]
    SHOWN -->|"No"| CLOSEST["Show the closest sentences and stories"]
  end

  FILES[("Committed digest files<br/>indexes, days, search vectors")] --> RETRIEVE

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef decision fill:#ecfeff,stroke:#0e7490,stroke-width:1.5px,color:#164e63;
  classDef yes fill:#f0fdf4,stroke:#166534,stroke-width:1.5px,color:#14532d;
  classDef warn fill:#fffbeb,stroke:#92400e,stroke-width:1.5px,color:#78350f;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  classDef ext fill:#faf5ff,stroke:#7e22ce,stroke-width:1.5px,stroke-dasharray:5 3,color:#581c87;

  class HOST ext;
  class ASKED,QUERY,RETRIEVE,RERANK,REASON,RESPOND stage;
  class SHOWN decision;
  class ANSWER yes;
  class CLOSEST warn;
  class FILES ledger;

  linkStyle 7 stroke:#15803d,stroke-width:1.5px;
  linkStyle 8 stroke:#dc2626,stroke-width:1.5px;
```

A count question stops after retrieval, and code writes its sentence. More:
[which stories it reads](publishing/how-a-reader-asks-the-digest.md),
[how an answer is written and checked](publishing/how-a-digest-answer-is-written-and-checked.md),
[which model loads](publishing/how-a-readers-browser-loads-a-chat-model.md) and
[how well each model answers](../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md).

## The trust boundary

```mermaid
flowchart TD
 W["a stranger's web page"] -->|"untrusted"| S["sanitize<br/><i>strip invisibles, chat tokens,<br/>HTML comments, URLs</i>"]
 S --> FENCE["fenced in the user turn<br/><i>never the system prompt</i>"]
 FENCE --> M["the model"]
 M --> SCHEMA["constrained decoding<br/><i>the shape is the control</i>"]
 SCHEMA --> PAY["a validated payload"]
 PAY --> PAGE["the page, as inert text"]

 style W fill:#fef2f2,stroke:#dc2626
 style PAGE fill:#f0fdf4,stroke:#16a34a
```

Text fetched from the open web is **data, never instruction**. It crosses the
boundary once, at extraction, and is sanitised there. The controls are the
sanitizer, the fence and the pinned output shape - not a prompt asking a model to
behave. The sanitizer lives in `packages/common-contracts/src/source-text/` with
its tests; the digest worker rejects model output that carries an address, and
the published canary day checks the reader-facing path. The chat page gives its
model the same cleaned text, fenced and without tools, and shows only claims the
stories support.

See [`sources/trust-boundary.md`](sources/trust-boundary.md).

## Contracts before logic

```mermaid
flowchart LR
 ZOD["packages/common-contracts/<br/><b>Zod schemas</b><br/><i>planner, digest and published shapes</i>"]
 PY["backend/idhazh/contracts/*.py<br/><b>Pydantic copies</b><br/><i>what the encoder study reads</i>"]
 FE["frontend/src/lib/<br/><i>imports, and small hand copies held by tests</i>"]
 ZOD --> FE
 ZOD -->|"copied by hand"| PY

 style ZOD fill:#eef2ff,stroke:#4c6ef5
 style PY fill:#eef2ff,stroke:#4c6ef5
```

Every persisted shape is declared before the logic that reads it, as a Zod schema
in `packages/common-contracts/` or beside the service that owns it,
and no generated schema file is committed. Where one side has to copy a shape,
the copy is small, hand-written, and held in step by a named test.

Each shape carries a date-stamped `version` and a `changelog` explaining every
change. A payload written by yesterday's run that today's build cannot read is a
release blocker.

See [`contracts/schemas.md`](contracts/schemas.md).

## Where a number comes from

Measured throughput, cost and quality figures live in the committed telemetry
ledgers rather than static tables, and every reading names its instrument,
model identity and host hardware ([../../CLAUDE.md](../../CLAUDE.md) Guardrail #10).
Hardware telemetry retains measured resource use and token volume, with no
hypothetical currency panel.

| Fixed property | Value | Where |
| --- | --- | --- |
| On-device search download | 36 MB | encoder + tokenizer + WASM |
| One 512px CPU image, Z-Image-Turbo | ~79 min | `ubuntu-latest`, 2026-08-23 |

Inference throughput and per-article wall clock depend on the active model,
quantisation, runtime settings and assigned runner CPU. Read current values
from the item-health, host-fingerprint and task-performance ledgers using the
methodology in [`../reference/pipeline-cost.md`](../reference/pipeline-cost.md).

## A feature the measurements ruled out

It was planned, escalated on a measured fact, and recorded here rather than left
as an unexplained gap in the roadmap.

**Generated images.** `Tongyi-MAI/Z-Image-Turbo` at bfloat16 needs 527 s per
denoising step and 9.2 GB resident on a 4 vCPU runner, so one 512x512 image costs
about 79 minutes of runner time. The second
candidate, `alpha-vllm/Anima-2.9B`, does not exist on the Hub. No step count or
resolution reaches a usable number from 527 s per step. Narrative items publish
with no visual, which is already the common answer
([`publishing/visuals.md`](publishing/visuals.md)).

## Degrade, do not fail

A missing visual, a failed extraction, an unreachable source or a scorer that
will not load degrades **that item** and records why. None of them takes down the
run. A day with failures still publishes, and says it was partial.

The one thing that is not allowed to fail quietly: an empty day. A model server
that never started used to publish zero items, which reads exactly like a quiet
news day. That now fails the build loudly.

## See also

- [`../concepts/vision.md`](../concepts/vision.md) - what this is and is not.
- [`../concepts/pipeline-loop.md`](../concepts/pipeline-loop.md) - the stages in detail.
- [`what-still-runs-in-python.md`](what-still-runs-in-python.md) - which parts of the pipeline still run in Python, and what would move them.
- [`../concepts/evaluation.md`](../concepts/evaluation.md) - how a summary is scored.
- [`../reference/github-actions.md`](../reference/github-actions.md) - workflow names and trigger classes.
- [`sources/discovery.md`](sources/discovery.md) - where stories come from.
- [`summarize/prompt.md`](summarize/prompt.md) - what the summarizer asks a model for, and where every number in that ask comes from.
- [`publishing/visuals.md`](publishing/visuals.md) - why a story gets a chart or nothing.
- [`../../CLAUDE.md`](../../CLAUDE.md) - the engineering contract.
