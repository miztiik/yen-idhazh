/** Does an event or topic keep its name, given the members it was named for? */

export function keepsName(namedAfter: readonly string[], members: ReadonlySet<string>, overlap: number): boolean {
  if (namedAfter.length === 0) return true;
  return namedAfter.filter(id => members.has(id)).length >= overlap * namedAfter.length;
}
