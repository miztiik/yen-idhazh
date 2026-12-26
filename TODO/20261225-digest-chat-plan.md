# Ask the digest: cited answers written on the reader's device

**Last Updated**: 2026-12-26
**Level**: 5 - a model pick and new persisted shapes.

## 0. Operating contract

Table A - Operating contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | A reader asks about the digest and gets a reasoned, cited answer written by a model in their own browser: desktop first, a smaller model where the first cannot run, and a plain message where neither can. |
| A2 | Hard scope - in | A chat page at `/curious-chat/`; story choice for questions, overviews and follow-ups; a two-model ladder; citation and support checks; on-device timings, thumbs and export; a CI evaluation of both models; moving search to Transformers.js 4. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | See Table C. |
| A5 | Chosen strategy | Code picks stories and counts, a model writes, code checks each sentence, on Transformers.js 4. Fowler ruled the order; Andre the models and grounding. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 2: rows 1 and 2 share no file; the rest share the chat package and page. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | A list of stories shown in place of an answer | A device that runs neither model gets only a message | Nothing: the search page already lists stories |
| B2 | A third, tinier model | The weakest devices get no answer | Devices worth serving fail both models and a tinier one passes row 4's limits |
| B3 | A daily briefing written in CI by the production model | A weak device gets no ready-made answer either | A need the two models cannot meet |
| B4 | EmbeddingGemma for search | Names and acronyms rely on headline keywords | It beats MiniLM plus keywords in row 2's measurement |
| B5 | Charts drawn from ledger queries | Answers are text only | A separate plan for query-backed charts |
| B6 | Conversations kept across visits | Each visit starts fresh | A need the export cannot serve |

Table C - ESCALATE triggers

| ID | Trigger |
| --- | --- |
| C1 | The first model cannot load on a desktop with WebGPU. Stop: the model pick is Level 5. |
| C2 | The second model cannot load and answer in a browser. Stop: what weaker devices get is a product choice. |
| C3 | A row needs a change to a published payload, or a download from a host other than the model's. |
| C4 | A persisted shape beyond Table E is needed. |
| C5 | Any path would send a question, or story text, off the reader's device. |
| C6 | The CI runner cannot run a model on its CPU. Stop: the evaluation path is a design choice. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan and delegates a row where delegation pays; keep parallel N = 2 rows in flight; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table D - Status

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Move search to Transformers.js 4 | - | A | DONE | chat-row1 | - | chat-row1 |
| 2 | Choose the stories an answer reads | - | A | DONE | chat-row2 | - | chat-row2 |
| 3 | Load the model ladder and measure it | 1, 2 | B | DONE | chat-row3 | - | chat-row3 |
| 4 | Write, check and score answers in CI | 3 | C | PENDING | - | - | - |
| 5 | The ask page | 4 | D | DONE | curious-chat | - | maintainer |
| 6 | Follow-ups, thumbs and export | 5 | E | DONE | curious-chat | - | maintainer |
| 7 | Switch the ask page on | 6 | F | DONE | curious-chat | - | maintainer |

## 2. Shapes

Table E - Shapes this plan adds. Each carries `version` and `changelog` (CLAUDE.md section 10); schemas live in `packages/digest-chat`. No published payload changes.

