import { validateStream } from '@compdict/core';
import type { CommandResult, InspectOptions } from './types.js';
import {
  errorDetail,
  finishCommand,
  fragmentForOperational,
  operationalFinding,
  readBytes,
  writeBytes,
} from './helpers.js';
import type { ReportFragment } from './helpers.js';

export async function runInspect(options: InspectOptions): Promise<CommandResult> {
  let encoding: 'dcb' | 'dcz' | null = null;
  const target = () => ({
    kind: 'file' as const,
    path: options.streamPath,
    dictionaryPath: options.dictionaryPath ?? null,
    encoding,
  });

  try {
    const [stream, dictionary, original] = await Promise.all([
      readBytes(options.streamPath),
      options.dictionaryPath === undefined
        ? Promise.resolve(undefined)
        : readBytes(options.dictionaryPath),
      options.expectPath === undefined
        ? Promise.resolve(undefined)
        : readBytes(options.expectPath),
    ]);
    const validation = await validateStream({
      stream,
      ...(dictionary === undefined ? {} : { dictionary }),
      ...(original === undefined ? {} : { original }),
    });
    encoding = validation.encoding;
    const fragments: ReportFragment[] = [{
      findings: validation.findings,
      checks: validation.checks,
    }];

    if (options.outputPath !== undefined) {
      if (validation.decoded === null) {
        fragments.push(
          fragmentForOperational(
            operationalFinding(
              'DECODED_OUTPUT_UNAVAILABLE',
              'codec',
              'Decoded output is unavailable',
              {
                detail:
                  dictionary === undefined
                    ? 'No dictionary was supplied'
                    : 'The stream did not decode successfully',
                remediation:
                  'Supply the matching dictionary and correct any stream errors before writing output',
                path: options.streamPath,
              },
            ),
          ),
        );
      } else {
        await writeBytes(options.outputPath, validation.decoded);
      }
    }

    return finishCommand({
      target: target(),
      fragments,
      options,
      command: {
        kind: 'inspect',
        streamPath: options.streamPath,
        outputPath: options.outputPath ?? null,
        expectPath: options.expectPath ?? null,
        embeddedDictionaryHashBase64:
          validation.header?.dictionaryHashBase64 ?? null,
        windowInfo: validation.windowInfo,
        decodedByteLength: validation.decodedByteLength,
      },
    });
  } catch (error) {
    return finishCommand({
      target: target(),
      fragments: [
        fragmentForOperational(
          operationalFinding(
            'INSPECT_FAILED',
            'input',
            'Could not inspect the stream',
            {
              detail: errorDetail(error),
              remediation:
                'Check the stream and dictionary paths, then run inspect again',
              path: options.streamPath,
            },
          ),
        ),
      ],
      options,
    });
  }
}
