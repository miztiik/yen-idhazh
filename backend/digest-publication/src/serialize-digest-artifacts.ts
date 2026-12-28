/** How are validated day and fragment payloads serialized into stable JSON? */
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";

type DigestDay = ReturnType<typeof DigestDaySchema.parse>;
type DigestRunFragment = ReturnType<typeof DigestRunFragmentSchema.parse>;

export function serializeDigestRunFragment(fragment: DigestRunFragment): string {
  const payload = { ...fragment } as Record<string, unknown>;
  if (payload.verticals === null) delete payload.verticals;
  return serializeRecordsJson(payload, new Set(["items", "verticals"]));
}

export function serializeDigestDay(day: DigestDay): string {
  const payload = { ...day } as Record<string, unknown>;
  if (payload.verticals === null) delete payload.verticals;
  return serializeRecordsJson(payload, new Set(["items", "leads", "earlier_leads", "runs", "verticals"]));
}
