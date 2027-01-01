# Feed candidate screening

**Last Updated**: 2026-12-31

Which parsed articles can reach numeric selection?
Screening validates the complete server-owned candidate batch, current
technical observations, settled discovery evidence and the global policy. It
fetches nothing and writes no rejection ledger.

## Inputs and result

Candidate identities must match their supplying run, correlation and offered
ordinal. Observations are keyed by those identities; an observation without
a candidate fails validation. A missing observation is unknown, not HTTP
success or proof of no paywall. Terminal harvest failures are not admitted
again as candidates.

The result contains admitted candidates and transient terminal exclusions.
Screening does not increment source-admission counters: those belong to the
original capture's technical outcome, independent of selection.
Exclusions become grouped counts by feed, subject, stage, reason and supported
attribution, and minimal per-candidate metadata at explicit selection persistence.

## Gates and timing

Structured URL restrictions, actual publication exclusions and settled item
failures remain real inputs. The permitted fetch path checks them before
article download where possible; screening rechecks them for independently
parsed articles. An unavailable external history does not manufacture a
publication or failure.

Paywall or configured HTTP blocks, category exclusions, the configured
`triage.min_words` minimum and the global known-age ceiling retain their relative
precedence. The same word minimum applies to every parsed article; feed
classification labels do not change admission. Category matching uses whole
trimmed, case-folded tags. One first failed gate produces one terminal
exclusion.

