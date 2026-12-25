// Every line a pipeline process logs goes through the shared log functions, so the run log keeps each event and the
// console shows its short form. process.stdout stays free: scripts hand results to the next step through it.
import parser from "@typescript-eslint/parser";

const message = "Log through writeEventLine, writeLogLine or writeLogText from @idhazh/common-contracts.";

export default [
  {
    ignores: [
      "**/node_modules/**", "**/var/**", "**/test/**", "**/tests/**", "**/test-owned/**", "**/*.test.ts",
      "packages/common-contracts/src/write-log-line.ts",
    ],
  },
  {
    files: ["**/*.ts"],
    languageOptions: { parser },
    rules: {
      "no-console": "error",
      "no-restricted-properties": ["error",
        { object: "process", property: "stderr", message },
        { object: "Bun", property: "stderr", message }],
      "no-restricted-syntax": ["error",
        { selector: "CallExpression[callee.name='writeSync'][arguments.0.value=2]", message },
        { selector: "CallExpression[callee.property.name='writeSync'][arguments.0.value=2]", message }],
    },
  },
];
