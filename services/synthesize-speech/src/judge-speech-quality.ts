/** Does a recording meet the listening limits, and if not, why? */

export type QualityThresholds = {
  max_word_error_rate: number;
  min_naturalness: number;
  min_words_per_minute: number;
  max_words_per_minute: number;
  max_clipped_share: number;
  max_pause_s: number;
};

export type QualityReadings = {
  word_error_rate: number;
  naturalness: number;
  words_per_minute: number;
  clipped_share: number;
  longest_pause_s: number;
};

const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

export function judgeSpeech(limits: QualityThresholds, readings: QualityReadings) {
  const reasons: string[] = [];
  if (readings.word_error_rate > limits.max_word_error_rate) {
    reasons.push(`recogniser missed ${percent(readings.word_error_rate)} of words (limit ${percent(limits.max_word_error_rate)})`);
  }
  if (readings.naturalness < limits.min_naturalness) {
    reasons.push(`naturalness ${readings.naturalness.toFixed(2)} is below ${limits.min_naturalness}`);
  }
  if (readings.words_per_minute < limits.min_words_per_minute || readings.words_per_minute > limits.max_words_per_minute) {
    reasons.push(`${Math.round(readings.words_per_minute)} words a minute is outside ` +
      `${limits.min_words_per_minute}-${limits.max_words_per_minute}`);
  }
  if (readings.clipped_share > limits.max_clipped_share) reasons.push(`${percent(readings.clipped_share)} of samples clip`);
  if (readings.longest_pause_s > limits.max_pause_s) reasons.push(`a ${readings.longest_pause_s.toFixed(1)} s pause`);
  return { verdict: reasons.length ? "review" as const : "pass" as const, reasons };
}
