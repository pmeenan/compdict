/**
 * Argument parsing and dispatch.
 *
 * Uses `node:util` rather than an argument-parsing dependency.
 */

import { parseArgs } from 'node:util';
import { CHECK_IDS, EXIT_CODES } from '@compdict/core';
import {
  runEncode,
  runInspect,
  runMatch,
  runServe,
  runValidate,
} from './commands/index.js';
import type {
  GlobalOptions,
  Misconfiguration,
} from './commands/types.js';
import {
  implementationVersions,
} from './commands/helpers.js';
import { renderHuman, renderJson } from './report/render.js';

const HELP = `compdict <command> [options]

  validate <url>     test a live origin for RFC 9842 conformance
  encode <file>      produce a dcb or dcz artifact
  inspect <file>     decode and explain a local dcb/dcz stream
  match <pattern>    evaluate a Use-As-Dictionary match pattern
  serve              run a deliberately misbehaving test origin

Run compdict <command> --help for command options.
`;

const OPTION_DEFINITIONS = {
  json: { type: 'boolean' },
  'allow-warnings': { type: 'boolean' },
  quiet: { type: 'boolean' },
  verbose: { type: 'boolean' },
  color: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  dictionary: { type: 'string' },
  'dictionary-file': { type: 'string' },
  encoding: { type: 'string' },
  protocol: { type: 'string' },
  repeat: { type: 'string' },
  dest: { type: 'string' },
  'page-url': { type: 'string' },
  credentials: { type: 'string' },
  expect: { type: 'string' },
  'no-self-dictionary': { type: 'boolean' },
  'no-follow-dictionary-link': { type: 'boolean' },
  'skip-check': { type: 'string', multiple: true },
  timeout: { type: 'string' },
  insecure: { type: 'boolean' },
  'connect-to': { type: 'string' },
  out: { type: 'string' },
  quality: { type: 'string' },
  'window-log': { type: 'string' },
  'no-verify': { type: 'boolean' },
  compare: { type: 'boolean' },
  url: { type: 'string', multiple: true },
  'urls-from': { type: 'string' },
  'dictionary-url': { type: 'string' },
  port: { type: 'string' },
  'h2c-port': { type: 'string' },
  'tls-port': { type: 'string' },
  misconfigure: { type: 'string', multiple: true },
  tls: { type: 'boolean' },
  cert: { type: 'string' },
  key: { type: 'string' },
} as const;

/**
 * Entry point.
 *
 * Returns the process exit code rather than calling `process.exit`.
 */
export async function main(argv: readonly string[]): Promise<number> {
  try {
    const parsed = parseArgs({
      args: [...argv],
      options: OPTION_DEFINITIONS,
      allowPositionals: true,
      strict: true,
    });
    const values = parsed.values;
    if (values.version === true) {
      writeStdout(versionText());
      return EXIT_CODES.CONFORMANT;
    }
    const command = parsed.positionals[0];
    if (values.help === true || command === undefined) {
      writeStdout(helpFor(command));
      return command === undefined && values.help !== true
        ? EXIT_CODES.USAGE
        : EXIT_CODES.CONFORMANT;
    }
    const positionals = parsed.positionals.slice(1);
    const global = globalOptions(values);
    assertAllowedOptions(command, values);

    if (command === 'serve') {
      requirePositionals(command, positionals, 0);
      const handle = await runServe({
        ...global,
        port: integer(values.port ?? '8080', '--port', 0, 65_535),
        ...(values['h2c-port'] === undefined
          ? {}
          : {
              h2cPort: integer(
                values['h2c-port'],
                '--h2c-port',
                0,
                65_535,
              ),
            }),
        ...(values['tls-port'] === undefined
          ? {}
          : {
              tlsPort: integer(
                values['tls-port'],
                '--tls-port',
                0,
                65_535,
              ),
            }),
        misconfigure: (values.misconfigure ?? ['none']) as Misconfiguration[],
        tls: values.tls === true,
        ...(values.cert === undefined ? {} : { certPath: values.cert }),
        ...(values.key === undefined ? {} : { keyPath: values.key }),
      });
      writeStdout(
        [
          `http/1.1 ${handle.origins.http1}`,
          `h2c      ${handle.origins.h2c}`,
          ...(handle.origins.https === undefined
            ? []
            : [`https    ${handle.origins.https}`]),
        ].join('\n'),
      );
      return EXIT_CODES.CONFORMANT;
    }

    const result =
      command === 'validate'
        ? await runValidate(parseValidate(positionals, values, global))
        : command === 'encode'
          ? await runEncode(parseEncode(positionals, values, global))
          : command === 'inspect'
            ? await runInspect(parseInspect(positionals, values, global))
            : command === 'match'
              ? await runMatch(parseMatch(positionals, values, global))
              : usage(`Unknown command ${JSON.stringify(command)}`);

    const output = global.json
      ? renderJson(result.report)
      : renderHuman(result.report, {
          color: useColor(global.color),
          verbose: global.verbose,
          quiet: global.quiet,
          width: process.stdout.isTTY ? process.stdout.columns : 80,
        });
    if (output.length > 0) writeStdout(output);
    return result.exitCode;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeStderr(`compdict: ${message}\nRun compdict --help for usage.`);
    return EXIT_CODES.USAGE;
  }
}

