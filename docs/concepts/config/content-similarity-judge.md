# What bounds one story-judge reading?

**Last Updated**: 2026-12-21

Which settings control the story judge's request and optional note?
`config/judges/content-similarity-judge.json` is checked by the
[TypeScript settings declaration](../../../services/content-similarity-judge/src/declare-similarity-settings.ts).
These build-time settings do not enter the published bundle.

`bounded_thinking.max_reasoning_tokens` limits thought before the server
closes it and generates the JSON answer. `judge_temperature` must be zero
when bounded thinking is configured. `request_timeout_minutes` overrides
the selected model's request timeout, not the shard's admitted deadline.

`explanation.enabled` defaults to `false`. Enabling it requests a reason
only for NO and UNCLEAR, using the same request for drawn pairs and
known-answer pairs in both orders. `explanation.max_chars` defaults to
140 characters and accepts integers from 1 through the fixed historical
format ceiling of 1024 characters. The grammar enforces this generation
cap; the reader refuses invalid notes as part of the whole reading.
The cap does not revalidate historical notes.

With the flag off, changing the cap changes neither request bytes nor
prompt digest, grammar digest or judge policy. With it on, the cap sizes
the answer grammar and conservative output allowance. Live enforcement
and decode cost must be measured before enabling; a larger allowance is
not evidence of a larger actual cost.

## See also

- [../config.md](../config.md) - revision dates and config ownership.
- [model-file.md](model-file.md) - selected model and runtime controls.
- [The judge reading contract](../../architecture/publishing/how-the-content-similarity-judge-follows-its-thresholds.md#how-the-judge-reads-a-pair) - response admission, storage and meaning stamps.
