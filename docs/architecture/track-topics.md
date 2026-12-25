# Topics, events and consolidated digests

**Last Updated**: 2026-12-24

How does a window of published stories become topics, events across days and one
consolidated summary per event? The `track-topics` service builds that map; it
publishes nothing on its own.

## The hierarchy

| Level | What it holds | How it is formed |
| --- | --- | --- |
| Topic | A broad subject over the window | BERTopic clusters over story groups, named by the local model |
| Event | One happening, followed across days | Story groups linked by vector similarity and shared names |
| Story group | Reports of the same story | The published day's own `same_story_as` and `also_ran_earlier` links |
| Digest | One consolidated summary of an event | The local model, checked against the reports it summarises: the central one, the newest and a spread between |

A repeated story is not dropped as a duplicate. Its reports become the inputs of
one digest, which also says what each report adds and where reports disagree.

## One run

1. **Read** the last `window_days` published days by name.
2. **Embed** every story once with EmbeddingGemma-2 and the clustering prefix,
   through the [job-local text encoder](text-encoder.md).
3. **Group** reports with the published links, and pick each group's most
   central report.
4. **Fit topics** with BERTopic on one report per group: UMAP to 5 dimensions,
   HDBSCAN, then keywords. Groups that fit no topic stay unassigned.
5. **Link events** across days with a second set of vectors (the similarity
   prefix) and the [story-cluster anchor checks](cluster-stories.md).
6. **Name** each topic (below), **digest** each multi-report event with the
   local summary model, and score digests with the
   [faithfulness scorer](evaluation/digest-faithfulness.md). The names are then
   written back into the saved BERTopic model.
7. **Score** the map: each name against its topic's centre, then every measure
   against its target.
8. **Report** a self-contained HTML page and a run summary.

Steps 1-5 and 7 need the encoder; step 6 needs llama serving.

## How a topic is named (LimTopic)

Following LimTopic ([arXiv 2503.10658](https://arxiv.org/abs/2503.10658)), the
model sees each topic's KeyBERT keywords and its **topic sentences**: the first
sentence of each of BERTopic's three most representative stories. With one
example in the prompt, it returns a 2 to 4 word name and a one-sentence summary.
Sentences from several stories keep the name about the topic rather than one
article. A reply that does not parse, or a title that is a sentence, names the
topic from its keywords and records why.

## Where Python is, and why

BERTopic and the fit scores are the only Python. No mature TypeScript library
covers BERTopic's pipeline: `umap-js` and `hdbscan-ts` provide parts of it,
without class-based TF-IDF, representative-document selection or model saving.
The workers (`services/track-topics/worker/`) receive vectors in a file and ask
the TypeScript parent to embed words over stdin and stdout. BERTopic is
installed without its declared dependencies, so PyTorch is never installed.
`gensim` computes topic coherence.

## Settings

`config/track-topics.json` holds every tunable value; a fresh clone runs on it.
The [API reference](../reference/track-topics-api.md) lists the methods.

## The quality measures

| Measure | Target | What a miss suggests |
| --- | --- | --- |
| Unassigned share | 15% to 30% | Clusters too loose, or too strict |
| Silhouette, on the 5D projection | 0.35 or more | Topics blur into each other |
| DBCV (density-based cluster validity) | 0.25 or more | Poor density separation |
| Coherence (C_v) | 0.55 or more | Keywords that do not occur together |
| Keyword variety | 75% or more | Topics recycle the same words |
| Largest topic share | 15% or less | One catch-all topic |
| Name faithfulness (median cosine of name and summary to the topic centre) | 0.65 or more | Names drifting from their stories |
| Replies parsed | 98% or more | The prompt or the model is unstable |
| Digests passed | 90% or more | Summaries failing the fact checks |

The map also counts pairs of stories inside a topic that are near copies
(cosine 0.90 or more) or related (0.65 to 0.90). Targets are read from the
configuration and never used to choose output.

## Design rationale

**EmbeddingGemma-2 instead of MiniLM.** It separates themes and events better,
reads 8,192 tokens against 256, and Assembly already embeds stories with it.
The cost is time: roughly ten times slower per story on a runner.

**One vote per story group.** Fitting on every report would let one syndicated
story become a topic of its own.

**Settings that differ from a textbook BERTopic recipe.** Each is deliberate:

- `min_df` is counted over stories. BERTopic applies its vectorizer to one
  joined document per topic, where `min_df=2` deletes every term used by only
  one topic.
- `KeyBERTInspired` is passed in a list with maximal marginal relevance. Alone,
  BERTopic 0.17 reads representative-document vectors by the wrong index.
- The language is `multilingual`, because the English mode strips hyphens and
  accents before counting.
- A new story joins a topic by cosine to its centroid. The cut-off is the
  topic's own 5th percentile, never under 0.5.
- No fixed duplicate or same-event bands: the published links already mark
  repeats, and event links need shared names below 0.88 similarity. Words that
  belong to one written name, such as a given name and surname, a place and its
  short form, or a name and its initials, count as one shared name.
- A keyword whose words all appear in a higher-ranked keyword is dropped.

**No two-dimensional projection.** The report lists topics, events and stories;
a scatter plot adds little to reading them.

**Event linking is tuned on one window.** Replayed on a 14-day window of 6,039
story groups against 37 hand-labelled report pairs, linking at 0.88 and, with
shared names, at 0.85 joins 16 of 17 same-event pairs and wrongly joins 4 of 20
different-event pairs; a 0.80 floor joined 14 and 13. Average linkage scored the
same and costs more code. Templated daily reports, such as city gold prices,
still join into one series.

**Clusters hold at least 15 story groups.** On 20 labelled story pairs from one
window, `min_cluster_size` 30 with `min_samples` 4 put 6 of 9 unrelated pairs in
one topic (renewables with US politics); 15 with 5 put none, splitting only
solar from grid and hydrogen. Seeded UMAP also differs between runner CPUs: on
identical vectors, three runs gave 53, 42 and 42 topics at 30/4, and 93, 92 and
92 at 15/5. The report's clustering variants table still shows 30/4.

**A false event link is the main risk.** A digest of two different events can
read well and still pass a faithfulness check, because each sentence has some
supporting report. The controls are the anchor checks, the per-report
additions and the source headlines shown beside every digest.

**A digest is checked sentence by sentence against all its reports.** A merged
sentence draws on several reports, so no single one need support it. The
weakest sentence decides, and a refused draft stays in the map and the report.
`compromise`, already used by feed planning, splits the sentences.

**Fetched text.** Titles and summaries reach the model only inside the untrusted
fence, replies are bound by a JSON schema, and the report escapes all story
text. A headline or summary with a figure no report states is refused, and any
other field with one is dropped. A report's date digits count only inside a
written date.

**Reply length caps sit far above the asked lengths.** The grammar ends a string
at its cap mid-word, so the prompt asks for short text and any field that still
reaches its cap is cut back to a whole sentence.

## See also

- [How the local cluster API proposes event membership](cluster-stories.md)
- [What still runs in Python](what-still-runs-in-python.md)
