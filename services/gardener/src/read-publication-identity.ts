/** Which name and email does a history commit carry, read from the checkout's committed publication identity? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";

// The committed file that names who authors and commits generated output.
const IDENTITY_FILE = "config/data-delivery.json";
const INVALID_RULE = "is invalid: expected only a single-line name and a valid email";
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);
// A byte-order mark stays in the text, so the JSON parser refuses it as the Python reader did.
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// The two patterns Python's `DataDeliveryIdentity` holds the file to. A name never starts or ends with
// whitespace and never holds an angle bracket or a control character, so it cannot break out of the author
// line of a commit; an email is a plain address.
export const PublicationIdentitySchema = z.strictObject({
  name: z.string().regex(/^[^\s<>\x00-\x1f\x7f](?:[^<>\x00-\x1f\x7f]*[^\s<>\x00-\x1f\x7f])?$/u),
  email: z.string().regex(/^(?:[A-Za-z0-9_+'-]+\.)*[A-Za-z0-9_+'-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/),
});
export type PublicationIdentity = z.infer<typeof PublicationIdentitySchema>;

/**
 * Read the identity from `repo`, the checkout that is rewritten. It is a committed config file and is read
 * as data; the refusal names the file and our own rule, never the text it held.
 */
export async function readPublicationIdentity(repo: string): Promise<PublicationIdentity> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(join(repo, IDENTITY_FILE));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    throw new GardenerDeclarationRefusal(IDENTITY_FILE, MISSING_CODES.has(code) ? "is missing" : "could not be read");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(STRICT_UTF8.decode(bytes));
  } catch {
    throw new GardenerDeclarationRefusal(IDENTITY_FILE, INVALID_RULE);
  }
  const identity = PublicationIdentitySchema.safeParse(parsed);
  if (!identity.success) throw new GardenerDeclarationRefusal(IDENTITY_FILE, INVALID_RULE);
  return identity.data;
}

/** Both identities set explicitly, so no setting of the machine or the runner can override either. */
export function buildIdentityEnvironment(identity: PublicationIdentity): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: identity.name,
    GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name,
    GIT_COMMITTER_EMAIL: identity.email,
  };
}
