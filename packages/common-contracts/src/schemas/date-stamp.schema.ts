/** Which spelling names a UTC day? */
import { z } from "zod";

export const DateStampSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
