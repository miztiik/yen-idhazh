/** Does a landing's authority come from the two committed files, and does a file that cannot give it refuse with its name and one closed rule? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { readLandingAuthority } from "../src/read-landing-authority";
import { makeCheckout, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RETRY = {
  deadline_seconds: { default: 300, "run-tasks": 600 }, base_step_seconds: 1, ceiling_seconds: 8, ceiling_after: 4,
  minimum_confirm_seconds: 30,
};
const IDENTITY = { name: "Publisher Fixture", email: "publisher@example.test" };
const RETRY_FILE = "config/push-retry.json";
const IDENTITY_FILE = "config/data-delivery.json";
const committed = (file: string): unknown => JSON.parse(readFileSync(join(REPO_ROOT, file), "utf8"));
const asText = (value: unknown): string => `${JSON.stringify(value)}\n`;

async function authorityOver(files: Record<string, string>, options: { maxPushes?: number } = {}) {
  return readLandingAuthority(await makeCheckout(files), { taskKey: "run-tasks", ...options });
}

describe("the authority a landing runs under", () => {
  test("is the retry policy and the identity the repository commits, with the job and the pushes it was asked for", async () => {
    const authority = await readLandingAuthority(REPO_ROOT, { taskKey: "run-tasks", maxPushes: 6 });

    expect<unknown>(authority).toEqual({ retry: committed(RETRY_FILE), committer: committed(IDENTITY_FILE), task_key: "run-tasks", max_pushes: 6 });
  });

  test("names no push cap when it was asked for none, so only the deadline limits the pushes", async () => {
    const authority = await authorityOver({ [RETRY_FILE]: asText(RETRY), [IDENTITY_FILE]: asText(IDENTITY) });

    expect(authority).toEqual({ retry: RETRY, committer: IDENTITY, task_key: "run-tasks" });
    expect(Object.hasOwn(authority, "max_pushes")).toBe(false);
  });
});

describe("a committed file that cannot give the authority", () => {
  const SECRET = "private-invalid-value";
  test.each<readonly [label: string, files: Record<string, string>, file: string, rule: string]>([
    ["a retry policy that is missing", { [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "missing"],
    ["a retry policy that is a folder", { [`${RETRY_FILE}/x.json`]: "{}", [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "missing"],
    ["a retry policy that is not JSON", { [RETRY_FILE]: "{", [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "not-json"],
    ["a retry policy that starts with a byte-order mark", { [RETRY_FILE]: `\uFEFF${asText(RETRY)}`, [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "not-json"],
    ["a retry policy that is not an object", { [RETRY_FILE]: "[]", [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "invalid_type@"],
    ["a retry policy with no default deadline", { [RETRY_FILE]: asText({ ...RETRY, deadline_seconds: { "run-tasks": 600 } }), [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "custom@deadline_seconds"],
    ["a retry policy with a deadline below zero", { [RETRY_FILE]: asText({ ...RETRY, deadline_seconds: { default: -1 } }), [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "too_small@deadline_seconds.*"],
    ["a retry policy that never reaches its ceiling", { [RETRY_FILE]: asText({ ...RETRY, ceiling_after: 0 }), [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "too_small@ceiling_after"],
    ["a retry policy whose first wait is longer than its ceiling", { [RETRY_FILE]: asText({ ...RETRY, base_step_seconds: 9 }), [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "custom@base_step_seconds"],
    ["a retry policy with a key of its own", { [RETRY_FILE]: asText({ ...RETRY, jitter: 1 }), [IDENTITY_FILE]: asText(IDENTITY) }, RETRY_FILE, "unrecognized_keys@"],
    ["an identity that is missing", { [RETRY_FILE]: asText(RETRY) }, IDENTITY_FILE, "missing"],
    ["an identity that is not JSON", { [RETRY_FILE]: asText(RETRY), [IDENTITY_FILE]: "name:" }, IDENTITY_FILE, "not-json"],
    ["an identity whose email is not one", { [RETRY_FILE]: asText(RETRY), [IDENTITY_FILE]: asText({ ...IDENTITY, email: SECRET }) }, IDENTITY_FILE, "invalid_format@email"],
    ["an identity with no name", { [RETRY_FILE]: asText(RETRY), [IDENTITY_FILE]: asText({ email: IDENTITY.email }) }, IDENTITY_FILE, "invalid_type@name"],
    ["both files broken, of which the retry policy is named first", { [RETRY_FILE]: "{", [IDENTITY_FILE]: "name:" }, RETRY_FILE, "not-json"],
  ])("%s is refused with its file and rule, and with no word of it", async (_label, files, file, rule) => {
    const refused = await authorityOver(files).then(() => undefined, (error: unknown) => error);

    expect(refused).toBeInstanceOf(GardenerDeclarationRefusal);
    // The whole message is the file and the rule, so nothing of what the file held can be in it.
    expect(refused).toMatchObject({ file, rule, message: `${file} ${rule}` });
  });
});
