# Thinkle

**Last Updated**: 2026-12-31

Thinkle is one short satirical exchange a day, written from the day's stories inside an invented world. This page answers how a day's stories become the short list its model reads. The service is `services/thinkle`; every word, weight and limit below is a setting in `config/thinkle/settings.json`.

## Which stories are read

`rankThinkleCandidates` reads one UTC day's digest, the hot list and the headlines written about in the last `repeat_days` days (from the `thinkle-runs` ledger). Code decides what the model may see; the model never sees a story code set aside.

A story is set aside when any of these holds:

| Reason | Rule |
| --- | --- |
| Duplicate | `same_story_as` is set |
| Thin | Its band is listed in `exclusions.bands`, or its summary is shorter than `min_summary_chars` |
| Harm or accusation | A word from `exclusions.words` appears in the fields that list names |
| Repeat | Its headline, or its hot event's name, shares `repeat_overlap` or more of its words with a recent headline |

The rest are scored from 0 to 1 as the weighted mean of `factors`. A factor reads coverage by other newsrooms, listed words, a story label such as sentiment, or a pattern. Ties go to the wider coverage, then the newer story, then the item id.

The stories of one hot event become one offer under the event's name, with up to `also_headlines` of their headlines. Only events group stories, and a list older than its `stale_after_hours` groups none. Offers that share `diversity.shared_words` long words with a better one are skipped, and the first `items_for_model` are read.

A missing day file offers nothing. A missing or unreadable hot list leaves every story on its own.

## Design rationale

- **No section, tag or stance factor.** From 2026-12-24 to 2026-12-30, sections were on 13 to 26 percent of items, tags on 0 to 7 percent, and events and the conservatism stance on none, so those labels cannot carry a ranking yet. The `tradition` factor reads words instead.
- **Coverage weighs heavily and grim stories are set aside.** People editing headlines to be funny struggled with grim and unfamiliar ones ([study](https://arxiv.org/abs/1906.00274)).
- **No religion or private-life word lists.** Word lists cannot cover them; the model prompts do.
- **Only hot events group headlines.** A hot topic's name holds no single claim to set a reply against.

## See also

- [The ledgers under state/](../contracts/state-ledgers.md) - what one run records.
- [Hot topics](../track-topics.md#hot-topics) - where the hot list comes from.
