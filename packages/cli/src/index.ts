/**
 * `@compdict/cli` — the programmatic surface of the command-line tool.
 *
 * Node-only. Everything that must also run in a browser lives in
 * `@compdict/core`.
 */

export { main } from './cli.js';

export {
  runValidate,
  runEncode,
  runInspect,
  runMatch,
  runServe,
} from './commands/index.js';
export type {
  CommandResult,
  EncodeOptions,
  GlobalOptions,
  InspectOptions,
  MatchOptions,
  Misconfiguration,
  ServeOptions,
  ValidateOptions,
} from './commands/types.js';

export { openTransport } from './transport/index.js';
export type {
  RequestOptions,
  Transport,
  TransportCapabilities,
  TransportFactory,
  TransportOptions,
} from './transport/types.js';

export { buildRequestHeaders, defaultBrowserHeaders } from './request/headers.js';
export type { RequestProfileOptions } from './request/headers.js';

export { renderHuman, renderJson, exitCodeFor, deriveVerdict } from './report/render.js';
export type { RenderOptions } from './report/render.js';