function parseValidate(
  positionals: readonly string[],
  values: ParsedValues,
  global: GlobalOptions,
) {
  requirePositionals('validate', positionals, 1);
  return {
    ...global,
    url: positionals[0]!,
    ...(values.dictionary === undefined
      ? {}
      : { dictionaryUrl: values.dictionary }),
    ...(values['dictionary-file'] === undefined
      ? {}
      : { dictionaryFile: values['dictionary-file'] }),
    encodings: dictionaryEncodings(values.encoding ?? 'both', true),
    protocols: protocols(values.protocol ?? 'both'),
    repeat: integer(values.repeat ?? '1', '--repeat', 1),
    ...(values.dest === undefined ? {} : { dest: values.dest }),
    ...(values['page-url'] === undefined
      ? {}
      : { pageUrl: values['page-url'] }),
    ...(values.credentials === undefined
      ? {}
      : { credentialsMode: credentials(values.credentials) }),
    ...(values.expect === undefined ? {} : { expectFile: values.expect }),
    selfDictionary: values['no-self-dictionary'] !== true,
    followDictionaryLink: values['no-follow-dictionary-link'] !== true,
    ...(values.timeout === undefined
      ? {}
      : { timeoutMs: integer(values.timeout, '--timeout', 0) }),
    ...(values.insecure === undefined
      ? {}
      : { insecure: values.insecure }),
    ...(values['connect-to'] === undefined
      ? {}
      : { connectTo: connectTo(values['connect-to']) }),
    ...(values['skip-check'] === undefined
      ? {}
      : { skipChecks: skipChecks(values['skip-check']) }),
  };
}

function parseEncode(
  positionals: readonly string[],
  values: ParsedValues,
  global: GlobalOptions,
) {
  requirePositionals('encode', positionals, 1);
  const dictionary = required(values.dictionary, '--dictionary');
  const output = required(values.out, '--out');
  const encoding = dictionaryEncodings(
    required(values.encoding, '--encoding'),
    false,
  )[0]!;
  const quality =
    values.quality === undefined
      ? undefined
      : integer(
          values.quality,
          '--quality',
          encoding === 'dcb' ? 0 : 1,
          encoding === 'dcb' ? 11 : 22,
        );
  return {
    ...global,
    inputPath: positionals[0]!,
    dictionaryPath: dictionary,
    outputPath: output,
    encoding,
    ...(quality === undefined ? {} : { quality }),
    ...(values['window-log'] === undefined
      ? {}
      : {
          windowLog: integer(
            values['window-log'],
            '--window-log',
            0,
            31,
          ),
        }),
    verify: values['no-verify'] !== true,
    compare: values.compare === true,
  };
}

function parseInspect(
  positionals: readonly string[],
  values: ParsedValues,
  global: GlobalOptions,
) {
  requirePositionals('inspect', positionals, 1);
  return {
    ...global,
    streamPath: positionals[0]!,
    ...(values.dictionary === undefined
      ? {}
      : { dictionaryPath: values.dictionary }),
    ...(values.expect === undefined ? {} : { expectPath: values.expect }),
    ...(values.out === undefined ? {} : { outputPath: values.out }),
  };
}

function parseMatch(
  positionals: readonly string[],
  values: ParsedValues,
  global: GlobalOptions,
) {
  requirePositionals('match', positionals, 1);
  const urls = values.url ?? [];
  if (urls.length === 0 && values['urls-from'] === undefined) {
    usage('match requires --url or --urls-from');
  }
  return {
    ...global,
    pattern: positionals[0]!,
    dictionaryUrl: required(values['dictionary-url'], '--dictionary-url'),
    urls,
    ...(values.dest === undefined ? {} : { dest: values.dest }),
    ...(values['urls-from'] === undefined
      ? {}
      : { urlsFrom: values['urls-from'] }),
  };
}

type ParsedValues = ReturnType<typeof parseArgs<{
  options: typeof OPTION_DEFINITIONS;
  allowPositionals: true;
}>>['values'];

const GLOBAL_OPTION_NAMES = new Set([
  'json',
  'allow-warnings',
  'quiet',
  'verbose',
  'color',
  'help',
  'version',
]);

const COMMAND_OPTION_NAMES: Readonly<Record<string, ReadonlySet<string>>> = {
  validate: new Set([
    'dictionary',
    'dictionary-file',
    'encoding',
    'protocol',
    'repeat',
    'dest',
    'page-url',
    'credentials',
    'expect',
    'no-self-dictionary',
    'no-follow-dictionary-link',
    'skip-check',
    'timeout',
    'insecure',
    'connect-to',
  ]),
  encode: new Set([
    'dictionary',
    'out',
    'encoding',
    'quality',
    'window-log',
    'no-verify',
    'compare',
  ]),
  inspect: new Set(['dictionary', 'expect', 'out']),
  match: new Set(['dictionary-url', 'url', 'urls-from', 'dest']),
  serve: new Set([
    'port',
    'h2c-port',
    'tls-port',
    'misconfigure',
    'tls',
    'cert',
    'key',
  ]),
};

