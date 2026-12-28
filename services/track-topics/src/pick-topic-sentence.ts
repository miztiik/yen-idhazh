/** Which sentence opens one representative story, as LimTopic's topic sentence? */
import { cleanLine } from "./clean-model-line";
import type { Story, TopicSentence } from "./declare-topic-contracts";
import { splitSentences } from "./split-sentences";

export function pickTopicSentence(story: Story, chars: number): TopicSentence {
  const lead = splitSentences(cleanLine(story.summary))[0] ?? cleanLine(story.title);
  return { story_id: story.story_id, sentence: lead.slice(0, chars) };
}
