# Browser voice runtime

Copied from [mesmertech/mesm-tts](https://huggingface.co/mesmertech/mesm-tts) at commit `40a3b2aa25ac9f1eea64b7ecb1da39891590820e`,
Apache-2.0 (see LICENSE and NOTICE). Sources: `web/pv/` (engine and sentence
joiner) and `web/v3/frontend/` (phonemizer). Two changes: non-ASCII
characters are written as \uXXXX escapes, and the eSpeak wrapper is handed its
engine instead of importing it. Voice, dictionary, WebAssembly and eSpeak files
are not copied; the browser downloads them.

Refresh with `node scripts/vendor-speech-runtime.ts` from `frontend/`.