function assertAllowedOptions(command: string, values: ParsedValues): void {
  const commandOptions = COMMAND_OPTION_NAMES[command];
  if (commandOptions === undefined) {
    usage(`Unknown command ${JSON.stringify(command)}`);
  }
  for (const [name, value] of Object.entries(values)) {
    if (
      value !== undefined &&
      !GLOBAL_OPTION_NAMES.has(name) &&
      !commandOptions.has(name)
    ) {
      usage(`--${name} is not valid for ${command}`);
    }
  }
}

function globalOptions(values: ParsedValues): GlobalOptions {
  const color = values.color ?? 'auto';
  if (color !== 'auto' && color !== 'always' && color !== 'never') {
    usage('--color must be auto, always, or never');
  }
  return {
    json: values.json === true,
    allowWarnings: values['allow-warnings'] === true,
    quiet: values.quiet === true,
    color,
    verbose: values.verbose === true,
  };
}

function dictionaryEncodings(
  value: string,
  allowBoth: boolean,
): readonly ('dcb' | 'dcz')[] {
  if (value === 'dcb') return ['dcb'];
  if (value === 'dcz') return ['dcz'];
  if (allowBoth && value === 'both') return ['dcb', 'dcz'];
  usage(
    `--encoding must be dcb or dcz${allowBoth ? ', or both' : ''}`,
  );
}

function protocols(value: string): readonly ('http/1.1' | 'h2')[] {
  if (value === 'http/1.1') return ['http/1.1'];
  if (value === 'h2') return ['h2'];
  if (value === 'both') return ['http/1.1', 'h2'];
  usage('--protocol must be http/1.1, h2, or both');
}

function credentials(
  value: string,
): 'omit' | 'same-origin' | 'include' {
  if (value === 'omit' || value === 'same-origin' || value === 'include') {
    return value;
  }
  usage('--credentials must be omit, same-origin, or include');
}

function skipChecks(values: readonly string[]): readonly string[] {
  for (const value of values) {
    if (!CHECK_IDS.some((id) => id === value)) {
      usage(`Unknown check id ${JSON.stringify(value)}`);
    }
  }
  return values;
}

function integer(
  value: string,
  flag: string,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (!/^\d+$/.test(value)) usage(`${flag} must be an integer`);
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < minimum || result > maximum) {
    usage(
      `${flag} must be from ${String(minimum)} to ${String(maximum)}`,
    );
  }
  return result;
}

function connectTo(value: string): { readonly host: string; readonly port: number } {
  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(value);
  if (bracketed !== null) {
    return {
      host: bracketed[1]!,
      port: integer(bracketed[2]!, '--connect-to port', 1, 65_535),
    };
  }
  const separator = value.lastIndexOf(':');
  if (separator <= 0) usage('--connect-to must be host:port');
  return {
    host: value.slice(0, separator),
    port: integer(
      value.slice(separator + 1),
      '--connect-to port',
      1,
      65_535,
    ),
  };
}

function required(value: string | undefined, flag: string): string {
  if (value === undefined || value.length === 0) usage(`${flag} is required`);
  return value;
}

function requirePositionals(
  command: string,
  positionals: readonly string[],
  expected: number,
): void {
  if (positionals.length !== expected) {
    usage(
      `${command} expects ${String(expected)} positional argument${expected === 1 ? '' : 's'}`,
    );
  }
}

function useColor(mode: GlobalOptions['color']): boolean {
  if (mode === 'always') return true;
  if (mode === 'never') return false;
  return process.env.NO_COLOR === undefined && process.stdout.isTTY === true;
}

function versionText(): string {
  const versions = implementationVersions();
  return [
    `compdict ${versions.compdict}`,
    `brotli ${versions.brotli.version} (${versions.brotli.commit})`,
    `zstd ${versions.zstd.version} (${versions.zstd.commit})`,
    `${versions.urlpattern.package} ${versions.urlpattern.version}`,
  ].join('\n');
}

function helpFor(command: string | undefined): string {
  if (command === undefined) return HELP;
  if (!['validate', 'encode', 'inspect', 'match', 'serve'].includes(command)) {
    usage(`Unknown command ${JSON.stringify(command)}`);
  }
  return `${HELP}\nSee docs/cli.md for ${command} options.`;
}

function usage(message: string): never {
  throw new Error(message);
}

function writeStdout(value: string): void {
  process.stdout.write(value.endsWith('\n') ? value : `${value}\n`);
}

function writeStderr(value: string): void {
  process.stderr.write(value.endsWith('\n') ? value : `${value}\n`);
}
