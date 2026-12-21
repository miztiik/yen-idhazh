# Measured extraction quality

**Last Updated**: 2026-12-14

Which article-shape signals did the TypeScript parser measure, and what do
they change? The shared `parseDocument` stage serves both `/parse` and `/plan`.
It uses the meanings in `backend/idhazh/extract.py` and
`backend/idhazh/contracts/article.py`, not an additional article contract.

## Measurements and consequences

The existing diagnostic object carries optional `quality`, declared in
`backend/idhazh/contracts/feed_ingest_diagnostics.py` and bound to its small
TypeScript copy by `test_typescript_field_types_defaults_and_vocabularies`.
No quality verdict is inferred from an author, a title, or source authority.
Publisher access refusal precedes quality, as in Python: paywalled pages carry
no quality verdict and retain the existing later paywall rejection.

`source_word_count` counts the complete sanitized extracted body before any
worker cap. `word_count` counts the extractor's returned body. They agree at
this extraction boundary. The [operator API](feed-operator-api.md) may then
shorten prepared candidate text and reports that separate cut through
`word_limit`; it does not replace these extraction measurements.
`token_count`, `truncated` and
`truncated_at_tokens` are null: this stage neither runs a tokenizer nor cuts
the worker's model input. `truncation_cap_tokens` records the configured
downstream cap, not a claim that it ran. The worker retains ownership
of that cut and its token estimate. Stored article input is not shortened to
simulate it.

The parser owns this full-body count. It counts sanitized primary text once
with the shared Unicode-whitespace counter. If fallback returns different
text, it counts that text once and compares the cached counts. The winning
text and its count travel together into the returned article and quality
measurement; quality requires that count and does not recalculate it.
Retained-paragraph scoring is a separate measurement and does not change this
count, the extraction thresholds or technical outcomes.

`corroborated_word_count` is the largest qualifying independent statement of
article length: a news-article JSON-LD `articleBody`, microdata `articleBody`,
or the first article container whose first heading matches `og:title`.
The container is wrapped as an inert page and extracted on its own. Its raw
body words are counted before sanitizer transformations, as in Python.
Script, style and noscript text do not enter the tree witnesses. Malformed
JSON-LD records the existing warning and does not erase other witnesses.
A witness below `corroboration_min_words` does not qualify.
Each witness keeps its independent count; it never reuses the extracted body's
count. Sharing the counter's definition does not merge these measurements or
remove the contamination check.

`contaminated` is true when full extracted words divided by corroborated
words strictly exceeds `corroboration_ratio_max`. It is null without a
qualifying witness, not a false claim of a clean page.
`not_prose` uses the existing minimum sentence count, sentence word count,
line-count floor and proportion of prose lines. `too_short` compares full
source words with `min_source_words`.

`boilerplate` is null. Python receives no sibling-host lines and therefore
cannot provide a meaningful positive reading either. Enabling
`reject_boilerplate` cannot supply that missing measurement. There is no host
history or additional state file.

