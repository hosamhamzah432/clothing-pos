import type { ApiArgs, ApiMethod, ApiReturn } from '../shared/api.ts';
import type { ApiErrorShape, ApiResult } from '../shared/types.ts';

declare global {
  interface Window {
    pos: { call(method: string, args: unknown): Promise<unknown>; switchStore?(to: string): Promise<unknown> };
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

/** Opens the other shop in this window. Returns the new shop's status. */
export async function switchStore(to: import('../shared/stores.ts').StoreId): Promise<ApiResult<import('../shared/types.ts').AppStatus>> {
  if (!window.pos.switchStore) return { ok: false, error: { code: 'not_found', message: 'Switching shops isn’t available here.' } };
  return (await window.pos.switchStore(to)) as ApiResult<import('../shared/types.ts').AppStatus>;
}
