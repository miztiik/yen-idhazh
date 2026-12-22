/** Derive identities from canonical addresses and stable UTF-8 preparation text. */
import { createHash } from "node:crypto";

export const shaText = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