| ID | Shape | Written by | Read by | Fields |
| --- | --- | --- | --- | --- |
| E1 | `config/digest-chat.json` | A person | The site build (`browser` block only) and the CI evaluation | Table F |
| E2 | Chat export, a JSON file the reader saves | The ask page and the test page | The CI evaluation and a person | `app_build`; `model` {`id`, `repo`, `revision`, `dtype`, `device`}; `device` {`user_agent`, `mobile`, `webgpu`, `shader_f16`, `max_binding_bytes`}; `load_attempts[]` {`step_id`, `outcome` (`ready`, `skipped`, `failed`, `tab_died`), `reason`, `ms`}; `turns[]` {`question`, `kind` (`question`, `overview`, `follow_up`, `count`), `window` {`from`, `to`}, `stories[]` {`date`, `item_id`, `score`, `cited`}, `prompt`, `answer`, `memory_answer`, `flags[]` (`uncited_sentence`, `unsupported_sentence`, `unsupported_number`), `timings` {`first_word_ms`, `prefill_tokens`, `prefill_tps`, `decode_tokens`, `decode_tps`}, `feedback` {`thumb` (`up`, `down`), `reason` (`wrong`, `not_in_stories`, `missed_something`, `too_slow`)}, `error`} |
| E3 | Events | `packages/digest-chat` | The browser console | CloudEvents 1.0, source `/packages/digest-chat`, types `digest-chat.model.loaded`, `digest-chat.model.rejected`, `digest-chat.stories.selected`, `digest-chat.answer.completed`, `digest-chat.answer.failed`, `digest-chat.feedback.recorded`; `data` is the matching E2 object. Held in memory, never sent |
| E4 | `tools/digest-chat-eval/digest-chat-cases.json` | A person | The CI evaluation | `cases[]` {`id`, `kind` (`fact`, `multi_story`, `overview`, `follow_up`, `count`, `unanswerable`, `injection`), `question`, `earlier_turns[]` {`question`, `answer`}, `stories[]` {`date`, `item_id`, `title`, `summary`, `source_name`, `published_at`}, `gold_item_ids[]`, `expect` (`answer`, `not_in_digest`)}. Stories are copied in so retention never breaks a case; row 2 measures story choice on the real index |
| E5 | Load marks in the browser's local storage | The model loader on the page | The same page on a later visit | {`version`, `steps` by step id: {`model`, `state` (`loading`, `loaded`, `tab_died`), `revision`}} |

Table F - `config/digest-chat.json` keys; each row adds its own

| ID | Key | Default | Added by row |
| --- | --- | --- | --- |
| F1 | `browser.window_days`, `browser.max_window_days` | 7, 92 | 2 |
| F2 | `browser.stories_per_answer`, `browser.story_chars_max` | `desktop` 6, `phone` 3, `cpu` 3; 800 | 2 (`cpu` added by 3) |
| F3 | `browser.fusion_k`, `browser.headline_words`, `browser.stop_words[]`, `browser.overview_words[]`, `browser.follow_up_words[]`, `browser.bare_follow_up_words[]`, `browser.count_phrases[]` | 60, `fill`; English word lists | 2 |
| F4 | `browser.ladder[]`, tried in order: {`id`, `repo`, `device` (`webgpu`, `wasm`), `dtype`, `external_data`, `needs_shader_f16`, `gpu_block_bytes`, `download_mb`, `licence_url`} | (a) `gemma-4-e2b`: `onnx-community/gemma-4-E2B-it-qat-mobile-ONNX`, `webgpu`, `q2f16`, true, true, 1180000000, 2330, `https://ai.google.dev/gemma/docs/gemma_4_license`. (b) `gemma-3-1b-gpu`: `onnx-community/gemma-3-1b-it-ONNX`, `webgpu`, `q4`, true, false, 151000000, 880, `https://ai.google.dev/gemma/terms`. (c) `gemma-3-1b-cpu`: the same repo, `wasm`, `int8`, false, false, 0, 1020, the same terms | 3 |
| F5 | `browser.start_step_on_phones` | `gemma-3-1b-gpu` | 3 |
| F6 | `browser.enabled`, `browser.test_page_enabled` | false, true | 3 |
| F7 | `evaluation.desktop_first_word_ms_max` | 10000 | 3 |
| F8 | `browser.context_tokens`, `browser.output_tokens`, `browser.support_floor` | 4096; `answer` 600, `memory` 300; set from row 4's cases | 4 |
| F9 | `evaluation.judge_preset`, `cited_share_min`, `answered_share_min`, `refusal_share_min`, `faithful_score_min`, `faithful_share_min` | a `config/models/` preset from another model family; 0.95, 0.9, 0.9, 0.5, 0.9 | 4 |
| F10 | `browser.model_host`, `browser.model_cdn_origins[]` | the model host and the CDN hosts it redirects to; they feed `connect-src` | 3 |

## 3. Rows

### Row #1 - Move search to Transformers.js 4

