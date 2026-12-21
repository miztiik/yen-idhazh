/** How is one Gardener event created as a validated CloudEvent? */
import {
  GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES, createCloudEvent,
} from "@idhazh/common-contracts";
import type {
  CloudEvent, GardenerEventData, GardenerEventName, OperationMetadata,
} from "@idhazh/common-contracts";
import type { GardenerEventInput } from "./declare-gardener-event-sink";

// The CloudEvents `source` of every Gardener event: the service, as a URI reference. A protocol constant.
export const GARDENER_EVENT_SOURCE = "/services/gardener";

/**
 * The event `name` carrying `data`, in the operation `context`. The data is validated against the closed schema
 * for that name before the event exists, so an event that breaks its schema is never written. `context` is the
 * run's root context or the task's child of it, and rides in the event's `traceparent`.
 */
export function createGardenerEvent<Name extends GardenerEventName>(
  name: Name, data: GardenerEventInput<Name>, context: OperationMetadata,
): CloudEvent<GardenerEventData<Name>> {
  const schema = GARDENER_EVENT_DATA_SCHEMAS[name];
  return createCloudEvent({
    source: GARDENER_EVENT_SOURCE,
    type: GARDENER_EVENT_TYPES[name],
    context,
    data,
    // The table is total over the names, so the schema parsed is the one that names this event's data.
    parseData: value => schema.parse(value) as GardenerEventData<Name>,
  });
}
