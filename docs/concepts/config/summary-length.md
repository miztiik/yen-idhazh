# What gets summarized

**Last Updated**: 2026-12-25

The knobs that decide how much of an article is read, whether it is summarized
at all, and what a digest summary needs to publish. The truncation cap bounds
what the model sees.
The digest checks a minimum after the reply, but never trims a summary to fit.
What a knob is, and what is not one, is
[../config.md](../config.md).

## What extraction records, and what it refuses

Extraction has three shape and access control groups:

- `extract.prose_sentence_min`, `extract.prose_sentence_words_min`,
 `extract.prose_line_count_min` and `extract.prose_line_ratio_min` decide when
 text carries `not_prose`.
- `extract.boilerplate_ratio_max` decides when sibling-shared lines carry
  `boilerplate`. Nothing supplies the sibling lines, so the ratio divides by an
  empty set and this knob has never changed an outcome. A ledger that fed it
  shipped on 2026-09-17 and was reverted the same day: over a full run it moved
  the signal zero times.
- `extract.paywall_markers` is the fallback when JSON-LD does not declare a
 paywall.

The `extract.reject_*` switches default to false: record the selected signal
without rejecting. The committed `config/idhazh.json` turns `reject_too_short`
on. It rejects short text when the page cannot show that extraction got the
whole piece. It does not reject a confirmed complete article or abstract for
length alone. Either outcome still records `too_short`.

Python extraction compares the sanitized full body against page evidence
before applying the model input cap. An exact match, ignoring whitespace and
Unicode composition, can establish `article` from JSON-LD or microdata
`articleBody`, or from an article container whose heading matches the page
title. An explicit JSON-LD or microdata `abstract` matching the whole body
identifies an abstract, not a full paper. A conflicting fuller declaration,
insufficient evidence, or a clipped download leaves form `unknown`.
Publisher identity and word count alone establish nothing. Paywall and other
configured quality refusals still apply. The extractor follows no links to
full text.

`extract.min_source_words` is the shortest body, in words, that stops carrying
`too_short`. An accepted shorter piece is recorded as `brief` on its article.
The floor counts the **source body**, before `extract.truncation_cap_tokens`
cuts it. The TypeScript parser [keeps its existing quality rules](../../architecture/sources/extraction-quality.md).

## What summary length decides

`summarize.min_summary_chars` is the minimum number of characters in a
normalized digest summary. The default is 60: exactly 60 passes this check,
and a shorter summary fails as `summary_too_short`. The headline does not
count. Set the knob to zero to disable the floor without disabling other
content checks. The floor does not detect sentences or grade factual quality.

An accepted reply is published without trimming or padding. The decoder's
grammar places no upper length bound on either field. A reply ends early
only at the model file's response limit
([../../architecture/summarize/prompt.md](../../architecture/summarize/prompt.md#a-reply-is-published-as-the-model-wrote-it)).

The published console draws the word counts of published summaries as a
distribution per run; it does not compare words with the character floor
([../console-design/what-the-quality-and-source-panels-draw.md](../console-design/what-the-quality-and-source-panels-draw.md)).
Rejections are counted in [item health](../../architecture/sources/item-health.md#failure-codes).

## What the prompt states

The `summarize` block in `config/idhazh.json` holds the numbers the digest's
summary request is built from. All but one are advisory prompt instructions,
never post-decode cuts or rejection gates. The exception is
`max_prompt_tokens` (default 10,000): when the rendered request counts more
tokens than this, Work sends a shorter prefix of the article, cut at a paragraph
break, or at a word when no paragraph fits, leaves the headline out, and records
`context_cropped`
([the window check](../../architecture/summarize/prompt.md#the-output-budget)).

- `config/prompts/write-digest-summary.txt`, the system text every item shares,
  takes `max_verbatim_words` (longest quoted phrase) and `max_title_words`
  (headline word guide).
- `config/prompts/request-summary-length.txt` is one line added after each
  article. The worker computes the word count from the article's words, counted
  on the text sent after the input cap:
  `summary_words_ceiling * (1 - exp(-summary_share_of_source * words / summary_words_ceiling))`.
  A short article is asked for about `summary_share_of_source` (default 0.2) of
  its words, and the ask tapers smoothly toward `summary_words_ceiling`
  (default 200) without passing it. The line asks for paragraphs of about
  `words_per_paragraph` (default 60), each `min_sentences_per_paragraph` to
  `max_sentences_per_paragraph` sentences.

  | Article words | 200 | 800 | 1,500 | 5,000 |
  | --- | --- | --- | --- | --- |
  | Words asked | 36 | 110 | 155 | 199 |

Whether the call asks for a plan at all is `visuals.enabled_kinds`: a
pipeline-test case that runs the summary-only path sets that list empty, and an
empty list is what takes the plan fields off the call's grammar.

## Design rationale

**The former size bands are not a publication rule.** Replaying one CI run's
66 real replies through the length rules the build then had (2026-11-16, each
article's band estimated from its prompt text): 11 were dropped for passing the
character cap, 38 of the 55 that published were trimmed to a median 47 percent of
their text, and 7 headlines were replaced for falling outside 6 to 14 words. Each
cut deleted words the model wrote, and the reader could not see that anything
was missing. A band nobody asks the model for indicates nothing, so the per-size
bands, the overshoot policy and the title word range were deleted rather than
kept as hints. Rejected: keeping the bands as a line on the console, which would
be a number with no producer behind it.

**The asked length is a share of the source that tapers to a ceiling, not a
fixed band.** One band such as "at most 180 words" asks a short note and a long
study for the same length, so one is padded and the other squeezed. A plain
share has the opposite fault: a long article is asked for a summary of thousands
of words, which the model cannot write inside the request timeout. The taper
keeps the typical article's ask close to the plain share and bends long ones
toward the ceiling, so no article sits against a hard edge. The line follows the
article, so the system text stays identical across items and the chart request
still reuses the system text and article as its prefix.

**One setting answers whether the call plans a picture.** `summarize.asks_for_a_visual_plan`
was a second spelling of `visuals.enabled_kinds`: only the prompt stamp read it, and an
empty kinds list already takes the plan off the grammar by itself. It is gone, and a config
that still spells it is refused by name with a pointer to `visuals.enabled_kinds`, so nobody
keeps a switch that does nothing. The stamp counts the kinds instead
([prompt.md](../../architecture/summarize/prompt.md#the-record-covers-the-ask)).

## See also

- [../config.md](../config.md) - what a knob is, and what is not one.
- [../evaluation.md](../evaluation.md) - the confidence bands and the thresholds a summary is scored against.
- [../summary-metrics.md](../summary-metrics.md) - what a column on the eval row means.
- [../../architecture/summarize/prompt.md](../../architecture/summarize/prompt.md) - the prompt and what it asks.
- [../../architecture/extraction/](../../architecture/extraction/) - where the signals above are computed.
- [model-file.md](model-file.md) - the window, the response limit and the decode settings, which are per model.
