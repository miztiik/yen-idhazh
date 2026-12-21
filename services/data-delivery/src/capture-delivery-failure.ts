/** Which typed failure policy governs the supervised data-delivery HTTP child? */
import { z } from "zod";
import type { HttpChildFailure, HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { DataDeliveryStartupFailureSchema } from "./declare-delivery-contracts";
import type { VerifiedDeliveryFailureCode } from "./create-delivery-event";

export class DataDeliveryChildFailure extends Error implements HttpChildFailure {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.code = code;
    this.name = "DataDeliveryChildFailure";
  }
}

export class VerifiedDataDeliveryFailure extends DataDeliveryChildFailure {
  constructor(
    override readonly code: VerifiedDeliveryFailureCode | "DATA_DELIVERY_INTEGRITY_REFUSED",
    cause: DataDeliveryChildFailure,
    readonly pushes?: number,
  ) {
    super(code, cause.message, cause);
    this.name = "VerifiedDataDeliveryFailure";
  }
}

export function dataDeliveryFailurePolicy(): HttpChildFailurePolicy<DataDeliveryChildFailure> {
  const capture = (error: unknown, cancelled = false): DataDeliveryChildFailure => {
    if (error instanceof DataDeliveryChildFailure) return error;
    if (cancelled) {
      return new DataDeliveryChildFailure("DATA_DELIVERY_CANCELLED", "Data delivery API task was cancelled", error);
    }
    const code = error instanceof z.ZodError ? "DATA_DELIVERY_INVALID_INPUT" : "DATA_DELIVERY_API_FAILED";
    return new DataDeliveryChildFailure(code, `${code}: Data delivery API failed`, error);
  };
  return {
    create: (code, message, cause) => new DataDeliveryChildFailure(code, message, cause),
    capture,
    async retainCleanup(error, close) {
      try {
        await close();
      } catch (cleanup) {
        return new DataDeliveryChildFailure(
          error.code,
          error.message,
          new AggregateError([error, cleanup], "Data delivery execution and cleanup failed"),
        );
      }
      return error;
    },
    startup(error, kind) {
      const code = error instanceof DataDeliveryChildFailure ? error.code : `${kind}_STARTUP_FAILED`;
      const retained = new DataDeliveryChildFailure(code, "Data delivery HTTP child did not start", error);
      return {
        error: retained,
        packet: DataDeliveryStartupFailureSchema.parse({
          event: `${kind.toLowerCase()}_startup_failed`,
          code,
          message: `${code}: Data delivery HTTP child did not start`,
          failure: null,
        }),
      };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
