/** Which functions take a ledger's days, months and years, and adopt its files, for the way its files are stored? */
import type { LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { adoptPackedFile } from "./adopt-packed-file";
import type { Stop } from "./declare-compaction-stop";
import type { AdoptPeriodFile } from "./rebuild-absent-indexes";
import { runDayStep } from "./run-day-step";
import { runMonthStep, type CoarseStep, type CoarseStepDone } from "./run-month-step";
import { runPlannerMonthStep, runPlannerYearStep } from "./run-planner-coarse-step";
import { runPlannerDayStep } from "./run-planner-day-step";
import { runYearStep } from "./run-year-step";

/** Everything a step takes but the declaration, which its taker was chosen by and holds. */
export type TakerStep = Omit<CoarseStep, "declaration">;

/**
 * One family's way through a compaction pass. A closed month that raw files landed in is re-opened inside the day
 * step, which takes its re-opens before its days.
 */
export type PeriodTaker = Readonly<{
  adoptFile: AdoptPeriodFile;
  takeYears(step: TakerStep): Promise<CoarseStepDone>;
  takeMonths(step: TakerStep): Promise<CoarseStepDone>;
  takeDays(step: TakerStep): Promise<readonly Stop[]>;
}>;

type DeclarationByStorage = { [Declaration in LedgerDeclaration<object> as Declaration["storage"]]: Declaration };

// One entry a storage kind, so a third kind does not compile until it is placed here.
const PERIOD_TAKERS: {
  readonly [Storage in keyof DeclarationByStorage]: (declaration: DeclarationByStorage[Storage]) => PeriodTaker;
} = {
  door: declaration => ({
    adoptFile: file => adoptPackedFile({ ...file, declaration }),
    takeYears: step => runYearStep({ ...step, declaration }),
    takeMonths: step => runMonthStep({ ...step, declaration }),
    takeDays: step => runDayStep({ ...step, declaration }),
  }),
  planner: declaration => ({
    // Only a door file can be read back into an index entry, so a planner index is never rebuilt from its files.
    adoptFile: async file => {
      throw new Error(`a ${declaration.ledger} index is never rebuilt from its files, so the file for ${file.covers} cannot be adopted`);
    },
    takeYears: step => runPlannerYearStep({ ...step, declaration }),
    takeMonths: step => runPlannerMonthStep({ ...step, declaration }),
    takeDays: step => runPlannerDayStep({ ...step, declaration }),
  }),
};

export function periodTakerOf<Storage extends keyof DeclarationByStorage>(
  declaration: DeclarationByStorage[Storage] & { storage: Storage },
): PeriodTaker {
  return PERIOD_TAKERS[declaration.storage](declaration);
}
