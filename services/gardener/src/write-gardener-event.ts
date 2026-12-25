/** How does a Gardener event become one line of JSON on a stream? */
import type { GardenerEventName, OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { createGardenerEvent } from "./create-gardener-event";
import type { EmitGardenerEvent, GardenerEventInput } from "./declare-gardener-event-sink";

export type GardenerEventOutput = Readonly<{
  // The run's root context, or the context of the task the events belong to (a child of the root).
  context: OperationMetadata;
  // Takes one line without its line break. The default writes it to the process's standard error.
  write?: (line: string) => void;
}>;

function writeToStandardError(line: string): void {
  process.stderr.write(`${line}\n`);
}

// JSON escapes a line break inside a value, so an event is one line already; every other non-ASCII character
// is escaped too, so the line is ASCII whatever its values hold.
function asAsciiLine(json: string): string {
  return json.replaceAll(/[\u0080-\uffff]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Write the event `name` carrying `data` as one line: a CloudEvent, validated against its closed schema before it is written. */
export function writeGardenerEvent<Name extends GardenerEventName>(
  name: Name, data: GardenerEventInput<Name>, output: GardenerEventOutput,
): void {
  const event = createGardenerEvent(name, data, output.context);
  const line = asAsciiLine(JSON.stringify(event));
  if (output.write === undefined) writeToStandardError(recordEventLine(event, line));
  else output.write(line);
}

/** A writer bound to one context, for the libraries that say events as they work. */
export function createGardenerEventEmitter(output: GardenerEventOutput): EmitGardenerEvent {
  return (name, data) => writeGardenerEvent(name, data, output);
}
