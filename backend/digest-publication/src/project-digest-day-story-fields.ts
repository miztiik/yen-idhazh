/** How are prepared story relationships overlaid on a validated digest day? */
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import type { PreparedStoryFields } from "./digest-day-assembly.types";

type DigestDay = ReturnType<typeof DigestDaySchema.parse>;

export function projectDigestDayStoryFields(
  day: DigestDay,
  projected: Readonly<Record<string, PreparedStoryFields>> | undefined,
): DigestDay {
  if (projected === undefined) return day;
  return DigestDaySchema.parse({
    ...day,
    items: day.items.map(item => {
      const fields = projected[item.item_id];
      return fields === undefined ? item : { ...item, ...fields };
    }),
  });
}
