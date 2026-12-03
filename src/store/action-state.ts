export interface StoreState {
  ok: boolean;
  message: string;
  fieldErrors?: Record<string, string>;
  at?: number;
  redirect?: string;
}

export const idleStore: StoreState = { ok: false, message: "" };