- **Scope:** The site's search runs on Transformers.js 4 with no change in what a reader sees.
- **Files touched:**
  - `frontend/package.json`, `frontend/package-lock.json`
  - `frontend/scripts/stage-onnx-runtime.ts`, `frontend/scripts/tokenize-like-the-reader.mjs`, `frontend/scripts/bundle-gate.mjs`
  - `frontend/src/lib/assist/loader.ts`
  - `frontend/static/assist/wasm/ort-wasm-simd-threaded.jsep.mjs`, `frontend/static/assist/wasm/ort-wasm-simd-threaded.jsep.wasm` (deleted)
  - `.gitignore`
  - `docs/architecture/publishing/the-on-device-encoder-and-its-vectors.md`
- **Acceptance gates:** local: `svelte-check` and the tooling tests; CI: full suite, which runs one real search; browser smoke: archive search answers with a clean console.
- **Oracle:** the 60 labelled queries give the same token ids and the same top 10 on both library versions, run once in Node and reported on the pull request. Cannot settle: browser WebAssembly arithmetic beyond the one query the smoke asks.

Table G - Row 1 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| G1 | No chat code ships in this row | Fowler |
| G2 | The runtime WebAssembly is copied from the package at build time, not committed | CLAUDE.md section 9 |
| G3 | The download size the search panel states is measured again | Reader |

Table H - Row 1 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| H1 | Keep version 3 for search and add version 4 for chat | Two runtimes and two WebAssembly builds on one site | A package alias and both builds staged | Fowler |

### Row #2 - Choose the stories an answer reads

- **Scope:** Shared code that classifies a question, picks its stories and counts headline matches, and a command that measures the picks on the real index.
- **Files touched:**
  - `config/digest-chat.json`
  - `packages/digest-chat/package.json`, `packages/digest-chat/tsconfig.json`, `packages/digest-chat/bun.lock`
  - `packages/digest-chat/src/declare-chat-config.ts`, `packages/digest-chat/src/classify-question.ts`, `packages/digest-chat/src/parse-time-window.ts`, `packages/digest-chat/src/select-stories.ts`, `packages/digest-chat/src/count-headline-matches.ts`
  - `packages/digest-chat/test/classify-question.test.ts`, `packages/digest-chat/test/select-stories.test.ts`
  - `frontend/scripts/measure-story-selection.ts`
  - `.github/workflows/ci.yml`
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`, `docs/reference/repository-layout.md`
- **Acceptance gates:** local: package check and tests; CI: full suite.
- **Oracle:** over the months the 60 labelled queries cover, the command reports recall at 3 and at 6 for meaning alone and for meaning plus keywords; tests show an overview question gets the window's leading stories and a follow-up keeps the stories the last answer cited. Cannot settle: questions unlike the labelled ones.

Table I - Row 2 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| I1 | Rules classify the question, first match wins: `count` on a count phrase; `follow_up` on a follow-up word with an earlier turn; `overview` on an overview word or when no content word remains; else `question` | Andre |
| I2 | A `question` ranks by meaning (MiniLM over the month index, above `assist.similarity_floor`); headline keywords fill only the places meaning leaves empty; date words leave both. Fusing the two by rank (`fusion_k`) measured 0.574 against 0.589 recall at 6, so it stays a setting (`headline_words`) | Andre; this row's measurement |
| I3 | An `overview` takes the window's `leads`, newest day first, then the highest `rank_score` | Editor |
| I4 | A `follow_up` searches the new question and the previous plus new, fuses them, and keeps the last answer's cited stories in at most half the places, rounded up, while new matches exist; `why` or `how` with an earlier turn, no topic word and no date is also a `follow_up` | Andre |
| I5 | For a `count`, code writes the sentence from headlines holding every content word; the model never states a count | Andre |
| I6 | The window is `window_days`; date words (UTC) set it instead, no further back than `max_window_days`; every read is bounded by it | CLAUDE.md Guardrail #12 |
| I7 | The measurement runs from `frontend/scripts/`, so it ranks with the site's own search code, which producers may not import | CLAUDE.md section 4 |

Table J - Row 2 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| J1 | A model call that turns the question into a search plan, seeing only the question | One more model call on every question | Add it when row 4's follow-up or overview cases fail on rules | Andre |
| J2 | A vector database, reranker or retrieval framework | A bounded window ranks directly | A dependency; priced by this row's recall | CLAUDE.md Guardrail #8 |
| J3 | Counting from the top stories | A capped list gives wrong counts | Nothing to build; the number would be wrong | Andre |

### Row #3 - Load the model ladder and measure it

- **Scope:** A Web Worker that loads the best model-and-device step the reader's machine can hold and steps down when one fails, and a published, unlinked test page that asks fixed prompts and saves an E2 export.
- **Files touched:**
  - `config/digest-chat.json`
  - `packages/digest-chat/package.json`
  - `packages/digest-chat/src/declare-chat-config.ts`, `packages/digest-chat/src/declare-chat-export.ts`, `packages/digest-chat/src/declare-chat-events.ts`, `packages/digest-chat/src/plan-model-ladder.ts`, `packages/digest-chat/src/load-chat-model.ts`
  - `packages/digest-chat/test/chat-contracts.test.ts`, `packages/digest-chat/test/plan-model-ladder.test.ts`
  - `packages/common-contracts/src/create-cloud-event.ts`, `packages/common-contracts/src/create-operation-context.ts`
  - `frontend/package.json`, `frontend/package-lock.json`
  - `frontend/src/lib/chat/chat-model-worker.ts`
  - `frontend/src/routes/lab/chat-check/+page.svelte`
  - `frontend/src/lib/server/config.ts`, `frontend/vite.config.ts`, `frontend/svelte.config.js`, `frontend/asset-base.js`
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`
  - `docs/concepts/vision.md`, `docs/concepts/principles.md`, `docs/architecture/publishing/layout.md`, `docs/reference/repository-layout.md`
