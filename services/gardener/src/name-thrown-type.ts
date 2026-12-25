/** What type of exception was thrown, spelled so it can be reported without what it said? */

/**
 * The thrown value's class name, cut to the spelling an error type is allowed to have: letters, digits and
 * underscores, starting with a letter or an underscore. A name such as `$ZodError` keeps its letters. Nothing
 * of the message is read (Guardrail 11).
 */
export function nameThrownType(thrown: unknown): string {
  const raw = thrown instanceof Error ? thrown.constructor.name || thrown.name : "NonErrorThrown";
  const spelled = raw.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 128);
  return /^[A-Za-z_]/.test(spelled) ? spelled : `_${spelled}`.slice(0, 128);
}
