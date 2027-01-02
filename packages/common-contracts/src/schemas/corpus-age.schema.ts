/** Which age cells does a corpus reading carry, in days since each article joined? */
import { z } from "zod";

const AgeDaysSchema = z.number().min(0).nullable().default(null);

export const corpusAgeCells = {
  age_days_min: AgeDaysSchema,
  age_days_p25: AgeDaysSchema,
  age_days_median: AgeDaysSchema,
  age_days_p75: AgeDaysSchema,
  age_days_max: AgeDaysSchema,
};