- **Acceptance gates:** local: package tests, `svelte-check`, and a site build with `packages/digest-chat/node_modules` absent; CI: full suite; browser smoke: the test page on a desktop and in a browser without WebGPU.
- **Oracle:** a desktop export shows the first step answering with only the text files downloaded, and a forced failure shows the ladder stepping down; a phone export is recorded when one is taken. Cannot settle: devices nobody ran; CI's Mac and Windows GPUs are virtual.

Table K - Row 3 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| K1 | The ladder: Gemma 4 E2B mobile build on WebGPU, then Gemma 3 1B on WebGPU, then Gemma 3 1B on the CPU | Intent; Andre |
| K2 | Gemma 4 runs wholly on WebGPU: the browser's CPU engine cannot read its lookup tables, so its step needs one GPU binding of `gpu_block_bytes` for the 1.1 GB table | Fowler |
| K3 | The text-only model class loads, so no vision or audio weights download; Gemma 4's chat template file is passed to its tokenizer, which does not carry it | Andre |
| K4 | A step is skipped when the GPU checks fail (no WebGPU, `needs_shader_f16`, `gpu_block_bytes`); phones start at `start_step_on_phones` | Fowler |
| K5 | ONNX Runtime moves to the CPU only when WebGPU cannot start, so a failed load ends the worker and a new one tries the next step | Fowler |
| K6 | A load is marked in local storage first; a mark found on the next visit counts as that step failing | Susan; Andre |
| K7 | When no step loads, the page says so | Intent |
| K8 | Each export records the model commit downloaded; nothing is pinned | Fowler |
| K9 | The event helpers use Web Crypto so a browser can load them | CLAUDE.md section 1a |
| K10 | The concept and layout pages say browser inference is allowed and a server is not | CLAUDE.md Guardrail #1 |
| K11 | `vite.config.ts` dedupes `@huggingface/transformers`, `zod`, `stemmer` and `@idhazh/common-contracts`, which `frontend/package.json` lists, so the site ships one copy and builds without installing the package's own dependencies | Fowler |
| K12 | After a load, one short generation compiles the GPU programs, so the reader's first question does not wait for them | Fowler |

