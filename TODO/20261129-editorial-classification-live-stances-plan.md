# Editorial classification live stances, tooltips, and prompt calibration

**Last Updated**: 2026-11-29

**Level**: 3 (crosses backend classification config/prompt, persisted payloads, and reader-facing UI).

## 0 - Operating contract

Table A - intent and execution

| ID | Field | Value |
| --- | --- | --- |
| A1 | Why this plan exists | Persist and display all Turn 1 political stances across every story format, give readers an immediate hover tooltip explaining every classification pill, align the Turn 1 stance prompt to judge article content as a whole, narrow sentiment to three outcomes, and clarify the borders axis as Nationalism or Globalism. |
| A2 | Hard scope - in | Open `opens_stance_gate` for all active `article_kinds`; add viewport-clamped hover and focus tooltips to `ClassifierPills.svelte`; update Turn 1 stance prompt wording to judge collective article content rather than editorial voice; retire `mixed` sentiment while keeping historical payloads readable; update `stance-on-borders` to Nationalism or Globalism (`nationalism` / `globalism`); update tests and living docs. |
| A3 | Evidence | Run `2026-11-29-46252227135` (`frontend/public/digest/2026/11/29/digest.json` and `state/raw/item-health/2026/11/29/`): 82 of 91 published items were `report`; the stance gate stripped stances on 7 of 11 items where the model emitted one; 80 of 91 items returned all `not-applicable` raw stances. |
| A4 | Chosen strategy | Deliver in two focused pull requests: PR 1 opens stances across all article kinds and adds pill hover tooltips; PR 2 revises the Turn 1 stance prompt, retires `mixed` sentiment, and updates `stance-on-borders` to Nationalism or Globalism. |
| A5 | ESCALATE triggers | 1. Pause before breaking read compatibility on existing committed `digest.json` or `item-health` rows. 2. Pause if Turn 1 system prompt exceeds the byte budget or causes schema drift. |

Table B - explicit boundaries

| ID | What is out | Cost of leaving it out | What brings it in |
| --- | --- | --- | --- |
| B1 | Adding a new 6th stance axis (such as federalism) or a literal `politics` label | Existing 5-axis schema and `item-health` column set remain unchanged. | A dedicated additive contract change bumping `ItemHealthRow` and taxonomy schemas. |
| B2 | Rewriting historical committed digests or `item-health` parquet rows | Stories published before these changes retain their original recorded values. | A bounded backfill utility if historical recomputation is later needed. |
| B3 | Changing same-story similarity threshold (`0.85`) | Same-story grouping rules remain unchanged. | Separate similarity threshold tuning backed by judge verdicts. |

## 1 - Status Reckoner

Table C - delivery rows

| ID | # | Row title | Depends-on | Parallel-group | Status | Worktree | PR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | 1 | Open stances on all article kinds and add classification pill hover tooltips | - | A | DONE | cautious-broccoli | #2231 |
| C2 | 2 | Judge content as a whole in Turn 1 stance prompt, retire mixed sentiment, and update stance-on-borders to Nationalism or Globalism | 1 | B | DONE | cautious-broccoli | - |

## 2 - Row #1 - Open stances on all article kinds and add classification pill hover tooltips

- **Scope:** Set `opens_stance_gate: true` on all active `article_kinds` in `config/taxonomy.json` so model stances persist untouched to `Summary`, `DigestItem`, `digest.json`, and `item-health`, and render live on every story format. Use direct model-value names as UI pill labels for `article_kinds` (`Report`, `Analysis`, `Research`, `Announcement`, `Opinion`), `sentiments` (`Positive`, `Negative`, `Mixed`, `Neutral`), and `stance_axes` (`Conservatism`, `Progressivism`, `Socialism`, `Libertarianism`, `Statism`, `Constitutionalism`, `Nationalism`, `Internationalism`, `Civil libertarianism`, `Communitarianism`). Add a minimal viewport-clamped hover and keyboard-focus tooltip popover (`label` + `definition`) to every pill in `ClassifierPills.svelte` using existing theme tokens.
- **Files touched:**
  - `TODO/20261129-editorial-classification-live-stances-plan.md`
  - `config/taxonomy.json`
  - `frontend/src/lib/payload/classifiers.ts`
  - `frontend/src/lib/components/ClassifierPills.svelte`
  - `backend/utilities/build_canary_day.py`
  - `backend/tests/contracts/test_taxonomy_and_prompts.py`
  - `backend/tests/test_classify.py`
  - `frontend/tests/classifiers.spec.ts`
  - `frontend/tests/reading-page.spec.ts`
  - `docs/concepts/taxonomy.md`
  - `docs/concepts/classification.md`
  - `docs/architecture/summarize/prompt.md`
- **Acceptance gates:** Ruff, mypy, targeted pytest (`test_taxonomy_and_prompts.py`, `test_classify.py`, `test_curated_registries.py`), `npm run check`, `npm run test:changed`, browser smoke on dark and light themes confirming pill hover tooltip and zero console/404 errors, and green CI.
- **Oracle:** A `report` item carrying live stances preserves them through `apply_stance_gate()`, `Summary`, `DigestView`, and `ItemHealthRow`; hovering or focusing any classification pill on a story card opens `[data-classifier-tooltip]` displaying its taxonomy definition without horizontal page overflow, and `Escape` dismisses it.

## 3 - Row #2 - Content-as-a-whole stance prompt, 3-level sentiment, and Nationalism or Globalism

- **Scope:**
  1. Rewrite Turn 1 stance instructions in `backend/idhazh/contracts/taxonomy.py` and `backend/idhazh/classify/editorial.py` so the model judges the overall content of the article as a whole (including quoted speakers, political parties, policies, and institutional actions) regardless of whether the format is a news report or opinion piece, declining only when the content does not touch that axis.
  2. Retire `mixed` in `config/taxonomy.json` (`status: "retired"`, `retired_on: "2026-11-29"`) so active Turn 1 sentiment offers only `positive`, `negative`, and `neutral`, while older published days carrying `mixed` stay readable and keep their display copy.
  3. Update `stance-on-borders` in `config/taxonomy.json` to `display_name: "Nationalism vs Globalism"`, `question: "Nationalism or Globalism?"`, and poles `nationalism` (`display_name: "Nationalism"`) and `globalism` (`display_name: "Globalism"`).
- **Files touched:**
  - `config/taxonomy.json`
  - `backend/idhazh/contracts/taxonomy.py`
  - `backend/idhazh/classify/editorial.py`
  - `backend/utilities/build_canary_day.py`
  - `backend/tests/contracts/test_taxonomy_and_prompts.py`
  - `backend/tests/test_classify.py`
  - `frontend/tests/classifiers.spec.ts`
  - `frontend/tests/reading-page.spec.ts`
  - `docs/concepts/taxonomy.md`
  - `docs/concepts/classification.md`
  - `docs/architecture/summarize/prompt.md`
  - `TODO/20261129-editorial-classification-live-stances-plan.md`
- **Acceptance gates:** Ruff, mypy, targeted pytest, `npm run check`, `npm run test:changed`, browser smoke confirming updated labels and tooltips, and green CI.
- **Oracle:** `Taxonomy.classification_definition_block()` and `classification_schema()` omit retired `mixed`, offer only `positive`/`negative`/`neutral`, offer `nationalism`/`globalism` under `"Nationalism or Globalism?"`, and instruct the model to evaluate overall article content including quoted actors and policies; older payloads carrying `mixed` still render cleanly via `classifierPills()`.
