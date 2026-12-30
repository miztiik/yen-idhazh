# How Kurious is put together

**Last Updated**: 2026-12-29

What runs where when a reader asks Kurious, what does it read, and what does it
keep? Kurious is what readers call the chat at `/curious-chat/`
(`browser.name`). No server takes part. The same design as interactive pages:
[How Kurious answers](../../concepts/curious-chat/index.html), served by the site
under `/docs/`.

## One question, start to end

```mermaid
%%{init: {"theme": "base", "themeVariables": {"fontFamily": "sans-serif", "primaryColor": "#f8fafc", "primaryTextColor": "#1f2937", "primaryBorderColor": "#64748b", "lineColor": "#64748b", "textColor": "#1f2937", "clusterBkg": "#f8fafc", "clusterBorder": "#94a3b8", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TD
  ASK["Reader's question"] --> RULES["Page: rules read its kind and days"]
  RULES --> PLAN["Chat worker: read the intent, plan searches"]
  PLAN --> FIND["Page: rank by meaning and headline words, then merge"]
  SITE[("Published headlines, summaries and vectors")] --> FIND
  FIND --> RANK["Helper worker: rerank"]
  RANK --> WRITE["Chat worker: write from the kept stories"]
  RANK -.->|"no story answers"| SHOW
  WRITE --> SHOW["Page: clean and show the answer"]
  SHOW --> CHECK["Helper worker: check each claim"]
  CHECK --> NEXT["Chat worker: suggest next questions"]
  NEXT --> KEEP[("Tab memory: trace, scores and thumbs")]
  HOST["Model host"] --> CACHE[("Browser cache: model files")]
  CACHE --- WRITE

  classDef stage fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#1f2937;
  classDef ledger fill:#eff6ff,stroke:#1d4ed8,stroke-width:1.5px,color:#1e3a8a;
  classDef ext fill:#faf5ff,stroke:#7e22ce,stroke-width:1.5px,stroke-dasharray:5 3,color:#581c87;

  class ASK,RULES,PLAN,FIND,RANK,WRITE,SHOW,NEXT,CHECK stage;
  class SITE,KEEP,CACHE ledger;
  class HOST ext;
```

A count stops after the search, small talk stops after the rules or the plan,
and a question no story answers stops after reranking with "I don't
know"; [the five stages](how-a-digest-answer-is-written-and-checked.md#five-stages)
say which work each kind skips.

## What runs where

| Part | Thread | Model and runtime | Detail |
| --- | --- | --- | --- |
| Rules, date words, story choice, the prompt, the shown answer | Page | None | [Story choice](how-a-reader-asks-the-digest.md) |
| Ranking by meaning | Page | The search encoder, all-MiniLM-L6-v2 | [The encoder](the-on-device-encoder-and-its-vectors.md) |
| Planning, writing and suggesting | Chat worker | The chosen chat model, Transformers.js on WebGPU or the CPU | [Models](how-a-readers-browser-loads-a-chat-model.md) |
| Reranking and checking | Helper worker | A MiniLM cross-encoder and a DeBERTa entailment model, on the CPU | [Helpers](how-a-readers-browser-loads-a-chat-model.md#the-helper-models) |

The code is [`packages/curious-chat`](../../../packages/curious-chat), which
names no browser page, and [`frontend/src/lib/chat/`](../../../frontend/src/lib/chat),
which runs the workers.

## What it reads

The published month indexes, their search vectors and the day payloads, the same
files the reading pages and the archive search use. Model files come from
`browser.model_host` into the browser's cache, only after the page names their
size and the reader sends a question.

## What it keeps

The conversation, its thumbs and its events stay in the tab until a reload or
"New chat". The browser keeps the model files, the model choice and a note of
loads that closed the tab. A file leaves the tab only when the reader chooses
"Save this conversation";
[what it records](how-a-readers-browser-loads-a-chat-model.md#what-is-recorded).

## The trust boundary

Story text is web text, so the controls are in code:

- It is cleaned, one line per field, and fenced before a model reads it, and its
  bracketed numbers cannot pose as citations ([writing](how-a-digest-answer-is-written-and-checked.md#write)).
- The model has no tools, and its restated question and searches are used only
  past [guards](how-a-digest-answer-is-written-and-checked.md#query).
- The answer is drawn as text with bold and italics, never as the model's
  markdown or HTML, with
  [addresses removed](how-a-digest-answer-is-written-and-checked.md#what-the-reader-sees).
- A suggested question is offered only past
  [guards](how-a-digest-answer-suggests-the-next-question.md#what-is-offered),
  and is asked only when the reader taps it.
- A story's Ask link carries a date and an item id, never words, so a crafted
  link cannot put text in front of the model.

## Design rationale

### The reader's browser does the work

The site is static files, so there is nowhere to send a question, and a reader's
words never leave the device. The cost is a download of hundreds of megabytes,
and a weaker device runs a smaller model.

### Models in workers, rules on the page

The chat model and the helpers each run in a worker of their own, so the page
stays responsive while they work, a CPU answer can be stopped by ending its
worker, and choosing another chat model leaves the helpers loaded. Rules, story
choice and the prompt cost little and stay on the page, where the site's loaders
and search encoder already are.

The other choices are recorded where they act: the
[model weights, the worker's policy and the one library](how-a-readers-browser-loads-a-chat-model.md#design-rationale),
[fused headline words](how-a-reader-asks-the-digest.md#design-rationale), and
[fresh prompts, whole summaries and entailment](how-a-digest-answer-is-written-and-checked.md#design-rationale).

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which stories an answer reads.
- [How a digest answer is written and checked](how-a-digest-answer-is-written-and-checked.md) - the prompt, the shown answer and its scores.
- [How a digest answer suggests the next question](how-a-digest-answer-suggests-the-next-question.md) - what may be asked next.
- [Which model answers on a reader's device](how-a-readers-browser-loads-a-chat-model.md) - models, loading and stopping.
- [What the chat models score on the case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md) - how good the answers are.
- [The HTML docs pages](../../reference/html-docs-pages.md) - how the interactive pages are built.
