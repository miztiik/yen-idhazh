/** Does the one metadata lookup carry the credential, and refuse every reply it cannot use? */
import { expect, test } from "bun:test";
import { RELEASES_URL, readReleaseListing, type Transport } from "../src/read-release-listing";

test("the credential goes to the official listing once, and a redirect is refused", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const transport: Transport = async (url, init) => {
    seen.push({ url, init });
    return Response.json([{ tag_name: "b7" }]);
  };
  expect(await readReleaseListing("metadata-credential", transport)).toEqual([{ tag_name: "b7" }]);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe(RELEASES_URL);
  const headers = new Headers(seen[0]?.init.headers);
  expect(headers.get("authorization")).toBe("Bearer metadata-credential");
  expect(headers.get("accept")).toBe("application/vnd.github+json");
  expect(seen[0]?.init.redirect).toBe("error");
});

test.each([
  ["an HTTP error", new Response("denied", { status: 403 }), "HTTP 403"],
  ["a reply that is not a list", Response.json({ message: "nope" }), "must be a list"],
])("%s is refused", async (_case, reply, message) => {
  await expect(readReleaseListing("t", async () => reply)).rejects.toThrow(message);
});
