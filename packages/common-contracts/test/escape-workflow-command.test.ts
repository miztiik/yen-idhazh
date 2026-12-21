/** Does escaping a workflow command keep a value on its line and out of the command that carries it? */
import { expect, test } from "bun:test";
import { escapeWorkflowData, escapeWorkflowProperty } from "../src/index";

test("a message escapes percent, carriage return and line feed, and nothing else", () => {
  expect(escapeWorkflowData("a:b,c%\r\n")).toBe("a:b,c%25%0D%0A");
  expect(escapeWorkflowData("plain text")).toBe("plain text");
});

test("a property value also escapes the colon and comma that would end the property", () => {
  expect(escapeWorkflowProperty("a:b,c%\r\n")).toBe("a%3Ab%2Cc%25%0D%0A");
});

test("percent is escaped first, so an escape already in the text is escaped too and never read as one", () => {
  expect(escapeWorkflowData("100%0A")).toBe("100%250A");
  expect(escapeWorkflowProperty("%3A:")).toBe("%253A%3A");
});

test("a line break inside a value cannot start a command of its own", () => {
  const injected = "100% done\r\n::warning::not ours";
  const line = `::error title=${escapeWorkflowProperty("defect")}::${escapeWorkflowData(`raised: ${injected}`)}`;
  expect(line).not.toMatch(/[\r\n]/);
  expect(line.endsWith(": 100%25 done%0D%0A::warning::not ours")).toBe(true);
  expect(escapeWorkflowProperty("a\nb\rc")).not.toMatch(/[\r\n]/);
});
