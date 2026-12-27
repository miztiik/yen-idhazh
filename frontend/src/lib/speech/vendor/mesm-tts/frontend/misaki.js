// kokoro-js phonemizes with eSpeak NG, but Paradee only ever saw phonemes from
// misaki (Kokoro's own G2P) in training. The two spell the same sounds differently
// ("a\u026a" vs "I", "o\u028a" vs "O", length marks, flaps), and fed raw eSpeak phonemes
// Paradee mumbles (Whisper word error rate 31% vs 3%). This is misaki's own
// eSpeak-to-misaki table (misaki/espeak.py, EspeakFallback, American English),
// adapted to eSpeak output that has no tie marks between the two halves of a
// diphthong.
const E2M = [
  ['\u0294\u02ccn\u0329', '\u0294n'], ['\u0294n\u0329', '\u0294n'],
  ['a\u026a', 'I'], ['a\u028a', 'W'],
  ['d\u0292', '\u02a4'],
  ['e\u026a', 'A'], ['e', 'A'],
  ['t\u0283', '\u02a7'],
  ['\u0254\u026a', 'Y'],
  ['\u02b2o', 'jo'], ['\u02b2\u0259', 'j\u0259'], ['\u02b2', ''],
  ['\u025a', '\u0259\u0279'],
  ['r', '\u0279'],
  ['x', 'k'], ['\u00e7', 'k'],
  ['\u026c', 'l'],
  ['\u0303', ''],
];

export function toMisaki(ps) {
  for (const [a, b] of E2M) ps = ps.split(a).join(b);
  ps = ps.replace(/(\S)\u0329/gu, '\u1d4a$1').replace(/\u0329/g, '');
  // misaki writes a syllabic l at the end of a word as \u1d4al (naval -> n\u02c8Av\u1d4al).
  // eSpeak marks it with a tie that kokoro-js drops, so key on word-final \u0259l.
  ps = ps.replace(/\u0259l(?=[\s;:,.!?\u2014\u2026"\u201c\u201d()]|$)/gu, '\u1d4al');
  // misaki's table maps \u0250 to \u0259, but misaki's own lexicon keeps \u0250 for the article "a"
  ps = ps.replace(/\u0250(?![\s;:,.!?\u2014\u2026"\u201c\u201d()]|$)/gu, '\u0259');
  ps = ps.split('o\u028a').join('O')
    .split('\u025c\u02d0\u0279').join('\u025c\u0279').split('\u025c\u02d0').join('\u025c\u0279')
    .split('\u026a\u0259').join('i\u0259')
    .split('\u02d0').join('');
  ps = ps.split('o').join('\u0254');
  return ps.split('\u027e').join('T').split('\u0294').join('t');
}
