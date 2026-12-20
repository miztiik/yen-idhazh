/** How is a validated console band written in its existing JSON format? */
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { ConsoleBandSchema } from "../../../packages/common-contracts/src/schemas/console-band.schema";

const rawJson = JSON as typeof JSON & { rawJSON(value: string): unknown };

export function serializeConsoleBand(value: unknown): string {
  const band = ConsoleBandSchema.parse(value);
  const float = (number: number | null) => number === null ? null : rawJson.rawJSON(pythonFloat(number));
  return serializeRecordsJson({
    ...band,
    size: {
      ...band.size,
      cap_fraction: float(band.size.cap_fraction),
      left_mb: float(band.size.left_mb),
    },
  }, new Set(["routes", "runs"]));
}
