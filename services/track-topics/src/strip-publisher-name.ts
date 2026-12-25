/** What does a story say once it stops naming its own publisher? */
export function stripPublisherName(text: string, sourceName: string): string {
  // "Daily - World" is the publisher "Daily". Its own name is boilerplate here; another outlet's mention is news.
  const name = sourceName.split(" - ")[0]!.trim();
  if (name === "") return text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
  return text.replace(pattern, " ").replace(/\s{2,}/gu, " ").trim();
}
