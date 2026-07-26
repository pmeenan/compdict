/**
 * JSON value types. Used to constrain the `data` bag on findings so that the
 * `--json` report is guaranteed serialisable without a custom replacer.
 *
 * FROZEN CONTRACT.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };
