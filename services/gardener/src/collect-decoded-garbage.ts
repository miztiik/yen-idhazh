/** How does a loop that decodes large ledger files let one file's garbage go before it reads the next? */

// JavaScriptCore decides when to collect from how much the JS heap has grown, and does not weigh the typed arrays and
// decoded cells a ledger file leaves behind. A loop over wide files therefore climbs far above what is live: the
// ledger file writer measured process memory growing by half a gigabyte over twelve row groups of 151-column rows
// with no collection between them, and staying flat with one. A forced collection costs a few tenths of a second,
// so a loop makes one for each large file it lets go of and never one for each row.
export function collectDecodedGarbage(): void {
  Bun.gc(true);
}
