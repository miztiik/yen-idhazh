/** Which names, places and dates does one side of a join state? Its only entity and time input, so facts can feed it. */
import { extractArticleEventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { mergeNames, type Name } from "./count-shared-names";

export type StatedAnchors = {
  names: readonly Name[];
  /** Countries and country blocs, by their canonical names. */
  places: ReadonlySet<string>;
  /** Calendar days as the extractor writes them; one written without a year matches any year. */
  dates: ReadonlySet<string>;
};

// A lower-case "us" is the pronoun, which the extractor would read as the country.
const PRONOUN_US = /(?<![\p{L}\p{N}])us(?![\p{L}\p{N}])/gu;

/** Names come from the stories, places and dates from their headlines and summaries, each text read once. */
export function createAnchorReader(): (names: readonly Name[], texts: readonly string[]) => StatedAnchors {
  const read = new Map<string, Pick<StatedAnchors, "places" | "dates">>();
  const ofText = (text: string) => {
    let held = read.get(text);
    if (held === undefined) {
      const anchors = extractArticleEventAnchors({
        title: text.replace(PRONOUN_US, ""), summary: "", source_id: "", source_name: "",
      });
      held = { places: anchors.titlePolities, dates: anchors.explicitDates };
      read.set(text, held);
    }
    return held;
  };
  return (names, texts) => {
    const stated = texts.map(ofText);
    return {
      names: mergeNames(names),
      places: new Set(stated.flatMap(one => [...one.places])),
      dates: new Set(stated.flatMap(one => [...one.dates])),
    };
  };
}
