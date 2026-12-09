/** Encode a bounded list of URL keys for fixed-input tools. */
import { z } from "zod";
import { PositiveCountSchema, Sha256Schema, deriveDigestItemId } from "../src/schemas/primitives";

const RequestSchema = z.strictObject({
  max_items: PositiveCountSchema,
  url_keys: z.array(Sha256Schema),
});

const request = RequestSchema.parse(await Bun.stdin.json());
if (request.url_keys.length > request.max_items) {
  throw new Error("Fixed input exceeds its item bound");
}
process.stdout.write(JSON.stringify(request.url_keys.map(deriveDigestItemId)));
