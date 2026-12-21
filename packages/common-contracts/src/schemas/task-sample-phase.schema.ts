/** Name when an owned task's machine sample was actually observed. */
import { z } from "zod";

export const TaskSamplePhaseSchema = z.enum(["opening", "poll", "closing"]);
