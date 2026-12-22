/** Which writer, reader and event data do the Gardener tests share, so every event they check is a real line a real decoder reads? */
import { createRootContext } from "@idhazh/common-contracts";
import type { GardenerCloudEvent, OperationMetadata } from "@idhazh/common-contracts";
import { createGardenerEventEmitter } from "../src/write-gardener-event";
import { readGardenerEventLine } from "../src/read-gardener-event";

/**
 * A real writer into memory: every event said through `emit` is validated, written as one line and kept. `events`
 * decodes the lines back, so a test reads what a reader of the stream would read and never the writer's own objects.
 */
export function recordGardenerEvents(context: OperationMetadata = createRootContext()) {
  const lines: string[] = [];
  const emit = createGardenerEventEmitter({ context, write: line => lines.push(line) });
  const events = (): GardenerCloudEvent[] => lines.map(line => {
    const read = readGardenerEventLine(line);
    if (read.kind !== "event") throw new Error("a line the writer wrote is not an event the reader reads");
    return read.event;
  });
  return { emit, lines, events };
}

// The data type of the events of one type: the member of the closed union that carries it.
type DataOfType<Type extends GardenerCloudEvent["type"]> = GardenerCloudEvent extends infer Member
  ? Member extends { type: Type; data: infer Data } ? Data : never
  : never;

/** The data of the one event of the named type, from the events recorded. */
export function dataOf<Type extends GardenerCloudEvent["type"]>(events: readonly GardenerCloudEvent[], type: Type): DataOfType<Type> {
  const found = events.filter(event => event.type === type);
  const [only] = found;
  if (only === undefined || found.length > 1) throw new Error(`expected one ${type} event, found ${found.length}`);
  // The filter kept only members whose type is `Type`, so their data is that member's data.
  return only.data as never;
}
