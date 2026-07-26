/**
 * `compdict` — a thin re-export of `@compdict/cli`.
 *
 * Exists so that `npx compdict` and `npm i -D compdict` work without the scope,
 * which is what people type. It adds nothing and must never grow logic of its
 * own: two packages with behaviour is two packages that can disagree.
 */

export * from '@compdict/cli';
