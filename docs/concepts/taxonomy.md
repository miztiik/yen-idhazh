# Taxonomy

**Last Updated**: 2026-12-30

A section says what a story is mainly about; tags identify other subjects that
matter to the story. The source catalog decides neither. Source tiers and
stable feed identity are covered by
[source classification](../architecture/sources/source-classification.md).

## Current article labels

`config/taxonomy.json` owns the `sections` and `tags` vocabularies. The worker
uses article evidence to pick at most one section and any earned tags from the
active vocabularies. An article with no section remains in All Stories and
keeps its tags. [Classification](classification.md) owns the decision and the
reader's treatment of these labels.

Events record what happened, separately from section and tags. They remain in
internal records and are stripped from the published payload. Article kind,
sentiment and stance have their own vocabulary and do not change a source ID
or a section assignment.

## Why viewpoint is five independent axes

One political line would force unrelated arguments onto one score and would
make most articles look silent on all of it. The stance vocabulary therefore
uses five independent axes, each with its own `not_applicable`. A piece can be
clear on one question and silent on the other four.

The state-power and personal-sphere axes need one explicit tie-break:
`constitutionalism` asks whether an accepted state power is checked; the
personal-sphere axis asks whether the power should exist at all. Judicial
oversight on an accepted database is constitutionalism. Rejecting the
database's existence is civil libertarianism.

## Reading older articles

An older edition keeps its recorded `desk` or falls back to its recorded
`vertical`, and keeps its recorded `lenses`. A saved ID can contain a legacy
vertical prefix; a new ID derives only from the canonical URL key. The catalog
has one current spelling for each vocabulary. Python reads the current keys
through its existing attributes for older readers and accepts the old input
spellings at the taxonomy contract. No archived edition is relabeled.

## The definition text is the label

An entry's `definition` says what the label means in this project, while its
id stays stable. A task may need the definition in its instructions, or may
use a familiar label without repeating it.

**It is config.** Edit the sentence in
[`../../config/taxonomy.json`](../../config/taxonomy.json) and tasks that read
definitions use the new text on the next run. No code change or schema
regeneration. The taxonomy schema bounds the **shape** - which keys are there, the id
pattern, the sentence's length - and never the words. Enumerating the members in
the schema would make adding a word a schema change and a release, which is the
state this vocabulary spent weeks in.