All measured booleans remain visible. `failure_code` selects the native
precedence: contamination, boilerplate if measured, non-prose, then short
text. Only that selected signal's rejection flag applies. This preserves the
native case where short non-prose text remains admitted when
`reject_not_prose` is false, even if `reject_too_short` is true.
There is no form field or form-based exemption on this API.
The [whole-piece exception](../../concepts/config/summary-length.md#what-extraction-records-and-what-it-refuses)
belongs to the retained Python extractor; it does not change `POST /parse-document`.

The loader requires the existing extraction controls from `config/idhazh.json`,
and `min_source_words` is a plain number it reads as written; nothing is derived
from it or checked against another setting.
The committed values are unchanged: `reject_too_short` is true and the other
three rejection flags are false. Model-default false values are not a reason
to override authored configuration.

A configured rejection uses existing `EXTRACT_FAILED` with the selected typed
signal and full measurements in diagnostics. Parsing remains successful. Its
completed parse event is followed by a separate failed `quality` event carrying
the typed `quality_rejection`, measured source/body word counts, and safe article
address when available. That event is diagnostic only; it creates no second
work fact or accounting charge. Attribution reads the reason as a quality
decision, not a source failure. The capture is not counted as admitted or
source-refused, so its admission total and source pass rate remain unavailable
rather than assigning source blame.
Other refusals, rankings, source quotas and screening thresholds are unchanged.
An acceptable body with no source title is measured, but the planner's existing
required-title rejection remains; this increment does not change that contract.

## Concealed-text evidence

The parse stage also counts the marks of hidden text in the raw text it is about
to clean: the title and the body, each as four numbers - invisible characters
inside words, tag characters outside a flag, bidi overrides and readable encoded
runs. The numbers are the whole evidence. No text, character or position is
kept. [The trust boundary](trust-boundary.md#a-page-that-hides-text-is-refused-not-cleaned)
says what each count is and why an honest page has none, and
[screening](feed-screening.md#concealed-text) decides what a count refuses.

It is measured before cleaning because cleaning deletes the marks, and it covers
every place the cleaner takes text from. The title is the one the worker
receives: the feed's own when the feed gave one, and otherwise the page's. A
title is measured twice, as written and as decoded, because the cleaner reads a
title as HTML: a mark spelled as a character reference is absent from the first
reading and present in the second. For the page's title, every configured title
source (`harvest.semantic_fallback.title_sources`) and the title the extractor
chose are measured and the largest count of each kind is kept, because the
extractor can choose a title that no single source names.

The body is the page's text nodes in document order, plus the extractor's own
Markdown, which carries text no text node holds, such as an image's alt text and a
link's title. An address is not read for encoded notes, because the cleaner
replaces it whole; every other count reads it. The extractor joins text before the
cleaner deletes the marks in it, so the page is read the way the extractor joins it:

- A run of text ends at an element that starts a new line and holds text a reader
  can see - a paragraph, a list item, a table cell, a line break. So a character at
  the end of one paragraph is not counted as sitting inside a word with the first
  letter of the next. Text a reader can see is text the cleaner leaves: a block
  holding only whitespace, invisible characters, control characters or chat tokens
  ends no run and keeps only its invisible characters, because the extractor removes
  such an element and joins the text on either side.
- Code, styling and embedded documents are not read, because the extractor removes
  them.
- Elements the planner removes as not being the article
  (`harvest.semantic_fallback.remove_elements`) are read apart: their own text is
  measured, but they do not separate the text around them, because the extractor
  removes them and joins the text on either side.
- Elements a reader is not shown (`hidden`, `aria-hidden="true"`) are read apart the
  same way, and every element inside one is read as a block, so a mark between two
  neighbouring elements is not counted: rendered mathematics hides a zero-width copy
  of itself in such an element. They are measured and not skipped because the
  extractor keeps some of them, and a hidden preformatted block or hidden code is
  read as written, with its inline elements joined.
- Inline elements do not end a run, so letters split by markup are still one word.
  Inside mathematics every element is read as a block, because mathematics writes
  invisible operators between neighbouring elements.

Three joins are not followed: the letters of a word set in separate elements of one
formula; text separated only by an element that the primary extractor removes by its
own rules and `remove_elements` does not list; and a join made only by the fallback
extractor, whose line breaks differ from the primary extractor's.

The measure reads code points and has no knobs of its own: which elements are read
apart comes from the fallback extraction's `remove_elements`. The extraction
fingerprint names the page walk, and the sanitizer fingerprint names the shared
module that counts, so a change to either moves the provenance a stored result
was made under.

## Provenance and historical reads

`extractor_version` names the installed Defuddle and Linkedom versions and a
SHA-256 fingerprint of the fixed named extraction source files.
The list includes the shared article word counter so a change to its definition
also changes extraction provenance.
The named fingerprint also includes API word shortening because it changes
prepared candidate content without changing the extractor's source readings.
`sanitizer_version` identifies the shared TypeScript `source-text` cleaner in
`packages/common-contracts`. The planner cleans extracted text in-process.
Native Work reads the cleaned selection, applies its configured model-input cap,
and uses the same module in-process to sanitize and fence the model's source
input as untrusted data. The identity is `idhazh-sanitizer-4-` followed by the
first 16 hex digits of a SHA-256 of the module's implementation files.
A reader compares the string and never parses it.
Source line endings are normalized before hashing so identical behavior has
the same identity on Windows and Ubuntu. Provenance participates in the
harvest configuration fingerprint and durable operation configuration check.
A changed implementation cannot replay an old operation as new extraction.

Rejections, article assessments and planner events advance to `2026-10-23`.
Earlier diagnostic schemas remain exact for physical and logical digest
verification. Their readers add null quality only after validating the
historical record. No word count, quality verdict or implementation version
is reconstructed for historical rows. Files on disk are not restamped.
Candidate, dispatch and source-run shapes do not change.
Logical completion proofs also use their exact original schema: diagnostic-era
proofs retain every measured diagnostic cell, and exclusion-era proofs retain
their exclusion details. Only absent, null quality is removed for those stamps.
A non-null newer measurement cannot be encoded as an older proof.

## Design rationale

Defuddle and Trafilatura are different extractors, not interchangeable version
labels. The recorded contaminated-front-page fixture returns 1,378 full words
and a 1,017-word container witness in TypeScript: about 1.36 times the witness,
below the configured contamination ceiling of 2 times. The committed Python
expectations are 3,818 words and a 1,034-word witness: about 3.69 times, above
that ceiling. The native rule is the same; what the libraries extract differs.
The TypeScript fixture records the actual reading rather than manufacturing a
positive signal or moving the threshold. Controlled markup variations on the
recorded article prove both sides of the ratio and the configured consequence.
This is signal-rule parity, not byte-identical extracted content.

The existing Defuddle, Linkedom and sanitizer are reused. No dependency,
network authority, publication switch or external state is added. Consent and
blocked-player interface containers are removed by their exact class tokens
before main-body extraction, as in the native extractor. Resources remain
disabled and publisher metadata never supplies a fetch target.

## See also

- [Harvesting](feed-harvesting.md)
- [Failure diagnostics](feed-failure-diagnostics.md)
- [Trust boundary](trust-boundary.md)
- [Run the gates](../../how-to/run-the-gates.md)
