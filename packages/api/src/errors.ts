export const DOMAIN_ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CONFLICT',
  'RATE_LIMITED',
  'DEPENDENCY_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type DomainErrorCode = typeof DOMAIN_ERROR_CODES[number];

export interface DomainErrorPayload {
  code: DomainErrorCode;
  message: string;
  fieldErrors?: Readonly<Record<string, string>>;
  requestId?: string;
  cause?: unknown;
}

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly fieldErrors: Readonly<Record<string, string>> | undefined;
  readonly requestId: string | undefined;

  constructor(payload: DomainErrorPayload) {
    super(payload.message, { cause: payload.cause });
    this.name = 'DomainError';
    this.code = payload.code;
    this.fieldErrors = payload.fieldErrors;
    this.requestId = payload.requestId;
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError;
}

export function toDomainError(value: unknown, requestId?: string): DomainError {
  if (isDomainError(value)) return value;
  return new DomainError({
    code: 'INTERNAL_ERROR',
    message: 'The operation could not be completed.',
    requestId,
    cause: value,
  });
}

