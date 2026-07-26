/**
 * A tiny explicit result type.
 *
 * FROZEN CONTRACT.
 *
 * Parsing and validation in this package do not throw for malformed input.
 * Malformed input is the normal case for a conformance checker — it is the
 * subject under test, not an exceptional condition — and throwing loses the
 * findings accumulated before the failure. Exceptions are reserved for
 * programmer error and for genuine I/O faults.
 */

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E> = Ok<T> | Err<E>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E>(error: E): Err<E> {
  return { ok: false, error };
}

/**
 * Marker for contract stubs that downstream tasks fill in.
 *
 * Consumes its arguments so that `noUnusedParameters` stays on while stub
 * signatures keep their real parameter names — the names are part of the frozen
 * contract and `_`-prefixing them would leak into the generated API docs.
 */
export function notImplemented(what: string, ...args: readonly unknown[]): never {
  void args;
  throw new Error(
    `not implemented: ${what}. This is a frozen-contract stub; see docs/BUILD-PLAN.md for the task that owns it.`,
  );
}