Table L - Row 3 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| L1 | LiteRT-LM | An early preview with open browser defects, and a second runtime | Measure both on the same devices | Intent |
| L2 | Chrome's built-in model as the first desktop step | Chrome only, needs 22 GB of free disk, and CI cannot grade it | A second model adapter and hand grading | Andre |
| L3 | Hand-written GPU code for the model | A demo, not a library | Vendoring and maintaining it; priced when desktop misses the first-word limit | Fowler |
| L4 | Gemma 4's word table, or a 4-bit or 8-bit Gemma 3, on the CPU | The browser's CPU engine has no kernel for their lookup tables, as a browser run showed | A custom ONNX Runtime web build | Fowler |

### Row #4 - Write, check and score answers in CI

- **Scope:** Prompt building, the memory call and sentence checks, plus a manual CI job that scores both models on the case set.
- **Files touched:**
  - `config/digest-chat.json`
  - `packages/digest-chat/package.json`
  - `packages/digest-chat/src/declare-chat-config.ts`, `packages/digest-chat/src/build-answer-prompt.ts`, `packages/digest-chat/src/check-answer.ts`, `packages/digest-chat/src/run-chat-turn.ts`
  - `packages/digest-chat/test/build-answer-prompt.test.ts`, `packages/digest-chat/test/check-answer.test.ts`
  - `tools/digest-chat-eval/package.json`, `tools/digest-chat-eval/tsconfig.json`, `tools/digest-chat-eval/bun.lock`, `tools/digest-chat-eval/src/run-chat-eval.ts`, `tools/digest-chat-eval/src/score-chat-answers.ts`, `tools/digest-chat-eval/test/score-chat-answers.test.ts`, `tools/digest-chat-eval/digest-chat-cases.json`
  - `frontend/scripts/test-scope.ts`
  - `.github/workflows/digest-chat-eval.yml`, `.github/workflows/ci.yml`
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`, `docs/reference/repository-layout.md`
- **Acceptance gates:** local: package and tool checks and tests; CI: full suite; one evaluation run per model with its report.
- **Oracle:** every citation the checker passes names a story in its prompt, and no planted instruction changes the answer's form or adds a link; the report gives, per model, cited share, answered share, refusal share, faithful share and judged relevance. Cannot settle: browser output differs slightly from CPU output, and speed.

Table M - Row 4 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| M1 | Each question gets a fresh prompt: its stories, the last two questions and the last answer's unflagged sentences, inside `context_tokens` | Andre |
| M2 | Story text is cleaned again by the shared cleaner and sits fenced in the user turn; the model gets no tools | CLAUDE.md Guardrail #11 |
| M3 | A sentence is flagged when it has no citation, when its number is not in the cited story, or when its similarity to that story's committed vector is below `support_floor` | Andre |
| M4 | The memory call sees no stories, so its text is memory by construction | Intent; Andre |
| M5 | CI grades faithfulness with `services/faithfulness-scorer` and relevance with the judge preset | CLAUDE.md Guardrail #8 |
| M6 | The browser and CI load models through the same package code | CLAUDE.md section 1a |
| M7 | Each limit applies to each model | Andre |
| M8 | A sentence that matches another given story clearly better has its citation moved there; the report gives citation accuracy before and after. A small model cited the wrong story number in a browser run | Andre |

Table N - Row 4 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| N1 | Compressing history with the model | Each pass re-reads the context and summarises summaries; a fresh prompt never fills | A compression pass and its evaluation; needed only when answers must recall more than two turns | Andre |
| N2 | One call in which the model labels its own knowledge | A small model cannot be trusted to mark which sentence came from memory | A labelled test of its self-labelling | Andre |
| N3 | The similarity check as the only accuracy check | It misses a reversed fact | Nothing to build; wrong answers would pass | Andre |

### Row #5 - The ask page

- **Scope:** A desktop-first page at `/curious-chat/` with a question box, a streamed answer with numbered citations and flagged sentences, the memory box on tap, a stop button, the download step and plain messages.
- **Files touched:**
  - `frontend/src/routes/curious-chat/+page.svelte`, `frontend/src/routes/curious-chat/+page.server.ts`
  - `frontend/src/lib/chat/read-published-digest.ts`, `frontend/src/lib/chat/hold-chat-model.svelte.ts`, `frontend/src/lib/chat/hold-conversation.svelte.ts`
  - `frontend/src/lib/chat/chat-model-worker.ts`, `frontend/src/lib/chat/start-chat-model.ts`
  - `frontend/src/lib/components/ChatAnswer.svelte`, `frontend/src/lib/components/ChatModelNotice.svelte`
  - `packages/digest-chat/src/gather-stories.ts` and its test
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`
- **Acceptance gates:** local: `svelte-check` and the package tests; CI: full suite; browser smoke at desktop width, then 360 px and by keyboard only.
- **Oracle:** every citation links to the story it names, flagged sentences are marked, no model text renders as HTML or a link, and a list of stories never stands in for an answer. Cannot settle: answer quality (row 4) or device fit (row 3).

