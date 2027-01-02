# What bounds one story-judge reading?

**Last Updated**: 2026-12-30

Which settings control the story judge's request and optional note?
`config/judges/content-similarity-judge.json` is checked by the
[TypeScript settings declaration](../../../services/content-similarity-judge/src/declare-similarity-settings.ts).
These build-time settings do not enter the published bundle.

`reasoning` is the shared
[`reasoning` setting](model-file.md#a-stages-reasoning-setting): whether the
judge's model thinks before it answers. It is the model's hidden thinking, not
the `explanation` note described below. The committed value,
`{ "mode": "on", "budget_tokens": 128 }`, turns thinking on for every pair,
known-answer and drawn alike, and has the server close the thought after 128
tokens so the model then writes the JSON answer. A setting that is `on` with a
`budget_tokens` cap is called bounded. The production shard refuses any setting
that is not bounded, because it sizes each request's output allowance from the
cap, and `judge_temperature` must be zero whenever the setting is bounded. Only
the offline evaluation can run `off` or `on` without a cap: it sends
`enable_thinking` as the setting says and no `reasoning_budget_tokens`. `on`
needs a preset that declares `thinking_close`, and a file still carrying the old
`bounded_thinking` key is refused by name. `request_timeout_minutes` overrides
the selected model's request timeout, not the shard's admitted deadline.

`explanation.enabled` defaults to `false`; the committed judge turns it on. With
it on, the judge answers `verdict` (YES or NO) and then a short `reason`, using
the same request for drawn pairs and known-answer pairs in both orders. Only a
NO's reason is kept. `explanation.max_chars` defaults to
140 characters and accepts integers from 1 through the fixed historical
format ceiling of 1024 characters. The grammar enforces this generation
cap, and the reader [cleans each note](../../architecture/contracts/schemas.md#similarity-reason-compatibility)
and cuts it there, keeping the verdict whatever the note holds.
The cap does not revalidate historical notes.

With the flag off, changing the cap changes neither request bytes nor
prompt digest, grammar digest or judge policy. With it on, the cap sizes
the answer grammar and conservative output allowance; a larger allowance is
not evidence of a larger actual cost.

`tree_cases` bounds the [topic-tree questions](../../architecture/topic-tree-judging.md)
the same judge answers after its pairs: `nightly_limit` (215 cases; 0 turns
them off), `lookback_days` (7), `reasoning_budget_tokens` (128) and
`block_reasoning_budget_tokens` (256), `repeat_penalty` (1.0, so copied keys
and numbers are not penalised) and one prompt file per task under
`config/prompts/judge-topic-tree/`, each holding the system text, a `[reask]`
line and the question repeated after the data.

## See also

- [../config.md](../config.md) - revision dates and config ownership.
- [model-file.md](model-file.md) - selected model, runtime controls and the `reasoning` setting.
- [The judge reading contract](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#how-the-judge-reads-a-pair) - response admission, storage and meaning stamps.
