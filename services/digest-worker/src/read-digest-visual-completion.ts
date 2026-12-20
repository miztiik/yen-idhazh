/** Decode a chart reply without repairing any part of the visual value. */
const VISUAL_MEMBER = /^[\t\n\r ]*\{[\t\n\r ]*"visual"[\t\n\r ]*:[\t\n\r ]*/u;
const REASON_KEY = '"model_reason"';
const REASON_MEMBER = new RegExp(`,[\\t\\n\\r ]*${REASON_KEY}[\\t\\n\\r ]*(?=:|$)`, "gu");
const JSON_SPACE_START = /^[\t\n\r ]*/u;

function hadCutString(value: string): boolean {
  if (!value.startsWith('"')) return false;
  // Ask the JSON decoder whether only the final quote or escape was cut.
  // The completed string is never used as a reason.
  const escape = /\\u([0-9a-f]{0,3})$/iu.exec(value);
  const endings = ['"'];
  if (escape !== null) endings.push(`${"0".repeat(4 - escape[1]!.length)}"`);
  if (value.endsWith("\\")) endings.push('\\"');
  return endings.some(ending => {
    try { return typeof JSON.parse(value + ending) === "string"; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; return false; }
  });
}

function readReason(raw: string): unknown {
  const tail = raw.replace(JSON_SPACE_START, "");
  if (tail === "") return undefined;
  if (!tail.startsWith(":")) throw new SyntaxError("Cut chart reply has an invalid reason member");
  const value = tail.slice(1).replace(JSON_SPACE_START, "");
  if (value !== "null" && "null".startsWith(value)) return undefined;
  try { return JSON.parse(value); }
  catch (error) {
    if (error instanceof SyntaxError && hadCutString(value)) return undefined;
    throw error;
  }
}

function readCutVisual(body: string): unknown {
  const opening = VISUAL_MEMBER.exec(body);
  if (opening === null) throw new SyntaxError("Cut chart reply must start with its visual value");
  const members = body.slice(opening[0].length);
  let key: RegExpMatchArray | undefined;
  for (const match of members.matchAll(REASON_MEMBER)) key = match;
  if (key?.index !== undefined) {
    const visual: unknown = JSON.parse(members.slice(0, key.index));
    const reason = readReason(members.slice(key.index + key[0].length));
    return reason === undefined ? { visual } : { visual, model_reason: reason };
  }
  const comma = members.lastIndexOf(",");
  if (comma >= 0 && REASON_KEY.startsWith(members.slice(comma + 1).replace(JSON_SPACE_START, ""))) {
    return { visual: JSON.parse(members.slice(0, comma)) as unknown };
  }
  return { visual: JSON.parse(members) as unknown };
}

export function readDigestVisualCompletion(body: string, lengthStopped: boolean): unknown {
  try { return JSON.parse(body); }
  catch (error) {
    if (!lengthStopped || !(error instanceof SyntaxError)) throw error;
    return readCutVisual(body);
  }
}