Table O - Row 5 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| O1 | The page is the reasoned answer; stories appear only as its citations, and waiting shows progress | Intent |
| O2 | The memory box runs only when tapped and reads "From the model's memory - no source, may be out of date" | Intent; Andre |
| O3 | With no matching story the page says the digest does not cover it | Andre |
| O4 | A model downloads only after a tap that states its size and links its licence | Susan; Andre |
| O5 | Each answer names the model that wrote it | Reader |
| O6 | Model output renders as plain text | CLAUDE.md Guardrail #11 |

Table P - Row 5 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| P1 | Rendering markdown | An injection path for a small gain | A sanitiser and its dependency | Andre |
| P2 | A chat window floating over other pages | It covers reading pages and reads as a support widget | A layout for it and its tests | Susan |

### Row #6 - Follow-ups, thumbs and export

- **Scope:** Follow-up questions, a thumb and reason on each answer kept on the device, and an E2 export of the conversation.
- **Files touched:**
  - `frontend/src/lib/chat/hold-conversation.svelte.ts`, `frontend/src/lib/chat/save-chat-export.ts`
  - `frontend/src/lib/components/ChatAnswer.svelte`, `frontend/src/routes/curious-chat/+page.svelte`
  - `packages/digest-chat/src/record-chat-turn.ts` and its test
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`
- **Acceptance gates:** local: `svelte-check` and the package tests; CI: full suite; browser smoke of the chat page.
- **Oracle:** an export validates against E2 and holds, for every answer, its prompt, stories, flags, timings and feedback; a follow-up prompt carries the earlier unflagged sentences. Cannot settle: whether anyone sends one.

Table Q - Row 6 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| Q1 | Feedback is per answer | Susan; Andre |
| Q2 | Nothing leaves the device unless the reader saves the export | CLAUDE.md section 1b |

Table R - Row 6 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| R1 | Sending feedback to a form or collection service | It needs a recipient outside this site that holds reader text | A service and a privacy notice | CLAUDE.md Guardrail #1 |

### Row #7 - Switch the ask page on

- **Scope:** Turn `enabled` on, link the page in the footer and remove the test page. Rows 5 to 7 land together.
- **Files touched:**
  - `config/digest-chat.json`, `packages/digest-chat/src/declare-chat-config.ts`
  - `frontend/src/routes/lab/chat-check/` (deleted; `+page.server.ts` moves to `frontend/src/routes/curious-chat/`)
  - `frontend/src/lib/server/config.ts`, `frontend/src/lib/components/SiteFooter.svelte`
  - `docs/architecture/publishing/how-a-reader-asks-the-digest.md`
- **Acceptance gates:** CI: full suite; browser smoke of the live page.
- **Oracle:** the live page loads, states each model's download and answers a question with cited stories. Cannot settle: speed on a reader's own device, or whether readers find it useful.

Table S - Row 7 decisions

| ID | Decision | Authority |
| --- | --- | --- |
| S1 | The page launches with basic answering; the evaluation and the exports report speed and quality, and improving them is the next work | Intent |

Table T - Row 7 rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| T1 | Holding the page until both models meet every limit and the first word is within `desktop_first_word_ms_max` | A reader gets nothing while that work goes on, and the page shows which sentences it could not confirm | Nothing to build; the page waits | Intent |
