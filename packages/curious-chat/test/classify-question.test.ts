import { expect, test } from "bun:test";
import { classifyQuestion } from "../src/classify-question";
import { ChatConfigSchema } from "../src/declare-chat-config";

// The committed words are the defaults a reader meets, so the rules are checked against them.
const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);
const read = (question: string, hasEarlierTurn = false) => {
  const { kind, topic } = classifyQuestion(question, hasEarlierTurn, settings);
  return [kind, topic.map(word => word.written)];
};

test("a question made only of listed phrases is small talk, even after an answer", () => {
  expect(read("Thank you!", true)).toEqual(["chat", []]);
  expect(read("hello, how are you", true)).toEqual(["chat", []]);
  expect(read("thanks for the chip story", true)[0]).toBe("question");
  expect(read("how did he do that", true)[0]).toBe("follow_up");
});

test("a count phrase wins, with the topic inside or after it", () => {
  expect(read("How many Nvidia stories were there this week?", true)).toEqual(["count", ["Nvidia"]]);
  expect(read("How often did the Fed raise rates?")).toEqual(["count", ["Fed", "raise", "rates"]]);
  // A quantity is a fact for the model to read, not a count of stories.
  expect(read("How many jobs did Amazon cut?")).toEqual(["question", ["jobs", "Amazon", "cut"]]);
});

test("a follow-up word counts only when there is an earlier turn", () => {
  expect(read("What about its chips?", true)).toEqual(["follow_up", ["chips"]]);
  expect(read("What about its chips?")).toEqual(["question", ["chips"]]);
  // "this week" is a date, not a pointer back to the last answer.
  expect(read("What happened this week?", true)).toEqual(["overview", []]);
});

test("a question naming no topic is an overview", () => {
  expect(read("What happened today?")).toEqual(["overview", []]);
  expect(read("Give me a summary of the top stories")).toEqual(["overview", []]);
  expect(read("What's on the front page?")[0]).toBe("overview");
  expect(read("Any news about Nvidia?")).toEqual(["question", ["Nvidia"]]);
  expect(read("Summarise the biggest AI stories")).toEqual(["question", ["AI"]]);
});

test("a question that ends on \"to\" or \"about\" with no object follows the last answer", () => {
  expect(read("how did the industry react to - list", true)[0]).toBe("follow_up");
  expect(read("Did China object to?", true)[0]).toBe("follow_up");
  // A question word already holds the object, and with no earlier turn there is nothing to follow.
  expect(read("Who did Google sell to?", true)[0]).toBe("question");
  expect(read("How did China react to the ban?", true)[0]).toBe("question");
  expect(read("how did the industry react to - list")[0]).toBe("question");
});

test("why or how alone follows up an earlier answer", () => {
  expect(read("Why?", true)).toEqual(["follow_up", []]);
  expect(read("How so?", true)).toEqual(["follow_up", []]);
  expect(read("Why?")).toEqual(["overview", []]);
  // A named date asks about those days, not about the last answer.
  expect(read("How was yesterday?", true)).toEqual(["overview", []]);
  expect(read("What happened today?", true)).toEqual(["overview", []]);
});

test("a capitalised acronym is a topic where the same letters are a stop word", () => {
  expect(read("Tell us about US tariffs")).toEqual(["question", ["US", "tariffs"]]);
  expect(read("What is new in IT?", true)).toEqual(["question", ["IT"]]);
});
