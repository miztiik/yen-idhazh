/** What is the published path of an item's chart on its UTC day? */
export function expectedDigestChartPath(date: string, itemId: string): string {
  const [year, month, day] = date.split("-");
  return `digest/${year}/${month}/${day}/${itemId}.json`;
}