[Digest classification](../architecture/summarize/prompt.md#one-summary-request-with-a-separate-visual-request-when-needed)
uses this file for the allowed labels and the short stance questions.
The worker opens the stance gate only when the active entry in `article_kinds`
sets `opens_stance_gate`. No feed or publisher label participates.

**Two bounds, and both have a reason rather than a taste behind them.**

- **240 characters a sentence.** A definition is about 26 tokens: the 20
  committed today are **512 tokens** together, and the block they render into -
  headings, ids and display names included - is **636**. Measured 2026-09-12
  with `llama-tokenize` against the pinned `Qwen3-8B-Q4_K_M`; tokenization is
  deterministic, so there is no spread, and two runs returned 636 both times.
  240 characters is roughly twice the committed average: room to sharpen a
  sentence, not room for a paragraph. The bound matters because a labelling
  prompt has to carry every sentence it labels against, so the block is a cost
  paid on every such request.
- **An offered entry must carry one.** A word put in front of a model with no
  sentence beside it is a word it cannot read, so `Taxonomy` refuses a taxonomy
  whose active entries are not all defined.

**Changing a sentence has a cost, and it is not the run.** Every figure measured
against the old text is stale from that day. A measurement records which version
of this file it was taken under for exactly that reason, and a stale figure is
marked rather than deleted - the comparison between a number taken before a
definition sharpened and one taken after is the interesting one.

## Draft, active, retired: what reaches a prompt

`status` is a control rather than a convention, and `definition_block` is where
it is enforced.

| Status | In a prompt | On a page | What it means |
| --- | --- | --- | --- |
| `draft` | no | no | The word exists in the file so a person can read it in context. Nobody has approved it |
| `active` | yes | yes | A person committed it, and it carries its definition |
| `retired` | no | yes, on a day that already carries it, under its own display name | A tombstone. The word stops matching and stops being offered, and `retired_on` says when |

A draft contributes no byte at all - not a heading, not a blank line - which is
asserted by writing a sentence onto a draft entry and requiring the rendered
block to be unchanged. `is_auto_discovered` says a model proposed the entry
rather than a person writing it, and the marker survives promotion: a word that
arrived from an article read six weeks ago reads exactly like one a person
chose, and the difference is the first thing anybody asks when a label looks
wrong.

**A retired id is tombstoned, never deleted.** The precedent is committed and
already paid for: `ai-roi` was retired on 2026-08-30 rather than removed, so the
days that carry it stay valid. Deleting an id rewrites what a published day said.
Since 2026-09-12 the contract no longer makes deletion impossible, so this is a
rule a person keeps rather than one the type keeps for them - and
[Every id is an open slug](#every-id-is-an-open-slug-and-the-vocabulary-is-this-file)
says what the page does on the day somebody breaks it.

## Science and Climate, and the eight lines that decide them

Two desks and one lens arrived on 2026-09-14, all three as **drafts**: committed,
defined, offered to nobody. They exist because twenty people labelling 641
articles independently reported the same holes - a science desk (13 of the 20), a
climate desk and lens (11), and four more nobody has built yet. Roughly one
article in five had been filed on a desk that named nothing about it, mostly
absorbed by `business-economy` as a shrug.

The two sections are active and the climate tag remains a draft. An active
section needs an authored definition, not a dedicated feed list.

**The eight tie-breaks below are the interesting part, and every one of them came
from a labeller who hit it and could not resolve it from the definitions alone.**
A definition is capped at 240 characters and has to be short enough to score a
model against; these are the sentences that did not fit.

1. **A single disaster is `world`, not `climate`.** A flood, a storm, a wildfire
   or a heatwave reported as an event - casualties, rescue, damage - is `world`.
   It is `climate` when the piece is about the climate behind it.
2. **`science` is the study; `climate` is the warming.** For an earth or life
   science piece: if the method or the finding is the news, `science`. If warming
   or habitat loss is the cause the piece is about, `climate`.
3. **Research in any field is `science`** - economics, mathematics, archaeology,
   psychology, as much as physics or biology. **And the news has to be the
   finding**: a study used as evidence in a country story leaves the story where
   it was. That second half is rule 2 generalised, and it is what stops `science`
   swallowing most foreign reporting.
4. **A paper about a computational or statistical model is `ai`, whatever it is a
   model of** - a weather model, a glucose model, an earth-observation model. A
   physical model is not one; a Hamiltonian is physics.
5. **A quantum result or experiment is `science`; a quantum product, acquisition
   or funding round is `business-economy`.** Finding or deal.
6. **Chemical pollution, waste, plastics and land-use disputes are not
   `climate`.** The desk covers greenhouse gases, warming and the living world.
   There is no environment desk, and three separate labellers asked for one.
7. **Air pollution is not greenhouse gas.** A particulate or smog story is a
   health or policy story unless carbon is the subject.
8. **How power is made, priced or financed stays `energy`**, even framed as
   decarbonisation. A net-zero target is `climate`; a gigawatt of solar is
   `energy`. Equally both, keep `energy` and add the `climate` lens.

**A lens never repeats its own desk.** `climate` on the `climate` desk is a chip
that says what the page already says, and by the fourth item it is wallpaper. The
lens marks a warming thread running through a story that is mainly about
something else, which is what makes it worth a chip at all. Three of six
labellers asked; this is the answer, and the lens definition now carries it.

**What is still missing, named rather than left to be rediscovered.** No desk
covers health or medicine outside research, crime and courts, culture or sport,
consumer technology, or the environment when it is not warming. Each was asked
for by more than one reader. Adding a desk is a config edit; deciding a desk is
not, and nobody has.

## What changing the vocabulary costs

| Change | Cost |
| --- | --- |
| A definition sentence | A config edit. The next classification work run encodes the current configured text |
| A display name | A config edit. The id is what payloads carry, so nothing is orphaned |
| A section | A config edit, **and an icon**. Every section needs `frontend/src/lib/icons/svg/topic-<id>.svg`, because a topic pill builds its icon id from the config - `frontend/tests/icons.spec.ts` resolves the set against this file and fails naming any id nothing draws. Adding `science` and `climate` on 2026-09-14 turned that test red, which is the test working |
| A tag or event ID | A config edit; the renderer reads tag names directly from the taxonomy |
| Retiring any of them | `status` and `retired_on` in config. The id stays, and so does its name |
| Deleting one outright | A config edit, and every published day that carries the id starts showing the id itself in place of the name. Retire instead |
| Any of the above that reaches an **active** group | The next classification work run encodes current selected entries in memory. There is no committed label-vector file to rebuild. Retired entries are excluded by the configured exact-match filters |

Classification targets are built from the current configured source at the
start of each consuming work run and held only in memory. This avoids a stale
committed target file; it does not rewrite older articles or historical day
records when the vocabulary changes.

## Every id is an open slug, and the vocabulary is this file

A lens id and an event id were closed enums in code until 2026-09-12, so adding
or retiring a word meant editing code,
regenerating four schemas and cutting a release. That is the opposite of the
rule this page opens with, and it is why the lens vocabulary had not moved.

**What closes the vocabulary is this file, and it always was.** Nothing can
invent a label:
[`classify-digest-labels.ts`](../../services/digest-worker/src/classify-digest-labels.ts)
picks ids from the lists this file declares, so a hostile page can win itself a
word we already publish and can never mint one (Guardrail #11). A closed type in
code was a second copy of that guarantee, and a second copy is what drifts.

**What the open type buys is that a frozen day still reads.** A closed type
refuses a payload whose word this file has since stopped carrying, so the only
safe way to remove a lens was never to remove one. An open slug reads it, which
is what makes `status` a real choice rather than the only choice.

**A published day is never edited by a vocabulary change.** Measured 2026-09-12
over the 22 committed days and 8,922 items, `ai-roi` is carried by 18 of them -
12 on 2026-08-27, 3 on 2026-08-28 and 3 on 2026-08-29 - and until that day the
page rendered none of the 18, because the reading side dropped any id it could
not name. It now keeps the id and shows:

| What config holds | What the chip says |
| --- | --- |
| An active entry | Its `display_name` |
| A retired entry | Its `display_name`, unchanged. A tombstone stops matching new items; it does not un-say an old one |
| No entry at all | The raw id, `supply-chain` rather than a blank. It is deliberately ugly: it is only reachable once somebody deletes a word a published day still carries, and the alternative is a day quietly saying less than it said |

The id a chip falls back to is our own committed slug and never fetched text,
so this is the same move `Sources` already makes for a retired feed - a
tombstoned `source_id` that stops resolving shows its slug rather than
relabelling the item.

## Design rationale

**A US left-right axis is not the project vocabulary.** It collapses several
independent questions and returns empty on most non-US reporting. Separate
fields preserve one article's actual arguments without forcing unrelated
issues onto a borrowed political line.

**The topic belongs to the article.** A shared feed can carry unrelated subjects,
so tying section coverage to a feed list suppressed good articles on a thin
section and mislabeled articles elsewhere. Source access remains a separate
decision. Saved source floors only explain the editions that recorded them.

**The closed enum was a second copy of the vocabulary, and it was the expensive
one.** Lens and event ids were closed enums until 2026-09-12, which made the
code and `config/taxonomy.json` two places one list of words lived. The
type never protected anything the file did not already protect - the matcher can
only return a key of the mapping this file builds - and it charged a code change,
four regenerated schemas and a release for a word. What it did protect was the
wrong thing: it made DELETING an id impossible, which reads as safety and is
really the closed type refusing to read a day it can no longer name.

**What that cost was paid in silence, which is why it took a measurement to
find.** The reading side dropped any id it could not name, so the 18 committed
items carrying the retired `ai-roi` each rendered one chip fewer than their own
payload held, and no test, no gate and no schema said so. A rule stated as "a
tombstone can never return to the page" sounds like restraint; what it did was
edit three published days.

**An id is immutable and a display name is not.** Payloads carry the id, so
renaming what a reader sees never orphans a day written under the old label.
That split is why a rename is a config edit rather than a migration.

**Nothing is derived from an id or a display name.** The measured cost of the
obvious shortcut is in the lens section above: 88.2 percent of items tagged,
because `ai` is a substring of ordinary English. A matching rule that cannot be
stated in the file has to be written in it.

**The definition text is config, and that is a choice with a name.** The
alternative is a prompt template carrying the words, which puts the vocabulary
in two files that drift, and makes every wording change a code review rather
than a config edit. Change one sentence and the classification targets built
from it change at the next work run, with no code edit and no schema
regeneration.

**The schema gates shape only.** Listing the members would mean adding a word is
a schema change, a regeneration and a release. A vocabulary that expensive to
move does not move, which is the state the lenses were in for weeks.

**Term validation and matching have separate proofs.** The lens and event
models accept curated phrases and refuse a punctuation-first term or a
one-character word at the keyword field. Each refusal isolates one existing
constraint; scanning today's valid terms cannot prove that invalid terms are
refused. The digest worker's phrase tagger has its own tests in
[`classify-digest-labels.test.ts`](../../services/digest-worker/test/classify-digest-labels.test.ts),
and separate committed-config checks still require active lenses and events to
carry terms and every watched entity to carry an alias.

## See also

- [glossary.md](glossary.md) - the other half of the vocabulary: the words for the machinery that runs, rather than the words put on a story.
- [classification.md](classification.md) - what a label on an article is, where each one comes from, and what a reader sees.
- [../architecture/publishing/autotune-desk-assignment.md](../architecture/publishing/autotune-desk-assignment.md) - how to evaluate a change to the section boundaries.
- [feed.md](feed.md) - what a feed is.
- [digest.md](digest.md) - what a published day holds.
- [config.md](config.md) - every tunable knob, including the ones named here.
- [../architecture/sources/discovery.md](../architecture/sources/discovery.md) - how a vertical's feeds are chosen and weighted.
- [../architecture/contracts/schemas.md](../architecture/contracts/schemas.md) - how a contract becomes the committed schema.
- [../../config/taxonomy.json](../../config/taxonomy.json) - the vocabulary itself.
- [../../backend/idhazh/contracts/taxonomy.py](../../backend/idhazh/contracts/taxonomy.py) - the shape it has to fit.
- [../../CLAUDE.md](../../CLAUDE.md) - Guardrail #6 (no hardcoding) and section 10 (schema versioning).
