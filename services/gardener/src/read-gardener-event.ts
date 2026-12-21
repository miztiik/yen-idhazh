/** Is one log line a Gardener event, and which one? */
import {
  CloudEventSchema, GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES,
} from "@idhazh/common-contracts";
import type { GardenerCloudEvent, GardenerEventName } from "@idhazh/common-contracts";

export type GardenerEventRead =
  | { readonly kind: "event"; readonly event: GardenerCloudEvent }
  | { readonly kind: "invalid" };

// The closed table read the other way round: a line's `type` names its event only if it is a value of the table.
const NAME_OF_TYPE: ReadonlyMap<string, GardenerEventName> = new Map(
  (Object.entries(GARDENER_EVENT_TYPES) as [GardenerEventName, string][]).map(([name, type]) => [type, name]),
);

/**
 * Decode one line. A line that is not JSON, is not a CloudEvent, names a type outside the closed table, or
 * carries data its schema refuses is invalid; nothing about it is trusted, and nothing in it is quoted.
 */
export function readGardenerEventLine(line: string): GardenerEventRead {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { kind: "invalid" };
  }
  const envelope = CloudEventSchema.safeParse(value);
  if (!envelope.success) return { kind: "invalid" };
  const name = NAME_OF_TYPE.get(envelope.data.type);
  if (name === undefined) return { kind: "invalid" };
  const data = GARDENER_EVENT_DATA_SCHEMAS[name].safeParse(envelope.data.data);
  if (!data.success) return { kind: "invalid" };
  // The type was found in the table and the data kept that type's schema, so the pair is one member of the union.
  return { kind: "event", event: { ...envelope.data, data: data.data } as GardenerCloudEvent };
}
