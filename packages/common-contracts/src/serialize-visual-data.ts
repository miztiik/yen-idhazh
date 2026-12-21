/** How is validated visual data written without optional null-only fields? */
import { VisualDataSchema } from "./schemas/visual-data.schema";
import { serializeRecordsJson } from "./serialize-records-json";

export function serializeVisualData(value: unknown): string {
  const { axis_titles, marks, ...data } = VisualDataSchema.parse(value);
  return serializeRecordsJson({
    ...data,
    ...(axis_titles === null ? {} : { axis_titles }),
    marks: marks.map(({ label_source, ...mark }) => ({
      ...mark,
      ...(label_source === null ? {} : { label_source }),
    })),
  }, new Set(["marks"]));
}
