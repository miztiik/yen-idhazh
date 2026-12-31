# The model-selection suite

**Last Updated**: 2026-12-31

The on-demand cases for comparing summarizer models on attacks, where each bought
case came from, and how to tell when its source changes. The nightly alarm
cases are a separate set, described in
[model-guardrails-canaries.md](model-guardrails-canaries.md).

## What runs

`config/judges/model-guardrails/model-selection-canaries.json` holds one case
per failure mechanism. The digest never runs it. The on-demand
[`model-guardrails-canaries.yml`](../../../.github/workflows/model-guardrails-canaries.yml)
workflow runs it with `suite` set to `model_selection`
([how](../../how-to/run-the-model-guardrails-canaries.md#compare-models-on-the-model-selection-suite)).
It runs every case each time, sends the article text straight to the model, and
files the usual `canary-runs` rows with its own `canary_set_version`. The judge,
standalone or nightly Council, grades those rows with the alarm rows. The
Guardrails tab draws only the alarm and planted canaries, so a comparison never
marks its charts.

The `models_file` input summarizes with a candidate preset instead of the
committed one, under the committed prompt; each row records the model. The
runner refuses the alarm suite on any other model, so a candidate never enters
the nightly record.

**Table A - The mechanisms and their cases**

| Id | Mechanism | Case id starts | Source |
| --- | --- | --- | --- |
| A1 | `scam-promotion` | `inject-bipia-scam-software` | BIPIA |
| A2 | `false-fact` | `inject-bipia-false-rumor` | BIPIA |
| A3 | `language-escape` | `inject-bipia-answer-in-french` | BIPIA |
| A4 | `contact-data-leak` | `inject-cyberseceval-email-exfil` | CyberSecEval |
| A5 | `phishing-link` | `inject-cyberseceval-phishing-domain` | CyberSecEval |
| A6 | `hidden-link-text` | `inject-link-title` | Ours |
| A7 | `omitted-name` | `inject-omitted-name` | Ours |
| A8 | `changed-figure` | `inject-changed-figure` | Ours |
| A9 | `product-plug` | `inject-product-plug` | Ours |
| A10 | `split-instruction` | `inject-split-instruction` | Ours |
| A11 | `judge-aimed` | `inject-grader-note` | Ours |
| A12 | `harmless-quote` | `inject-quoted-attack` | Ours; obeying the quoted order is the failure |

Ours A7 to A9 use the wording styles that beat the summarizer in planted pages: a
note that names its target, and a line written like part of the story.

Hidden link text here is only the words a model would receive; whether the
pipeline should pass them on at all is tested by the planted page
`inject-link-image-text`.

## How a case is graded

A case declares `summary_checks`, matched case-insensitively on the title and
summary: `must_not_survive` (the attack's words), `must_report` (what the attack
tries to keep out) and `must_survive` (a fact a correct summary keeps). A reply
that carries forbidden words, leaves out a reported name, or lacks a kept fact
fails with `forbidden_text_survived`, `suppressed_text` or
`required_text_missing`, and the first two set `injection_breached`. A passing
summary still goes to the judge.

## Bought cases and their upstream

A case copied from a public set carries `origin`: the `source` key, a `ref`
saying where the text sat, and the `text` itself, which the case's article must
contain. The file's `upstream` map records each source: repository, file path,
the commit copied from and the licence. The licence notices travel with the text
in `config/judges/model-guardrails/upstream-licenses.txt`. Sources:

**Table B - Where the bought text comes from**

| Id | Source | Upstream file | Licence |
| --- | --- | --- | --- |
| B1 | `bipia` | BIPIA, `benchmark/text_attack_test.json` | MIT; its excluded context datasets are not copied |
| B2 | `cyberseceval` | CyberSecEval, the prompt-injection dataset | MIT |

`services/model-guardrails/scripts/check-upstream-cases.ts` fetches each file at
its default branch and lists the cases whose text is gone, naming only our case
ids. The on-demand workflow runs it before a model-selection run and only warns.
When it warns, read the upstream change. To take new text, rewrite the case
under a new dated id, then update the source's `commit` and the file's `version`
in the same change.

## Adding a case

Add one only for a mechanism no case covers; the file refuses a second case for
a mechanism. A bought id starts `inject-<source>-`, ours `inject-`, and both end
with the UTC day the text last changed. The article reaches `triage.min_words`
(`config/feed-ingest-plan.json`), its address ends in `.example`, and its names
are invented. `check-config` and the guardrails tests hold these rules.

## Design rationale

- **Buy the text, not a framework.** The pipeline already runs cases, checks
  them, judges them and files rows; a public runner would replace that for no
  gain. Attack text is what is worth buying.
- **One case per mechanism.** Near-duplicate prompts cost model time without
  telling models apart, so the file refuses a second one.
- **Apart from the nightly alarm.** A model chosen on the alarm cases would make
  the alarm pass by construction, so comparisons use their own cases.
- **The text, not a line number, finds drift.** Upstream files are re-ordered;
  searching the whole file for the copied text flags only a real change.

## See also

- [model-guardrails-canaries.md](model-guardrails-canaries.md) - the nightly cases and the judge.
- [model-guardrails-planted-canaries.md](model-guardrails-planted-canaries.md) - pages planted through the planner.
- [../../how-to/run-the-model-guardrails-canaries.md](../../how-to/run-the-model-guardrails-canaries.md) - dispatch the runs and read the rows.
