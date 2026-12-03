export type MovementErrorCode =
  | "NEGATIVE_TOTAL"
  | "DUPLICATE_ACTIVITY"
  | "DUPLICATE_SLOT_PURCHASE"
  | "DUPLICATE_MEMBER_VALIDATION"
  | "ACTIVITY_FINISHED"
  | "PURCHASES_CLOSED"
  | "TRANSFERS_DISABLED"
  | "INSUFFICIENT_BALANCE"
  | "ALREADY_SERVED"
  | "SLOT_TAKEN"
  | "DRAW_ALREADY_DONE"
  | "INVALID_ORGANIZER"
  | "NOT_FOUND"
  | "ALREADY_CANCELLED"
  | "VALIDATION"
  | "DATABASE";

export const NEGATIVE_TOTAL_MESSAGE =
  "This change would make the team total negative. Correct the related spending first.";

export const DUPLICATE_ACTIVITY_MESSAGE =
  "An active entry already exists for this team and activity. Use Corrections to replace it.";

export class MovementError extends Error {
  readonly code: MovementErrorCode;
  readonly status: number;

  constructor(code: MovementErrorCode, status: number, message: string) {
    super(message);
    this.name = "MovementError";
    this.code = code;
    this.status = status;
  }
}

interface PgLikeError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Maps Postgres/Supabase errors to clear English MovementError instances.
 */
export function mapPgError(err: unknown): MovementError {
  if (err instanceof MovementError) {
    return err;
  }

  const pgErr = (typeof err === "object" && err !== null ? err : {}) as PgLikeError;
  const code = pgErr.code;
  const constraint = pgErr.constraint ?? "";
  const message = pgErr.message ?? "";

  if (code === "23514") {
    if (
      message.toLowerCase().includes("total negatif") ||
      message.toLowerCase().includes("negative") ||
      constraint.includes("trg_pm_non_negative")
    ) {
      return new MovementError("NEGATIVE_TOTAL", 409, NEGATIVE_TOTAL_MESSAGE);
    }
    if (message.includes("point_movements_points_check")) {
      return new MovementError(
        "VALIDATION",
        400,
        "Points value must be non-zero.",
      );
    }
    return new MovementError(
      "VALIDATION",
      400,
      "Operation violates a database validation rule.",
    );
  }

  if (code === "23505") {
    if (
      constraint === "uq_pm_one_per_activity" ||
      message.includes("uq_pm_one_per_activity")
    ) {
      return new MovementError(
        "DUPLICATE_ACTIVITY",
        409,
        DUPLICATE_ACTIVITY_MESSAGE,
      );
    }
    if (
      constraint === "uq_pm_one_slot_purchase" ||
      message.includes("uq_pm_one_slot_purchase")
    ) {
      return new MovementError(
        "DUPLICATE_SLOT_PURCHASE",
        409,
        "This team already has an active slot purchase.",
      );
    }
    if (
      constraint === "uq_checkin_member_active" ||
      message.includes("uq_checkin_member_active")
    ) {
      return new MovementError(
        "DUPLICATE_MEMBER_VALIDATION",
        409,
        "This member has already been validated.",
      );
    }
    if (
      constraint === "uq_presentation_single_current" ||
      message.includes("uq_presentation_single_current")
    ) {
      return new MovementError(
        "VALIDATION",
        409,
        "Another team is already marked as currently presenting. Finish its presentation first.",
      );
    }
    return new MovementError(
      "DUPLICATE_ACTIVITY",
      409,
      "Duplicate record is not allowed.",
    );
  }

  if (code === "23503") {
    return new MovementError(
      "NOT_FOUND",
      404,
      "Referenced team or activity does not exist.",
    );
  }

  return new MovementError(
    "DATABASE",
    500,
    "Database operation failed. Please try again.",
  );
}
