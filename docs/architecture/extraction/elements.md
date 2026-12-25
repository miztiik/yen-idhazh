# Elements: every fact in an article, with the characters that prove it

**Last Updated**: 2026-12-25

The extraction subsystem's fact table. This page owns the element shape - the
six kinds, the two tiers, and the span that makes a drawn figure checkable - the
candidate pass that fills it, the rule that settles two passes claiming one
stretch of characters, what the text-analysis service adds, and the
invariant that says when a span has stopped pointing where it did.

Two passes write into this table from the article's own bytes with no model at all:
[`extract-digest-visual-elements.ts`](../../../backend/visuals/src/extract-digest-visual-elements.ts)
finds quantities and it finds absolute dates. The local
[text-analysis service](../text-analysis/text-analysis-api.md), asked once per
article before the model reads it, marks the figures that are really dates, times or
ordinals, and the pass drops them. The model is not shown this table. Code supplies its
[candidate readings](../summarize/prompt.md#the-model-proposes-rows-code-binds-the-supplied-readings)
and checks every element a plan cites. The `entity`, `place`, `quote` and `claim`
kinds stay readable; no producer builds them.

## What an element is

One fact, plus the range of characters it was cut from:

| Field | Holds |
| --- | --- |
| `element_id` | `<kind>-<span_start>-<span_end>`, the address inside its article |
| `kind` | one of `quantity`, `date`, `entity`, `place`, `quote`, `claim` |
| `span_start`, `span_end` | half-open character indices into `Article.text` |
| `span_excerpt` | the verbatim slice those indices name |
| `value` | what the span reads as - a decimal, a date, or null |
| `unit` | a quantity's normalised unit, and null on every other kind |
| `sentence_index` | which sentence of `Article.text` the span starts in |
| `extractor` | `regex` or `model` - which path found it |

`ElementTable` holds one article's elements, the article's identity, the sha256
of the exact string the spans index, and one count per kind of what the pass
matched before the cap.

## What the numbers say the article could carry

`classifyElements` in
[`measure-digest-visual-extraction-health.ts`](../../../backend/visuals/src/measure-digest-visual-extraction-health.ts)
reads the settled table and answers with one of three classes. It rests on Tier 1
fields alone - `kind`, `value` and `unit` - so it is byte-exact and carries no
model judgement.

| Class | The article states |
| --- | --- |
| `chartable` | at least `visuals.min_chart_points` distinct quantities sharing a unit |
| `narrative` | no quantity at all |
| `unclassified` | quantities, but no unit shared widely enough |

**Distinct quantities per unit, because a bar chart cannot draw the same figure
twice.** A chart's bars must share one unit and are distinct by construction, so
counting a repeated figure here would call an article chartable that nothing
could ever draw - and the rate built on it would carry that gap for ever while
claiming to measure the picture. The empty unit is a group like any other.

**This is a diagnostic, not admission to the chart question.** A unit count
cannot establish a useful comparison.

**Three classes, and it will say three until the diagram plan lands.**
`comparative` and `processual` are claims about how an article is written rather
than about its numbers, so no query here can reach them. Anything reporting per
class names three and says so.

**The threshold is `visuals.min_chart_points` and not a second knob** (Guardrail #6).
Mint one and the console can call an article chartable while the planner refuses
to draw it, and the rate then measures two knobs drifting apart rather than
measuring the planner.

The native extractor and extraction-health classifier live together in
`backend/visuals`, so Work and publication can share the same span and
classification rules.

**Where the three cells go.** `measureDigestVisualExtractionHealth` runs while the
Work job builds the item-health row
([`build-digest-item-health-row.ts`](../../../services/digest-worker/src/build-digest-item-health-row.ts)),
and it writes `span_integrity`, `elements_found` and
`element_class` on that row. It lands there rather than beside the visual
decision because two writers append that ledger and the earlier one runs in the
`work` job, hours before a plan exists - the settlement keeps one row
for a key, so a cell only `assemble` could fill would be empty for every item a
shard had already recorded. `ElementClass` is declared in
[`backend/idhazh/contracts/item_health.py`](../../../backend/idhazh/contracts/item_health.py)
with the census row's other three closed vocabularies, because
`contracts/element.py` sits above `contracts/article.py`, which sits above that
module, and a label a census row persists has to be declared at or below the
row's own level.

**Counts and a label cross, never article text.** `span_excerpt` stays inside
the process that cut it - an article body is never republished to a reader - and
the browser-safe telemetry projection is untouched: the console reads the day's
totals from the day record, one file per date, rather than three more cells on
every published row for ever.

**`elements` is capped and `candidates_found` is not.** How many candidates a
producer keeps is a tunable (`elements.max_per_article`, 256), so the length of
`elements` saturates. Read a density signal off it and a 600-word note carrying
16 figures looks the same as a 3,000-word data story carrying 60 - and the
second is the chartable one. It fails silently, because a capped counter still
returns a plausible integer. The count is taken before any dedupe, before the
overlap rule and before the cap, and the shape refuses a table that kept more of
a kind than it says it found.

**`candidates_found` is one count per pass and never a total.** Two passes may
both count one stretch of characters, because both matched it and only one kept
it. So `candidates_found[quantity]` is what the number pattern matched and
`candidates_found[date]` is what the date pattern matched, and summing them
double-counts every span they competed for.

**The knob bounds each pass and then the settled table.** Each pass stops at
`elements.max_per_article`, and the merged, settled list is cut to the same
number, so neither a runaway pattern nor two passes together can put more
elements in an article than the knob names.

**A span here is a character range, not a trace span.**
[`backend/idhazh/telemetry/spans.py`](../../../backend/idhazh/telemetry/spans.py)
uses the word for an execution timing. The two never meet: a trace span has a
name and a duration, an element span has two integers and a string.

**The string the offsets index is `Article.text`** - post-sanitize and
post-truncation. It is neither the
fetched page nor the pre-cap body. An offset taken against either of those
points somewhere else in the article, which is the failure the article hash
exists to catch.

**One hash per article, not per element.** The table carries
`source_text_hash`, the sha256 of that string, computed by the same
`derive_text_digest` the rest of the pipeline uses. A hash on every element
would be redundant against this one plus a re-slice, and it would be a hash per
element on every article for ever. The re-slice itself is
[the span-drift invariant](#the-span-drift-invariant) below.

## The two tiers

**Tier 1 is what code found**: `element_id`, `kind`, `span_start`, `span_end`,
`span_excerpt`, `value`, `unit`, `sentence_index`, `extractor`. Each comes from
a pattern over the bytes or from arithmetic on offsets. Nothing model-authored
reaches them, on any kind.

**Tier 2 is what a labeller said about it**: `entity`, `time`, `measure`,
`measure_canonical`, `dimension`, `salience`, `attribution`, `hedge`, plus
`label_source` and `ledger_version`, which record who said it and under which
pass. Nothing writes it today, and a table written while a model labelled
quantities stays readable.

The split is enforced three ways, not described:

- Every Tier 1 field is **required** and every Tier 2 field is **optional**, so
 the generated schema's `required` list is exactly the nine Tier 1 names. An
 element carrying a judgement and no anchor does not load.
- `TIER_ONE_FIELDS` and `TIER_TWO_FIELDS` are declared in the module, and it
 raises at **import** if a field belongs to neither. A field added without a
 tier is a field with no trust story, and the failure arrives when the module
 is first read rather than when a payload is first written.
- A judged field carries `label_source` and `ledger_version`; the pair with
 nothing judged is refused too. A claim with no author cannot be measured
 later, and an author with no claim is a record of nothing.

`extractor` is the field that lets the two paths be measured apart. Without it,
a fall in the quantity count reads the same whether a pattern stopped matching
or a model stopped pointing, and those have different fixes.

**`extractor` is not `Article.extractor_version`.** That names the HTML-to-text
extractor that produced the article body - the stage that made the string. This
names the pass that found a fact inside it. Two words would have been better and
the second one is spoken for; the field carries the note instead.

## What a kind may say

| Kind | `value` | `unit` |
| --- | --- | --- |
| `quantity` | a decimal, written as text | the normalised unit, or null |
| `date` | `YYYY` or `YYYY-MM-DD` | null |
| `entity`, `place`, `quote`, `claim` | null | null |

Absolute dates and years only. "Three years ago" resolves against a publication
date the article never wrote, so the grammar refuses it at the shape and no
producer can write one by accident.

The value is pinned as **text** for the reason a timestamp is: one spelling, and
no float formatting that can drift underneath a committed file.

Two kinds have a producer: the two pattern passes write `quantity` and `date`.
`entity`, `place`, `quote` and `claim` stay in the contract so a table written
while they had a producer still loads.

## The candidate pass

`extractDigestVisualElements` reads `Article.text` with the number pattern and
then with the date pattern. Each pattern emits its readable matches in the order
the article wrote them. It drops the quantities a `not_quantity` mention
overlaps, `settleCandidates` decides which pattern keeps a stretch of characters
both matched, and the result is wrapped in the table with the article's identity
and the hash of the text every span indexes. It is a pure function over its
input: nothing is committed, and every span is proved by re-slicing it.

**The offsets are not new work.** The retired planner's `numeric_facts`
computed `match.start` and `match.end`, and threw them away.
This pass keeps them and cuts `span_excerpt` at them.

**What the pass keeps that the fact reader dropped.** `numeric_facts` picked a few bars
for one chart, so it collapsed a figure repeated across two periods into one
fact, dropped a magnitude at or below two, dropped a bare year, and stopped at 16.
Every one of those is correct for choosing bars and wrong for a candidate set -
the collapsed repeat is exactly the series a trend chart exists to show. Nothing
in the candidate pass dedupes and nothing drops on size.

**The span ends where the reading ends.** A trailing word is inside a quantity's
span only when it was read as the unit, so `1,200 MW` and `$4.5 billion` are
excerpts and `40 percent of` never is. A date's span is the whole match with
nothing trimmed off either end, so `15 March 2026` keeps the month word that
makes it readable on the page. Either way the excerpt is something a reader can
find, rather than a phrase the pattern happened to touch.

The written scales `lakh` and `crore` (including `lakhs` and `crores`) mean
100,000 and 10,000,000. The one-letter suffixes `k`, `m` and `b` mean thousand,
million and billion only when attached to a number with an explicit currency
symbol. `$811m` reads as 811,000,000 with unit `$` and excerpt `$811m`;
`15 m` still reads as 15 with unit `m`. An unknown attached currency suffix or
a separated one-letter suffix leaves the price unread. The reader does not
recover a bare number from an unsupported prefix such as `US$811m` or `-$811m`.
It also refuses a second magnitude word, as in `12 lakh crore rupees`, rather
than keeping only the first scale. Extraction and chart validation use the
same reader.

### What the date pass will read, and what it refuses

Four shapes, tried longest-first so a full date is never read as the bare year
inside it:

| Written | `value` |
| --- | --- |
| `2026-03-15` | `2026-03-15` |
| `15 March 2026`, `15th Jan. 2026` | `2026-03-15`, `2026-01-15` |
| `March 15, 2026` | `2026-03-15` |
| `2026`, alone and inside 1900-2100 | `2026` |

Everything else is refused, and each refusal is the same rule: a date the
article did not write is not a date it stated.

- **A relative date.** "Three years ago" resolves against a publication date the
 article never wrote (decision 4). The contract's value grammar refuses it too,
 so no producer can write one by accident.
- **A slash date.** `03/04/2026` is 3 April in one country and 4 March in
 another. Neither reading is stated, so neither is taken - the year is
 unambiguous and it is still claimed.
- **A day the calendar does not have.** `February 31, 2026` is refused outright
 rather than rounded to a day that exists, and the digits stay available to the
 number pattern.
- **A four-digit run that is not a year.** A price (`$2026`), a decimal
 (`2026.5`), a thousands separator (`1,200`) and a year either side of
 1900-2100 are all numbers.

1900 and 2100 are the bounds on a bare year.

### Two passes, one stretch of characters

Both patterns match `2026`. `settleCandidates` decides which keeps it: **the date
wins on any shared character**, whether the two spans are equal, nested either way
round, or merely crossing. The quantity is dropped whole. The rule and what it
costs are in the design rationale below.

The check is every candidate against every one already kept, which is quadratic
in one article and bounded by `elements.max_per_article` - it cannot grow with the
archive (Guardrail #12).

**The rule is between the two regex passes and is not a property of the table.**
The contract does not refuse an element whose span sits inside another's,
because a `quote` carrying a `quantity` inside it is the shape the
model-anchored kinds need and a blanket validator would refuse that too.

### What a pattern over fetched bytes can hand you

Fetched text is data (`CLAUDE.md` Guardrail #11), and a hostile or broken page can
follow a number with a 600-character hyphenated word, or state a 200-digit
serial number. Two bounds keep that from raising in the middle of an article:

- A value too wide to write is not a quantity. It is not emitted and it is not
 counted, because it never was one.
- A word too wide to be a unit is read as no unit. The element still lands with
 its span; only the unit reading is refused.

The bounds are the contract's own, exported as `VALUE_MAX_LENGTH` and
`UNIT_MAX_LENGTH`, so the producer refuses what the shape would refuse rather
than carrying a second copy of the numbers.

### The value is text, and it has one spelling

`4.2 billion` and `4,200,000,000` are one quantity, so they have to compare
equal as strings or pinning the value as text buys nothing. The pass writes the
plain decimal form with no exponent and no trailing zeros: `4200000000` for
both. `span_excerpt` still holds whichever of the two the article wrote.

## What the text-analysis service adds

The Work job asks the [text-analysis service](../text-analysis/text-analysis-api.md)
once per article, before the model
([`analyze-digest-article.ts`](../../../services/digest-worker/src/analyze-digest-article.ts)):
`Article.text` goes out and labelled spans and sentences come back. The pipeline reads
`label`, `start_char` and `end_char`; the words the reply carries are only a check, and a
mention whose words differ from that slice of `Article.text` is dropped (Guardrail #11).
A service that cannot answer gives no mentions, and the item goes on (`CLAUDE.md`
section 1a).

A mention whose label is mapped to `not_quantity` in `elements.label_kinds` (DATE, TIME
and ORDINAL by default) drops every `quantity` row it overlaps: no pattern can tell that
"3rd" or "10 am" is not a figure. Labels mapped to `entity` or `place` build no element.

### One failure no re-slice can see

A mention with the wrong label drops a real figure or keeps a false one. The span is real,
so the span check passes. Nothing from the service is stored beyond the effect on this
table.

## The span-drift invariant

A span is two integers, and integers do not know when the string underneath them
has changed. `Article.text` is derived from a page we fetched, through a
sanitizer and a truncation cap, so it moves when any of those three move.

`extractDigestVisualElements` re-slices every span against the text it hashed and
raises `SpanDriftError` on a mismatch, which is its own arithmetic being wrong.
`measureDigestVisualExtractionHealth` catches that error and writes
`span_integrity=false` on the item's row: the item degrades and the run
continues. A shape refusal is deliberately not caught, because a payload the
contract will not hold is failing for every article that took the same path, and
a rate that swallowed it would report the run as healthy.

Nothing writes an element table to disk: `span_excerpt` is article body text,
which no published payload may carry.

**What it does not answer.** Whether the table is *complete* for that text, and
whether a span moved onto identical characters elsewhere: the excerpt, the value
and the unit are unchanged there, and only `sentence_index` could be stale.

## `context` is gone, and this is the sentence saying so

The retired planner's `NumericFact` carried `context`: a whitespace-cleaned
window of the words around a number, about 50 characters back and 30 forward,
snapped to word boundaries. This shape does not have it.

A derived string is replaced by a pointer. `sentence_index` plus the span says
where the words are, and `Article.text` still holds them, so nothing keeps a
second copy of the reader's sentence. That derived string retired with its
producer on 2026-09-13, and this contract never carried it.

## Design rationale

### Break the build on what our own code gets wrong; degrade the item on what one article's data can

`derived_provenance_complete` breaks the build. A displayed value tracing to
neither a Tier 1 element nor a complete provenance chain is a number our own code
could not follow, so it is already wrong everywhere that path runs.

`span_integrity_pass` degrades the item. Span drift is a source text moving -
true of one article, and saying nothing about a sibling. A day of 500 stories
must not fall to one drifted span.

That asymmetry is the whole rule, and it is why the span invariant is the only
exception: every other integrity claim here is a claim about arithmetic we
control.

### A date takes the characters from any quantity it touches

Two patterns read one string and both match `2026`. The pass with the **closed
vocabulary wins**: dates accept a fixed list of calendar shapes and a four-digit
run inside 1900-2100, numbers accept any run of digits. Specificity is the only
property of two patterns that compares mechanically - pass order, span length and
write order are accidents of how code is arranged. A third pass declares its
place in the order `settleCandidates` sorts by, or it does not ship.

It covers all four ways two spans can meet, not just the exact tie, or `15 March`
and `2026 hit` would both stand beside the date they sit in.

Measured 2026-09-08 over the nine bounded fixtures: the rule dropped eight
quantities and every one was a year. Two were worse than a plain year - `2027
after` and `2027 only`, where the next word had been read as a unit.

**Why not keep a quantity that carries a unit?** Those same two carry one, because
`after` and `only` are not in the 61-word stop list. The unit reading is itself a
guess; conditioning precedence on it stacks two guesses.

**What it costs, stated:** a real four-digit count written without a separator
loses - "the survey drew 1994 responses" yields a date and no quantity. Write
`1,994` and it survives. A missing candidate degrades one chart; a wrong bar
publishes a figure the article never stated. A test carries the case.

The rule lives in the producer, not the shape: `ElementTable` allows overlap on
purpose, because an `entity` holding a `quantity` ("Boeing 737") is a shape the labelled
kinds make.

### The verbatim slice is `span_excerpt`

`raw` is whitespace-cleaned and drops the magnitude word and the unit -
`"$4.5 billion"` becomes `"$4.5"` - so it is not a slice of anything.

`surface` already means "a place something is shown" in 458 sentences across this
repository, `CLAUDE.md` included. A second meaning inside one contract
is how a word stops carrying information.

`span_excerpt` binds to `span_start` and `span_end` by name, and the invariant is
checked rather than promised: `len(span_excerpt)` equals `span_end - span_start`.
A cleaned string shortens without moving the offsets, so the shape refuses it.

**Why not a slice plus a normalised reading form?** Normalising is a judgement, so
a normalised string in Tier 1 would be the first Tier 1 field a model could
plausibly write, and the tier would stop meaning anything. In Tier 2 it already
exists twice, as `entity` and `measure_canonical`. For a quantity, `value` and
`unit` are the reading and a display form is derivable.

### `candidates_found` is uncapped, keyed by kind, and required

`elements.max_per_article` bounds what a pass keeps, so `len(elements)` saturates
and stops measuring the article. `candidates_found` is what the pass matched
before the bound applied.

**Required, not defaulted**, because a default of zero cannot be told apart from a
pass that found nothing. **Keyed by kind**, because a total that mixes dates into
quantities stops answering the density question the moment the date pass writes
into the same table, and a total cannot be split back apart. **Checked**: a cap
only removes, so a table keeping more of a kind than it counted does not load.

### Shared vocabulary lives in one pass

The number pattern, the magnitude and percent words, the unit stop list and the
year bounds live in `extract-digest-visual-elements.ts`, so the two passes read one
vocabulary. A duplicated regex is a second definition that drifts the first time
either is fixed.

### Mentions do not assign tags

A mention chooses no reader-facing tag: it can only drop a `quantity` row. The
configured label map and the re-slice enforce this, not a check for particular
words in a prompt.

### `extractor` is `model`

The contract carries `model` for spans a statistical or a language model pointed
at; no producer writes it now. The field names **who found it**, not what shape was
asked for.

## Rejected alternatives

| Option | Why rejected | Authority |
| --- | --- | --- |
| Name the slice `surface` | The word already means "a place something is shown" in 458 sentences here, `data-surface` included. A second meaning inside one contract makes the word stop carrying information | Fowler |
| Name the slice `raw`, or reuse `NumericFact.raw` | It is whitespace-cleaned and drops the magnitude word and the unit, so it is not a slice and cannot prove provenance | Fowler, row 4 decision 2 |
| Two fields: the slice plus a normalised reading form | Normalising is a judgement, so it cannot be Tier 1 without breaking the tier; in Tier 2 it duplicates `entity` and `measure_canonical`; for a quantity it is derivable from `value` and `unit` | Andre |
| A per-element text hash | Redundant against the per-article hash plus the re-slice, and it is a hash per element on every article for ever | Fowler |
| One flat tier | Then nothing distinguishes a character range code cut from a word a model chose, which is the entire trust argument | Andre |
| Ship only the two kinds that have producers | Six kinds in one contract with one changelog entry is cheaper than four later widenings of a persisted shape | Fowler |
| Carry the element cap in the contract | A cap is a tunable and lives in `config/` (Guardrail #6). The shape says what an element is, never how many a producer keeps | Fowler |
| Reuse `numeric_facts` as the candidate source | It collapses a figure repeated across two periods, drops a magnitude at or below two, drops a bare year, nulls a stop-listed unit and stops at 16. Every one of those is right for picking bars and wrong for a candidate set | Row 2 decision 2 |
| Repair `numeric_facts` in place instead of adding a pass | Its caller wants the drops. Two callers want opposite things, so they are two functions | Fowler |
| Count the candidates after the cap | A capped counter returns a plausible integer, so the failure is silent. The count is taken before the cap or it is not a count | Andre |
| One total instead of a count per kind | It stops answering the density question as soon as the date extractor writes into the same table, and a total cannot be split back apart | Fowler |
| The quantity wins an overlap, or the longer span wins, or the first pass wins | Length and pass order are accidents of how the code is arranged. On the captured pages the quantity reading was the wrong one every time: eight dropped quantities, eight of them years, two of them years with the next word read as a unit | Andre |
| Keep the quantity when it carries a unit | `2027 after` and `2027 only` both carry one, because `after` and `only` are not in the 61-word stop list. The unit reading is a guess, so conditioning precedence on it stacks two guesses | Andre |
| Refuse every overlapping span in `ElementTable` | A `quote` carrying a `quantity` inside it is the shape plan 11 needs, so a blanket validator would have to be reversed. The rule is between the two regex passes and lives with them | Fowler |
| Count `candidates_found` after the overlap rule | A date pattern that swallowed every figure would then report an article with no figures in it - the same silent failure the counter exists to prevent, one level along | Andre |
| Read `Month YYYY` as a date | The value grammar holds `YYYY` or `YYYY-MM-DD`, so it would need a day nobody wrote. The bare-year branch claims the year anyway, and dropping the branch also stops `may` and `march` being read as month names when no digits are near | Andre |
| Read a slash date | `03/04/2026` is two different days depending on the country. Choosing one states a date the article did not | Andre, decision 4 |
| Resolve a relative date | "Three years ago" resolves against a publication date the article never wrote, on the very plan that establishes the trust boundary | Andre, O45 |
| Duplicate the number pattern in the new pass | Two definitions of one concept, and the first fix to either would land in one of them | Fowler |
| Raise on a 200-digit run or a 600-character unit word | Degrade, do not fail (`CLAUDE.md` section 1a). A pattern over fetched bytes will meet both, and one hostile page must not take an article's whole table down | Andre |
| Ask the model for coreference chains | Exact and prefix matching over spans code already holds does most of it, and the model's version cannot be span-validated | Andre, pseudo-plan 10.6 |
| Run the settle rule over the labelled kinds | A quote holds every figure inside it, so precedence would delete one of the two. The rule is between the two patterns and the merge happens after it | Fowler |
| Keep every mention as its own element | Repeated names spend slots of `elements.max_per_article`. The chart resolver can anchor a cited label in its supporting sentence, independently of deduplication. | Andre |
| Keep only the names near a figure | It needs a distance, which is a new knob and so a design question; `elements.max_per_article` already bounds the table | Andre |

### Why the schema stem is `element-table`

One `source_text_hash` per article, never per element, needs a per-article
container. The contract is `ElementTable` and its stem mirrors its class, the way
every other stem here does.

## See also

- [../contracts/schemas.md](../contracts/schemas.md) - the contract subsystem: the base model, the registry, and what binds the frontend's hand copy.
- [../publishing/visuals.md](../publishing/visuals.md) - the picture, which is decided from this table.
- [../../../CLAUDE.md](../../../CLAUDE.md) Guardrail #12 - every read must have a fixed-size input.
- [../../../CLAUDE.md](../../../CLAUDE.md) - Guardrail #3 (contracts before logic), Guardrail #6 (no hardcoding), Guardrail #11 (fetched text is data), section 10 (schema versioning).
- [../summarize/prompt.md](../summarize/prompt.md) - the call that is shown tables built from this table, and why it is shaped as it is.
- [../text-analysis/text-analysis-api.md](../text-analysis/text-analysis-api.md) - the service whose labels become the entity and place elements.
