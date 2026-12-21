/** How does library code hand a Gardener event to whoever logs it? */
import type { z } from "zod";
import type { GARDENER_EVENT_DATA_SCHEMAS, GardenerEventName } from "@idhazh/common-contracts";

// What a caller may say: every field the event's schema requires, with any defaulted field left out.
export type GardenerEventInput<Name extends GardenerEventName> = z.input<(typeof GARDENER_EVENT_DATA_SCHEMAS)[Name]>;

/**
 * Says one event. The writer behind it names the event's type, validates its data against the schema and writes
 * one line, so a caller never builds a line and never skips the schema.
 */
export type EmitGardenerEvent = <Name extends GardenerEventName>(name: Name, data: GardenerEventInput<Name>) => void;
