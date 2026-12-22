/** Is one log line a Gardener event, and which one? */
import {
  CloudEventSchema, GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES,
} from "@idhazh/common-contracts";
import type { GardenerCloudEvent, GardenerEventName } from "@idhazh/common-contracts";
import { GARDENER_EVENT_SOURCE } from "./create-gardener-event";

export type GardenerEventRead =
  | { readonly kind: "event"; readonly event: GardenerCloudEvent }
  | { readonly kind: "invalid" };

// The closed table read the other way round: a line's `type` names its event only if it is a value of the table.
const NAME_OF_TYPE: ReadonlyMap<string, GardenerEventName> = new Map(
  (Object.entries(GARDENER_EVENT_TYPES) as [GardenerEventName, string][]).map(([name, type]) => [type, name]),
);

/**
 * Read one parsed line. A value that is not a CloudEvent, comes from another producer, names a type outside the
 * closed table, or carries data its schema refuses is invalid; nothing about it is trusted, and nothing in it is
 * quoted.
 */
export function readGardenerEvent(value: unknown): GardenerEventRead {
  const envelope = CloudEventSchema.safeParse(value);
  if (!envelope.success || envelope.data.source !== GARDENER_EVENT_SOURCE) return { kind: "invalid" };
  const name = NAME_OF_TYPE.get(envelope.data.type);
  if (name === undefined) return { kind: "invalid" };
  const data = GARDENER_EVENT_DATA_SCHEMAS[name].safeParse(envelope.data.data);
  if (!data.success) return { kind: "invalid" };
  // The type was found in the table and the data kept that type's schema, so the pair is one member of the union.
  return { kind: "event", event: { ...envelope.data, data: data.data } as GardenerCloudEvent };
}

/** Decode one line of text: a line that is not JSON is invalid. */
export function readGardenerEventLine(line: string): GardenerEventRead {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { kind: "invalid" };
  }
  return readGardenerEvent(value);
}
