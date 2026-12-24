export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 500, code = 'INTERNAL_ERROR', details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class SlotUnavailableError extends AppError {
  constructor(message = 'Slot no longer available', statusCode = 409) {
    super(message, statusCode, 'SLOT_UNAVAILABLE');
    this.name = 'SlotUnavailableError';
  }
}

export class InvalidTransitionError extends AppError {
  constructor(from: string, to: string) {
    super(`Cannot transition appointment from '${from}' to '${to}'`, 409, 'INVALID_TRANSITION');
    this.name = 'InvalidTransitionError';
  }
}
