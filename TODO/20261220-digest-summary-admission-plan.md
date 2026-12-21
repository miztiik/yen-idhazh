# Fit Digest summary requests and keep replies readable

**Last Updated**: 2026-12-20
**Level**: 3 for A1, 2 for A2/A4/A5, 5 for the later A3 persisted Article change.

## 0. Operating contract

Table A - Operating contract

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Keep the whole prepared article when the model can answer, shorten only articles that otherwise leave no room, and keep placeholders and editorial labels out of published prose. |
| A2 | Hard scope - in | Native TypeScript Digest Work only. Ship A1 and A2 as separate PRs, A1 first. Ship A3's compatible reader before its crop writer. A4 and A5 address different reply failures and ship separately. |
| A3 | Hard scope - out | See Table B. |
| A4 | ESCALATE triggers | Before A2, correct any observed count mismatch on the serving build; do not substitute a word estimate. Pause only A3 before changing the persisted Article contract under [section 6](../CLAUDE.md#6-correction-levels); A4 and A5 do not depend on that change. Surface a real replay regression or any need to change the slot, chart, or trust boundary rather than quietly broadening the work. |
| A5 | Chosen strategy | Fowler: count on the serving model, retain one canonical excerpt if a crop is necessary, and enforce editorial containment in code. Andre: keep thinking off, use complete replies and retained facts as evidence, and change the prose request before considering stronger decoder constraints. |
| A6 | Execution | Autonomous orchestrator per `docs/how-to/execute-a-plan.md`. Parallel N = 1: rows share the request path, living docs or native tests. Fetch current `origin/main` for each new, named worktree; verify the predicates on that base. A row is done only once its CI-green PR is merged and its change is on remote `main`. Update only that row in Table C. |

Table B - Out of scope

| ID | What is out | What it costs to leave out | What would bring it in |
| --- | --- | --- | --- |
| B1 | New minimum reply length or room, fixed word-to-token ratio, and extra reply attempts | A positive but small amount of room can still end in `output_truncated`; the failure is visible rather than guessed away. | Evidence of recurrent truncation in a measured room band that justifies changing admission or adding a recovery policy. |
| B2 | Changing the model, turning thinking back on, raising the context window, or changing chart requests and their guard | The same runner and chart limits remain. | Separate evidence that the current limits cost worthwhile output and that an alternative fits the runner. |
| B3 | New dependencies, runtime pins, persisted failure codes, historical rewrites, and the standalone API | Historical labels and the standalone API are unchanged. | A named consumer that cannot use the existing error code and detail, or a separate API defect. |

Execute per docs/how-to/execute-a-plan.md: one maintainer carries the plan; keep parallel N = 1 row in flight because the request path and checks are shared; consult a persona only where two answers would lead to different code; AUTO-merge on green gates; honor the ESCALATE triggers in section 0.

## 1. Status Reckoner

Table C - Status Reckoner

| # | Row title | Depends-on | Parallel-group | Status | Worktree | PR | Subagent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | A1 - Count the exact request and identify server context refusals | - | A | DONE | digest-token-counting | - | - |
| 2 | A2 - Give the summary only the room it has | 1 | B | DONE | digest-answer-room | - | - |
| 3 | A3 - Read a saved context-cropped Article | 2 | C | DONE | digest-crop-readers | - | - |
| 4 | A3 - Prepare one fitting excerpt before saving or sending it | 3 | D | DONE | digest-crop-writer | - | - |
| 5 | A4 - Ask for grounded prose instead of a placeholder | 2 | E | DONE | digest-placeholder-replies | - | - |
| 6 | A5 - Keep editorial metadata out of reader prose | 2 | F | DONE | digest-editorial-label-guard | - | - |

## 2. A1 - Measure and label

### Row #1 - A1 - Count the exact request and identify server context refusals

- **Scope:** Count the actual summary request and preserve its payload and admission behavior when counting succeeds; label a native server context refusal accurately.
- **Files touched:**
  - `services/digest-worker/src/count-digest-prompt-tokens.ts` (new), `services/digest-worker/src/digest-model-exchange.ts`, `services/digest-worker/src/build-digest-pipeline-inputs.ts`, `services/digest-worker/src/run-digest-shard.ts`, `services/digest-worker/src/report-digest-work-budget.ts`, `services/digest-worker/src/build-digest-summary.ts`.
  - `services/model-guardrails/src/load-model-runtime.ts`, `services/model-guardrails/test/guardrails-api.test.ts`.
  - `services/digest-worker/test/digest-model-exchange.test.ts`, `services/digest-worker/test/build-digest-pipeline-inputs.test.ts`, `services/digest-worker/test/digest-shard.test.ts`, `services/digest-worker/test/produce-independent-work.ts`.
  - `docs/architecture/summarize/prompt.md`, `docs/architecture/sources/item-health.md`.
- **Acceptance gates:** Local: inspect the shared changed-test selection and run the Digest Work and model-guardrails type checks and focused transport, startup and exchange cases per the [gate guide](../docs/how-to/run-the-gates.md). Drive the bounded response reader with the existing `tests/fixtures/completions/errors/context-exceeded.json` and an in-memory `Response`; pass its typed error through the injected worker transport into the failed Summary. Cover HTTP 503, a malformed or oversized error body, missing live capacity, unchanged completion payload and loud count/usage mismatch without networked tests. CI: verify the selected native suites on the merge candidate. Observe exact parity on the serving build with a local replay or the next normal Digest run; report median count wall time per item against the median generation-call wall time for those same items, naming runner and build. Do not dispatch a publishing run to obtain it.
- **Oracle:** The known context HTTP 400 reaches `failure_detail` with safe counts and the right existing code, while the same valid request reaches the same completion payload. An injected transport cannot prove the live tokenizer matches generation.

Table D - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| D1 | Call the counting helper after `buildDigestSummaryRequest` and before send. Render its exact `messages` and `chat_template_kwargs` with `/apply-template` including the normal assistant opening. Tokenize that rendered text with `/tokenize`, `add_special: true` and `parse_special: true`; do not add BOS by hand. Reuse the template and tokenization logic already used for article-free diagnostics. Read the live `default_generation_settings.n_ctx` once from the existing shard `/props` response and require a positive safe integer on the summary exchange; missing or invalid is a startup fault. Do not substitute configured context or change the chart's inputs. | Fowler |
| D2 | Reuse completion error mapping for count requests: cancellation propagates, connection and timeout retain their codes, an invalid render/tokenizer response is `bad_shape`, and there is no approximate fallback. Compare to actual `usage.prompt_tokens`, not the reply's zero default or a count with cached tokens removed. Log counted, reported or unavailable, live window, signed room and count milliseconds; warn on disagreement or missing usage without changing A1's generation result. Keep only safe numeric diagnostics and an existing item identity. | Native Work boundary |
| D3 | Keep the existing HTTP exception message contract for shared callers. Inspect only a bounded body; decode only the allow-listed `exceed_context_size_error` type and safe integer `n_prompt_tokens` and `n_ctx`, never retain server message text in a failure. Add `context_exceeded` to the two worker unions. Only a typed HTTP 400 with that native error maps to `context_exceeded`; other HTTP errors stay `model_refused`. Use the existing ASCII failure detail, at most 500 characters: `refuser=server; counted_prompt_tokens=...; window_tokens=...; server_prompt_tokens=...; server_window_tokens=...`. Use `unavailable` for missing observations rather than made-up counts. Make the formatter accept worker refusals in A2; do not change persisted shapes. | Fowler |

Table E - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| E1 | Apply a full-reply reservation during A1 | It would newly refuse requests the native worker currently sends. | Resubmit or shorten articles that might fit with a shorter reply. | Fowler |

## 3. A2 - Use available answer room

### Row #2 - A2 - Give the summary only the room it has

- **Scope:** With thinking off, send the whole prepared article with an answer allowance limited by actual remaining room, and refuse only when no output token can fit.
- **Files touched:** `services/digest-worker/src/digest-model-exchange.ts`, `services/digest-worker/src/build-digest-summary.ts`, `services/digest-worker/test/digest-model-exchange.test.ts`, `docs/architecture/summarize/prompt.md`, `docs/architecture/sources/item-health.md`.
- **Acceptance gates:** Local: type-check Digest Work; extend the injected exchange test for full, partial and zero room, including one token of room, exact boundaries, thinking on, and a `length` finish. Compare the actual chart payload and guard inputs against the base. CI: selected native checks green on the merge candidate. Apply the paired evidence rule in Table F before closing the row; when the local run is unavailable, check the next normal run's `output_truncated`, `context_exceeded` and timeouts per recorded attempt by counted prompt/room band. Separate below the clamp boundary from clamped requests and show the denominators. Do not use production or a hosted inference call as a replay.
- **Oracle:** A complete request sends the original source with `max_tokens = min(C, W - P)` whenever that result is positive and thinking is off; zero or negative room sends no generation. The check cannot prove that a positive budget is enough for useful prose.

Table F - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| F1 | `W` is the live single-slot context, `P` is the full rendered request count, and `C` is the current `digestModelReplyLimit()`. If `W - P >= C`, send the unchanged payload. If `0 < W - P < C`, change only that summary payload's `max_tokens`. If `W - P <= 0`, return `context_exceeded`, with the worker, `P`, `W` and signed room in the safe detail. Leave one decision point before send for A3. Thinking on keeps A1's behavior. The model may stop earlier; there is no floor, new config, crop, or retry in A2. Keep `digestModelReplyLimit()`, shared sampling, chart guard and budget reporter unchanged. A reply stopped at its limit remains `output_truncated`; do not publish partial JSON. | Digest request contract |
| F2 | Keep the test boundaries tied to the active preset: a 32,768-token slot with an 8,192-token maximum changes behavior above 24,576 prompt tokens. In the historical reconstruction, four of twelve refusals fit without clamping and seven left 1,345-6,699 tokens of room. Remeasure with the actual request before replay. | Recorded context comparison |
| F3 | If the configured loopback model and retained inputs are available, replay the seven A2 cases with thinking off. Use `items-*` artifact IDs `17060626587`, `17065889847`, `17071156070`, `17069554075`, `17096698711`, `17155262208`, `17179145623` and select each named context-failure member by its health record. Compare full input under A2 against a scratch-only crop to `W - C` full prompt tokens, on the same runtime with the same settings. Count the actual prompt for each case. Success requires `stop`, output within actual room, completion inside the preset's 22.1-minute request timeout and preservation of pre-labelled facts and caveats. Record only aggregate evidence and run/build identifiers. If the server or inputs are unavailable, record that and use the post-merge observation specified above; a tested regression is not unavailable evidence. | Andre |

Table G - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| G1 | A configurable minimum reply allowance | It would pre-empt the model's decision with a cutoff that has not been measured on long inputs. | A versioned setting and refusals before trying borderline requests. | Digest request contract |
| G2 | Cut all inputs to `W - C` | Full input can fit with a shorter answer. | In the measured cohort it would remove context from seven articles that can be tried whole. | Recorded context comparison |

## 4. A3 - Expand the retained Article reader

### Row #3 - A3 - Read a saved context-cropped Article

- **Scope:** Land the compatible readers and validation before Work writes a context cut, without changing the retained or published Summary and eval shapes.
- **Files touched:** `packages/common-contracts/src/schemas/article.schema.ts`, `packages/common-contracts/src/validate-digest-worker-members.ts`, `packages/common-contracts/test/worker-handoff-contracts.test.ts`, `backend/idhazh/contracts/article.py`, `backend/tests/contracts/test_corpus_typescript_bindings.py`, `services/harvest-corpus/src/read-saved-articles.ts`, `services/harvest-corpus/test/corpus-window.test.ts`, `docs/architecture/sources/item-health.md`.
- **Acceptance gates:** Local: run the selected common-contracts, Corpus, and Article parity checks from the [gate guide](../docs/how-to/run-the-gates.md), including `test_corpus_and_saved_article_validation_and_defaults_match`. CI: the native Work Record, Publisher/recovery and Corpus readers accept both the old Article without a marker and the new marked Article. An invalid marker, inconsistent truncation, or inconsistent seen-text digest fails the binding. Check that the unmodified writer can still emit its prior shape.
- **Oracle:** Valid old and new members pass the actual shared reader; an internally inconsistent marked member cannot pass. Reader parity cannot prove that a crop retained the right passages.

Table H - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| H1 | Date-stamp the additive Article contract and its changelog. `context_cropped` is a strict optional JSON boolean; absence means false, and old output must continue to omit it. `true` requires the new version, status `ok`, and `0 < word_count < source_word_count`. `truncated` is true if `truncated_at_tokens` is non-null or `context_cropped` is true. `truncated_at_tokens` continues to mean the extractor's nominal cap, even when both cuts occurred. Expand readers without emitting the new marker until Row #4. | Fowler |
| H2 | Save the excerpt once in `Article.text`; keep the original sanitized body in the retained selection. For marked members, bind the Summary's truncation flag and eval's truncation, word counts and seen-text digest to that saved text; check the source prefix when the selection is available. Recovery reads saved bytes rather than regenerating them. Old members keep their existing compatibility rule. | Fowler |

Table I - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| I1 | Reuse `truncated_at_tokens` for actual model room or save a second body | The former changes an existing measurement's meaning; the latter lets consumers disagree about the excerpt. | Migrate readers and evidence, or maintain and verify redundant text. | Fowler |

## 5. A3 - Prepare one fitting excerpt

### Row #4 - A3 - Prepare one fitting excerpt before saving or sending it

- **Scope:** Cut only an exact no-room input, before preparing the shared Article that Summary, labels, charts, resume and scoring consume.
- **Files touched:** `services/digest-worker/src/fit-digest-summary-article.ts` (new), `services/digest-worker/src/count-digest-prompt-tokens.ts`, `services/digest-worker/src/digest-model-exchange.ts`, `services/digest-worker/src/prepare-digest-shard-articles.ts`, `services/digest-worker/src/prepare-digest-shard-work.ts`, `services/digest-worker/src/run-digest-shard.ts`, `services/digest-worker/src/resume-digest-shard.ts`, `services/digest-worker/test/prepare-digest-shard-articles.test.ts`, `services/digest-worker/test/digest-shard.test.ts`, `docs/architecture/summarize/prompt.md`, `docs/architecture/sources/item-health.md`.
- **Acceptance gates:** Local: focused preparation and trusted-resume checks; include a fitting article requiring no change, an overlong article with whole passages and a discarded late caveat, no fitting passage, and deadline exhaustion. CI: run native worker and producer-to-reader binding gates. Compare saved Article bytes against the actual model source, chart/scoring premise, resumed member and published truncation flag; verify full-source scoring alone receives the original body. No live publishing dispatch.
- **Oracle:** The final counted fenced source, saved excerpt, seen-text digest and chart source all identify the same text. The test does not measure whether every article's most important caveat falls within its retained prefix.

Table J - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| J1 | Leave any positive-room input untouched. When there is no room at all, find a shorter prefix ending at a paragraph boundary in the sanitized selection, within the existing extraction word cap. Render and count each candidate; prefer the longest tested fitting prefix that leaves room for the existing maximum `C` on this already-oversized path. This sets an upper capacity for generation, not a minimum reply length. Bound the search by the lesser of the existing request and shard deadlines. No uncounted or mid-paragraph fallback; distinguish no fitting passage from search timeout. | Fowler |
| J2 | Prepare the excerpt once before resume comparison, labels, analysis, or writing Article. Preserve source order; keep figures with their units, attribution and qualifying text. If a passage cannot be kept intact, omit it rather than splitting it. Update retained counts and mark the crop under Table H, keep full counts and original source, and let optional chart overflow retain its present behavior. Keep any preparatory structural refactor separate from the behavior change. | Fowler, Andre |

Table K - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| K1 | Crop inside the model caller and save the uncut Article | It would make resume and scoring trust text the model did not see. | A second source of truth and compatibility rules for every consumer. | Fowler |
| K2 | Cut until only one reply token fits | A real oversize case could be admitted with no useful chance of a complete object. | Repeated expensive prefill followed by cut-off replies. | Andre |

## 6. A4 - Replace placeholder replies with prose

### Row #5 - A4 - Ask for grounded prose instead of a placeholder

- **Scope:** Change the Digest prompt to ask for a complete, source-supported opening sentence, while keeping the native no-readable-prose check.
- **Files touched:** `config/prompts/write-digest-summary.txt`, `services/digest-worker/test/digest-model-exchange.test.ts`, `docs/architecture/summarize/prompt.md`.
- **Acceptance gates:** Local: use the existing native exchange test to establish that `...` still fails and normal prose passes. Where the local server and captures are available, compare the current prompt and edited prompt on the same recorded placeholder inputs and clean controls, with the same request budget and thinking off. Count placeholders, cut-offs, and whether the same labelled facts and caveats survive; do not save source text or use scores to pick a reply. CI: prompt and native worker checks green. Observe the next normal run if no private comparison is possible.
- **Oracle:** Only a readable summary supported by the source can count as recovery in the paired comparison. A successful JSON parse or a normal `stop` alone proves neither.

Table L - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| L1 | Keep the summary as free prose within the existing schema and continue rejecting placeholders in the reader. In the 15Dec-20Dec evidence, 48 of 59 invalid replies used a literal ellipsis; the native reader can refuse it but the current string schema permits it. Compare prompt wording first. Consider a stronger decoder constraint only if this failure persists and the real schema converter enforces the proposed constraint without hurting clean controls. | Andre |

Table M - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| M1 | Treat a longer string or valid JSON as a valid summary | Padding and label strings would pass without telling the reader what happened. | More downstream validation, or a risk of publishing unusable output. | Andre |

## 7. A5 - Restore the editorial containment check

### Row #6 - A5 - Keep editorial metadata out of reader prose

- **Scope:** Restore the reader-side rule on native Digest replies without changing the editorial prompt or classification payload.
- **Files touched:** `services/digest-worker/src/clean-digest-classification-prose.ts` (new), `services/digest-worker/src/build-digest-summary.ts`, `services/digest-worker/test/digest-model-exchange.test.ts`, `docs/architecture/summarize/prompt.md`, `docs/architecture/sources/item-health.md`.
- **Acceptance gates:** Local: drive `buildDigestSummary` with in-memory replies for a trailing exact duplicate, an unmatched `classification:` heading including a quoted key, a title assignment, metadata-only text, and ordinary prose that mentions a label. CI: selected native worker checks pass; confirm the accepted classification and resulting summary/digest match the validated and cleaned fields.
- **Oracle:** A reader-facing field cannot retain a recognized metadata assignment; only an exact trailing duplicate of validated labels is removable. This does not measure how often the model attempts to write one.

Table N - Decisions

| ID | Decision | Authority |
| --- | --- | --- |
| N1 | Use the active taxonomy and validated classification. Inspect decoded title and summary lines before normalization joins them. Reject assignments in the title, unmatched or embedded metadata in the summary, and output with no prose left. Remove only a trailing block of exact validated duplicates; leave ordinary narrative untouched, then apply the existing prose checks. Keep `bad_shape` with an ASCII reason, no raw reply in the ledger. One of 107 accepted native replies leaked a quoted heading despite the prompt-only fix in #2528. | Fowler |

Table O - Rejected alternatives

| ID | Option | Why rejected | What it would cost to take | Authority |
| --- | --- | --- | --- | --- |
| O1 | Trust the prompt or strip arbitrary lines mentioning classification | The first leaks labels and the second can delete legitimate source statements. | Reader-visible leakage or lost prose without an explicit refusal. | Fowler, Andre |
