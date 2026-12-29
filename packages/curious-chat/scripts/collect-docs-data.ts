/** What do the chat docs pages show that comes from the chat's code, settings and models? */
import { readFileSync } from "node:fs";
import { buildAnswerMessages } from "../src/build-answer-prompt";
import { buildChatSettings } from "../src/build-chat-settings";
import { CHAT_EVENT_DATA } from "../src/declare-chat-events";
import { LOAD_MARKS_KEY } from "../src/keep-load-marks";
import { MODEL_CHOICE_KEY } from "../src/keep-model-choice";
import {
  CLAIM, DEVICES, EVENT_NOTES, EXAMPLE_DAY, PROMPT_STORIES, QUESTIONS, RAW_ANSWER, SAVED_CONVERSATION, SEARCH,
} from "./docs-examples";

const configFile = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../config/curious-chat/${name}`, import.meta.url), "utf8"));

export function collectDocsData() {
  const settings = buildChatSettings(configFile);
  return {
    settings,
    prompt: buildAnswerMessages(
      {
        question: SEARCH.question, earlier: null, kind: "question", stories: PROMPT_STORIES, today: EXAMPLE_DAY,
        style: "explain", type: "why",
      },
      settings, settings.budgets.desktop.story_chars),
    events: Object.keys(CHAT_EVENT_DATA),
    storage: { model_choice: MODEL_CHOICE_KEY, load_marks: LOAD_MARKS_KEY },
    examples: {
      day: EXAMPLE_DAY, questions: QUESTIONS, search: SEARCH, promptStories: PROMPT_STORIES,
      rawAnswer: RAW_ANSWER, claim: CLAIM, devices: DEVICES, savedConversation: SAVED_CONVERSATION,
      eventNotes: EVENT_NOTES,
    },
  };
}
