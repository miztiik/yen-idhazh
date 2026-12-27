/** How does a person write labels onto the frozen set, or take unusable rows out of it? */
import { parseArgs } from "node:util";
import { asNumber, fromHere, runFromCommandLine } from "./run-from-command-line";

const VERBS: Readonly<Record<string, string>> = {
  plan: "plan-labels", apply: "apply-labels", retire: "retire-rows", status: "label-status",
};

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { root: text, offset: text, size: text, split: text, on: text },
});
const [verb = "", source] = positionals;

await runFromCommandLine({
  verb: VERBS[verb] ?? verb,
  root: fromHere(values.root),
  source: fromHere(source),
  offset: asNumber(values.offset),
  size: asNumber(values.size),
  split: values.split,
  on: values.on,
});
