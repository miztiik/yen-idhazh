/** What does a story say once it stops naming its own publisher? */
/** "Daily - World" is the publisher "Daily". */
export const publisherName = (sourceName: string): string => sourceName.split(" - ")[0]!.trim();

export function stripPublisherName(text: string, sourceName: string): string {
  // The publisher's own name is boilerplate in its own text; another outlet's mention is news.
  const name = publisherName(sourceName);
  if (name === "") return text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
  return text.replace(pattern, " ").replace(/\s{2,}/gu, " ").trim();
}
