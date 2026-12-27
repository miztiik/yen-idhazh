# Classification

**Last Updated**: 2026-12-27

Every label this project puts on an article: what the word means, who decided
it, and whether a reader ever sees it.

[taxonomy.md](taxonomy.md) is the companion and the two do not overlap. That
page answers **what the vocabularies are** - vertical, desk, lens, event, and
how they differ. This one is the register: **for each label an item carries,
where the value came from and what happens to it.**

The digest reads [current sections and tags](../architecture/contracts/schemas.md#one-source-of-truth-and-nothing-generated-from-it),
which the worker assigns to its prepared shard. The register below keeps the
legacy fields (`vertical`, `desk`, `lenses`, `events`, `entities`) that saved
days carry; a current item carries no feed vertical, events or entities.
A current story without a section stays in All Stories with any tags it earned,
but has no section pill or section count. There is no secondary section,
implicit Other, or fallback to the carrying feed.

## A classification is a label, not a grade

Everything on this page says something about the **article**. Nothing on it
ranks a publisher, scores a summary or decides what publishes.

That line is this page's own scope, not a contract rule.
[`../../CLAUDE.md`](../../CLAUDE.md) section 1a now makes LLM-as-judge primary
evaluation: a model verdict may run in a production workflow, may score live
content, and may determine publication. None of that happens here. **A label
says what a story is about; it never decides whether the story runs.**

Where a label does reach a reader it reaches them as a word about the article,
never as a judgement of the newsroom. The practical test is the `announcement`
mark: it tells a reader the organisation in the story is the one talking, which
is a fact about the piece. It is one edit away from reading as a verdict on the
publisher, and one false positive on real reporting would cost every other mark
on the page its credibility.

## The register: what an item carries

On a saved day the feed declared the article's source vertical, and the work
stage used configured semantic comparison groups to assign the desk and taxonomy
labels, with a curated phrase tagger when its encoding step failed.

| Field | Vocabulary | Who decided it | What a reader sees |
| --- | --- | --- | --- |
| `vertical` | `verticals` in `config/taxonomy.json` | the feed that carried the item, through `FeedDef.vertical` | the desk heading, and the item's own address |
| `desk` | active vertical definitions in `config/taxonomy.json` | the article classifier, when the configured confidence and ambiguity rules allow one | the desk heading |
| `lenses` | active entries in `config/taxonomy.json` | the article classifier, with phrase tags as the encoder-failure fallback | a tinted chip the item earned, in one wrapper |
| `events` | active entries in `config/taxonomy.json` | the article classifier, with phrase tags as the encoder-failure fallback | **nothing** |
| `entities` | active organisation entries in `config/watchlist.json` | the article classifier, requiring a configured name or alias as evidence | **nothing** |
| `article_kind` | active entries in `config/taxonomy.json` | Turn 1 classifies the article itself, not the feed | configured format label for Announcement, Research and Opinion |
| `sentiments` | active entries in `config/taxonomy.json` | Turn 1 digest model classification (`positive`, `negative`, `neutral`; `mixed` retired 2026-11-29) | tinted outcome pill on the card eyebrow with hover/focus/tap taxonomy tooltip, mapped via `display_name` |
| `stance_axes` | active axes in `config/taxonomy.json` | Turn 1 digest model classification, gated by a recognized article kind | tinted stance pills on the card eyebrow for non-declined axes with hover/focus/tap taxonomy tooltips; the effective stances are recorded in `item-health` for classified kinds |

The article classifier uses the [job-local search encoder](../architecture/text-encoder.md#the-search-encoder)
and configured comparison text; it does not ask a prompt to name a lens or
event. The article's sanitized title and body are compared with configured
target descriptions. Feed vertical remains the identity and provenance of the
source; semantic assignment never rewrites it. `entity` also names an
element-table field, the slug of the organisation a figure describes, which
nothing writes now. Different word, different job.

`events` and `entities` reach no reader at all. Saved days store them under a
versioned schema, and `FORBIDDEN_FIELDS` in
`frontend/src/lib/payload/project.ts` strips both out of the published day
payload. That is a cost carried knowingly rather than a defect: it is written
down here so the next person meets it as a decision rather than as a surprise.

How each mark is drawn, and why reports and analysis carry no format label, is
[../architecture/publishing/what-a-story-shows-and-where-each-fact-sits.md](../architecture/publishing/what-a-story-shows-and-where-each-fact-sits.md).
This page does not restate it.

## The rules a label obeys, and what each one is protecting

**1. The vocabulary is config, never code.** One JSON file holds the id, the
display name, the definition sentence and any weight. The digest takes its
allowed labels and stance questions from that file, without repeating every
definition in [the model's instructions](../architecture/summarize/prompt.md).

**2. The definition describes the label.** Its meaning is the sentence committed
beside it, not just its id or display name. A measurement against an older
meaning is not a measurement against the new one, so keep its taxonomy version.

**3. Nothing is derived from an id or a display name.** Measured 2026-08-26 over
1,889 published items, deriving lens terms from the id tagged 88.2 percent of
them, because `ai` sits inside `said`. A rule that cannot be stated in the
vocabulary file has to be written in it.

**4. Label the exceptions, never the rule.** A format label is useful only when
it adds something about how to read the piece. Missing or unknown kind is not a
label and never inherits one from the feed.

**5. Describe the piece, never what is missing.** "Unverified" describes an
absence; an absence is somebody's fault; a reader decides the fault is the
publisher's, and the mark becomes a verdict on a newsroom. "The company's own
account" describes a presence. Same warning to the reader, and no blame.

## Recorded is not rendered

A label can exist on the payload, be committed, be versioned and schema-gated,
and render nowhere. `events` and `entities` on saved days are in that state.

That is the safe starting state for a label rather than a failure of one. A mark
on the reading page is a claim we are making to a reader, and the evidence for
making it is a distribution somebody has looked at - which cannot exist until
the label has been recorded for a while. So the order is: record, read the
numbers, then decide whether a reader is better off seeing it.

**The reverse order has a name and it is the failure mode this section exists to
prevent**: a mark shipped on the day the field was added, drawn on a distribution
nobody had seen, on an item where it happened to look right.

## Independent classification encoding configuration

`classification_encoding` in `config/idhazh.json` controls semantic assignment
independently of `assist`, which controls archive search. It declares its own
model revision, assets, digests, width, token limit, encoding modes, comparison
groups and assignment thresholds. `model_digests` must include `config.json`,
whose declared capacity and hidden width are checked before encoding. The current declaration points to the same
committed model bytes as search, but neither settings nor defaults are shared.

Each comparison group names a JSON source, one entry list, the identity field,
ordered text fields, exact-match filters and a destination. Text fields accept
strings or string lists; lists are flattened in order and joined with `. `.
Sources are fixed paths in config, not discovered directories. The digest worker
reads the one `desk` group and the one `lenses` group; the `events` and
`entities` groups in the committed config are declared and not read, so current
items carry no events or entities. Adding a group requires configuration only
when its source fits the declared descriptor shape and its destination is already
supported.

At the start of a work run, the worker validates both groups and asks the search
encoder for one vector per selected target. After extraction sanitizes fetched
text, each article is encoded and compared with both groups in memory. The desk
group supplies the article's section when it clears the group's score floor and
the configured ambiguity margin against the next candidate; it never changes
`article.vertical`, which remains the feed's identity. The lens group supplies
tags above its own threshold. The model's verified `config.json` supplies its
maximum token capacity and hidden width; values beyond those known limits fail
validation. A missing encoder binding or an encoding failure drops semantic
comparison, as [below](#label-decisions-for-prepared-shards). Our configuration,
asset digest, binding identity and vector dimension checks still fail the shard
instead of looking like an empty classification.

`minimum_similarity` is a group's floor. `minimum_similarity_by_id`, allowed
only for the lens group, gives one tag its own floor. The floors and ambiguity
margins are tunable policy, not measured accuracy. Changing a tag floor does not
change desk assignment or the phrase fallback.

The tag floors were set on 2026-12-27 from each tag's highest-scoring articles of
2026-12-17 to 2026-12-26 (7,285 articles, 2,141 with their full text), judged by
headline and summary. Each floor sits where right answers thin out: at least 8 in
10 articles scoring within 0.01 above it were right, and fewer than 8 in 10 of
those within 0.01 below it.

| Tag | Floor | Articles at or above it | Right among them |
| --- | --- | --- | --- |
| `china` | 0.33 | 86 | 93% |
| `chips` | 0.34 | 83 | 92% |
| `cyber` | 0.38 | 104 | 92% |
| `markets` | 0.33 | 23 | 83% |
| `trade` | 0.36 | 136 | 90% |

`war` has no floor of its own. Book and film pieces scored as high as war
stories, so no floor separates them, and it keeps the group floor of 0.84, which
no article reached. A changed tag definition changes its scores, so its floor is
then read again from a new table.

The consumer stores no target vectors, article vectors, scores or comparison
matrices. Vectors exist only in the consuming process. New day-metrics records
omit the retired `label_similarity` diagnostic; the optional field remains in
the read contract for existing historical records. Historical state is not
rewritten or deleted.

## Label decisions for prepared shards

The worker uses the same verified encoder, tokenizer cap and comparison scores
for prepared text. It sends the shard's verified item IDs, the configured label
policy and scores to one local TypeScript command over stdin and stdout. The
worker assigns no events or entities. Article text and vectors
never go to the command.

The command chooses at most one section. The winner must meet the configured
desk floor and be clear of any other qualifying section by the configured margin.
Each tag must meet its own floor, independently of section membership. When
semantic comparison drops, the worker sends existing phrase matches for active
tags instead. Those matches do not assign a section. The worker records its
choice on the [item-health row](../architecture/sources/item-health.md) as
`section_ids` and `tags`.
An encoder that does not answer, or one that skips a text, drops semantic comparison
for the whole shard and logs one `digest_label_evidence_degraded` line naming the
reason. The client cuts each article to the process's character cap first, so a long
article is read as far as the cap allows and not skipped
([the client](../architecture/text-encoder.md#calling-it-from-typescript)).

The worker checks the whole reply against the selected item IDs and remaining
shard time before writing any prepared Article or starting summary. Bad or
missing evidence fails the shard; a validated null section is a decision, not
an outage. Saved Articles and the corpus reader retain recorded labels without
reclassifying old items or inventing an offered URL or carrier count.

## Design rationale

**Why keep classification settings separate from search.** The same model bytes
can serve both jobs, but changing a search limit or model must not silently
change article assignment. Separate declarations make each behavior reviewable
and independently evolvable.

**Why compare targets once per work run.** Configured taxonomy text changes only
when its source changes. Holding the corresponding vectors in the work process
avoids repeating encoder work for every article without creating a persistent
cache, a generated artifact or a stale-vector rebuild step.

**Why named entities need literal evidence.** Similarity to an organisation
profile says that a story is about a related industry, not that it names that
organisation. A configured name or alias supplies the identity evidence; the
similarity and ambiguity rules only help choose among evidenced candidates.

**Why the tag floors differ.** The score a right article reaches depends on the
tag's definition text: the clearest cyber stories score 0.50 to 0.69, and the
clearest China stories under 0.48, so one floor would drop most China tags or
admit wrong cyber tags. No labelled reference set establishes their accuracy, so
they are not reported as measured quality.

**Why new day records omit comparison diagnostics.** Comparison scores are used
to decide configured article fields during the consuming run. Persisting a
separate daily aggregate adds no input to that decision and would retain a
second, non-reader-facing measure with no demonstrated use.

## See also

- [taxonomy.md](taxonomy.md) - what a vertical, a desk, a lens and an event are, and how they differ.
- [../architecture/publishing/what-a-story-shows-and-where-each-fact-sits.md](../architecture/publishing/what-a-story-shows-and-where-each-fact-sits.md) - how each mark is drawn, and the cap on how many an item may carry.
- [../architecture/sources/discovery.md](../architecture/sources/discovery.md) - why a lens and an entity never get a feed list of their own.
- [../architecture/sources/trust-boundary.md](../architecture/sources/trust-boundary.md) - why fetched text is data and never instruction.
- [digest.md](digest.md) - what a published day holds.
- [../how-to/measure-a-classifier.md](../how-to/measure-a-classifier.md) - how the reference dataset behind an accuracy figure is built, and what makes that figure still mean something a month later.
- [../../CLAUDE.md](../../CLAUDE.md) - section 1a (what a model verdict may decide) and Guardrail #11 (fetched text is data).
