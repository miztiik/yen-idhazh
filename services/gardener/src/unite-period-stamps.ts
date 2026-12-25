/** Which UTC day, month or year stamps do several lists hold between them, each once and oldest first? */

// A stamp is zero-padded ASCII, so sorting stamps of one grain as text orders them in time.
export function uniteStamps(...lists: readonly Iterable<string>[]): string[] {
  return [...new Set(lists.flatMap(list => [...list]))].sort();
}
