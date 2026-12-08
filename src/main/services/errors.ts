import type { ApiErrorShape } from '../../shared/types.ts';

/** An expected failure that is shown to the person, never a crash. */
export class AppError extends Error {
  readonly code: ApiErrorShape['code'];
  readonly action?: string;
  readonly retryAfterMs?: number;

  constructor(code: ApiErrorShape['code'], message: string, extra: { action?: string; retryAfterMs?: number } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.action = extra.action;
    this.retryAfterMs = extra.retryAfterMs;
  }

  toShape(): ApiErrorShape {
    const shape: ApiErrorShape = { code: this.code, message: this.message };
    if (this.action) shape.action = this.action;
    if (this.retryAfterMs !== undefined) shape.retryAfterMs = this.retryAfterMs;
    return shape;
  }
}

export function invalid(message: string): AppError {
  return new AppError('invalid_input', message);
}
