import type { ApiArgs, ApiMethod, ApiReturn } from '../shared/api.ts';
import type { ApiErrorShape, ApiResult } from '../shared/types.ts';

declare global {
  interface Window {
    pos: { call(method: string, args: unknown): Promise<unknown> };
  }
}

export class ApiError extends Error {
  readonly shape: ApiErrorShape;
  constructor(shape: ApiErrorShape) {
    super(shape.message);
    this.shape = shape;
  }
}

export async function callRaw<M extends ApiMethod>(method: M, args: ApiArgs<M>): Promise<ApiResult<ApiReturn<M>>> {
  return (await window.pos.call(method, args)) as ApiResult<ApiReturn<M>>;
}
