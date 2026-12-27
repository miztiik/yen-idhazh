/** Which terms does one text give the topic vectorizer, in what order? */
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ENGLISH_STOP_WORDS } from "./list-stop-words";

export type SplitTerms = (text: string) => string[];

/** Lowercased words the token pattern matches, stop words dropped, then every n-gram: shortest size first. */
export function createTermSplitter(
  settings: Pick<TrackTopicsSettings["topics"]["vectorizer"], "token_pattern" | "ngram_min" | "ngram_max">,
): SplitTerms {
  const token = new RegExp(settings.token_pattern, "gu");
  return text => {
    const words = (text.toLowerCase().match(token) ?? []).filter(word => !ENGLISH_STOP_WORDS.has(word));
    const terms: string[] = [];
    for (let size = settings.ngram_min; size <= settings.ngram_max; size++) {
      for (let start = 0; start + size <= words.length; start++) terms.push(words.slice(start, start + size).join(" "));
    }
    return terms;
  };
}