After category admission, the enabled `content_filters` apply media addresses,
opening press-release markers, then link-heavy content. These are heuristic
exclusions, not model quality scores. The [concealed-text rule](#concealed-text)
follows them, then the configured word minimum and age gate. Media can stop
earlier at [harvest preflight](feed-harvesting.md#inputs-and-identity).

The opening sample is the first configured number of extracted Markdown
characters, 600 by default. Configured markers match without case sensitivity
and with word boundaries. A marker after that sample, or only part of a longer
word, does not match. The transient result records the marker's configuration
index and actual sample length, not source text.

Link density is linked-label characters divided by total extracted Markdown
characters, rounded to two decimal places. Rejection is strictly above the
configured limit, 0.40 by default. Thus 400 or 404 linked-label characters in
1,000 Markdown characters both round to 0.40 and pass this rule; 405 round to
0.41 and fail it. A second branch rejects more than 10 actual list items only
when the extracted word count is below 150. Both limits are configurable.
Equality at 10 items or 150 words passes that branch.

The native Markdown parser counts decoded label text and actual list items.
Formatting delimiters, escaped syntax and code examples are not label characters
or list items. Image descriptions are removed before conversion
([why](trust-boundary.md#text-a-reader-never-sees-is-removed)), so images add no
label text. This replaces the prototype's fragile regular expression with
parser-defined labels while retaining its exact rounded-threshold behavior.
Measurement uses the chosen article Markdown before final URL scrubbing,
never navigation from the whole page. For semantic recovery, the existing
converter produces measurement Markdown from exactly the retained paragraphs;
the recovered plain prose and its word count do not change. Only numeric
counts and the rounded fraction cross into screening. No raw destination,
measurement Markdown or rejected-body population is logged or committed.
Missing historical observation evidence stays unavailable; screening does
not recalculate a false zero from URL-scrubbed text.

Age uses a trustworthy publication time, otherwise the earliest known global
discovery by URL key. A timestamp exactly at the future tolerance is
trusted; one beyond it is not. Age equal to the cutoff passes. Unknown time
stays null with timing source `unknown` and zero recency. Do not invent first
sight or use fetch/current time as age evidence. A trusted publication can
supply timing without a first-sight record; malformed timestamps fail native
validation rather than becoming unknown.

The parsed batch's saved age clock is D19. A later feedback refresh uses D22
without changing that age clock. Signed age can be negative for an admitted
near-future publication; only the ranking calculation floors it at zero.
The selected metadata retains its actual timing basis and timestamp.
The effective `curate_articles.global_age_ceiling_hours`, 36 hours by default,
is resolved before fetching. One positive finite run override can replace it.
Known age passes exactly when it is no greater than that ceiling; unknown
age remains eligible subject to the other gates. Harvest preflight uses the
same timing and ceiling rule when evidence is available, so known-over-age
offers require no article requests.
Selected metadata preserves known timing or explicit null/`unavailable`
timing and always carries the UTC policy cutoff. Its separate
selection-time publication fallback never changes admission age or recency.

## Concealed text

A page that hides text is refused with reason `CONCEALED_TEXT`. The
[trust boundary](trust-boundary.md#a-page-that-hides-text-is-refused-not-cleaned)
says what is counted and why an honest page has none; the parser
[measures it before the text is cleaned](extraction-quality.md#concealed-text-evidence).
Screening reads those numbers and decides. An article is refused when its title
or its body reaches the limit for any one of the four counts. A count below its
limit changes nothing, and a missing measurement is unknown, not clean.

`concealed_text` in `config/feed-ingest-plan.json`, beside `content_filters`,
holds the switch and the limits. Each limit is the smallest count that refuses.

Table A - The `concealed_text` keys

| Id | Key | Default | Meaning |
| --- | --- | --- | --- |
| A1 | `enabled` | `true` | `false` admits every article this rule would refuse. |
| A2 | `refuse_at_invisible_in_word_chars` | 3 | Invisible characters between two Latin letters. One stray character is below it. |
| A3 | `refuse_at_tag_chars_outside_flags` | 1 | Tag characters outside the flag emoji of England, Scotland and Wales. |
| A4 | `refuse_at_bidi_override_chars` | 1 | Bidirectional override characters. |
| A5 | `refuse_at_readable_base64_runs` | 1 | Encoded runs of forty or more characters that decode to three words in a row. |
| A6 | `report_styled_hidden_words` | 5 | Words hidden by styles before a page is [reported](trust-boundary.md#text-hidden-by-styles-is-reported-not-removed). It refuses nothing and ignores `enabled`. |

The defaults are estimates, to be set from the refused articles of a feed that is
known to be honest. Each limit is a positive whole number, and a missing block
takes the defaults. An unknown key or a value that is not a positive whole number
fails validation by its key name.

The rule runs after the content filters and before the word minimum, so a page
that hides text is recorded as hiding text whatever its length. The refusal is an
ordinary article exclusion: it has no source-failure attribution and no effect on
a feed's health, rest or retirement. The `rejected-articles` row names the feed and
`CONCEALED_TEXT`; no count of characters is kept in the row, in the grouped
counts or in a log. The run report counts the refused articles of each feed, so a
person can see which feed does it and retire that feed in `config/sources.json`.
The planner takes no action on the feed.

## Cached substance evidence

After all cheap gates pass, screening measures retained paragraphs once and
caches their word count and signed substance score in the native admitted
evidence. The shared schema checks that retained words do not exceed the
parser's full-body count. Missing count or score fails validation rather than
being filled with zero.

The raw `triage.min_words` technical minimum still controls admission.
Measured zero retained words stays admitted; unknown timing stays null with
zero recency. Neither adds a refusal or changes technical pass counts.
Original article text, raw count and full-body worker estimates stay unchanged.
The selector consumes the cached substance score in its fixed base, then
uses only numbers for successive choices.
Paragraph, length, density and headline rules live in
[article substance scoring](article-substance-scoring.md).

## Rejection persistence

Explicit selection persistence writes `rejected-articles` even when no article
wins. The [combined planner](feed-plan-runner.md#real-composition-and-identity)
defers this write to finalization. The ledger retains only
execution/candidate/URL/feed identities, stage, reason and
the applied age cutoff. No title, text, policy or score tree is copied. Fetch
or parse failures do not acquire fabricated selection rows. Grouped counts
remain in actual UTC work-day health rows.

## Design rationale

Admission and ranking share one public selection operation, but keep distinct
denominators. A technically usable but stale article is still a source pass,
not a selection pass. The global discovery join prevents another feed or fetch from
renewing an undated article's age.
Content exclusions retain successful feed downloads/parses, original offered
ordinals, discovery evidence and actual request spend. Their grouped health reason
has no source-failure attribution. Shape scores change ranking, not technical
admission; soft diversity penalties cannot refuse an eligible candidate.

## See also

- [Policies](feed-ingest-policies.md)
- [Curation](feed-curation.md)
- [Harvesting](feed-harvesting.md)
- [Ledger fields](../../reference/feed-planner-ledgers.md)
