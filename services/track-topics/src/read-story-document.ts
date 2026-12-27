/** What text is embedded for one published story, and when was it published? */
import type { Story } from "./declare-topic-contracts";

export const documentText = (story: Pick<Story, "title" | "summary">) => `${story.title}. ${story.summary}`;

export const storyTime = (story: Story) => Date.parse(story.published_at ?? `${story.date}T00:00:00Z`);
