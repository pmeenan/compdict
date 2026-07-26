import {
  cite,
  bytesToBase64,
  bytesToHex,
  encodeStream,
  measureBaselines,
} from '@compdict/core';
import type {
  ConformanceFinding,
  SavingsReport,
} from '@compdict/core';
import type { CommandResult, EncodeOptions } from './types.js';
import {
  errorDetail,
  finishCommand,
  fragmentForConformance,
  fragmentForOperational,
  operationalFinding,
  readBytes,
  writeBytes,
} from './helpers.js';
import type { ReportFragment } from './helpers.js';

const SUSPECTED_IGNORED_RATIO = 0.9;

export async function runEncode(options: EncodeOptions): Promise<CommandResult> {
  const target = {
    kind: 'file' as const,
    path: options.inputPath,
    dictionaryPath: options.dictionaryPath,
    encoding: options.encoding,
  };

  try {
    const [input, dictionary] = await Promise.all([
      readBytes(options.inputPath),
      readBytes(options.dictionaryPath),
    ]);
    const encoded = await encodeStream(input, {
      encoding: options.encoding,
      dictionary,
      ...(options.quality === undefined ? {} : { quality: options.quality }),
      ...(options.windowLog === undefined
        ? {}
        : { windowLog: options.windowLog }),
      verify: options.verify,
    });

    const fragments: ReportFragment[] = [{
      findings: encoded.findings,
      checks: encoded.checks,
    }];
    let savings: SavingsReport | undefined;
    if (options.compare) {
      const baselines = await measureBaselines(input);
      const bestBaseline = baselines.reduce(
        (best, measurement) => Math.min(best, measurement.byteLength),
        Number.POSITIVE_INFINITY,
      );
      const suspectedDictionaryIgnored =
        Number.isFinite(bestBaseline) &&
        encoded.outputByteLength >= bestBaseline * SUSPECTED_IGNORED_RATIO;
      savings = {
        identityByteLength: input.byteLength,
        measurements: [
          {
            encoding: encoded.encoding,
            byteLength: encoded.outputByteLength,
            ratio: ratio(encoded.outputByteLength, input.byteLength),
            encodeMs: encoded.encodeMs,
            origin: 'local',
          },
          ...baselines.map((measurement) => ({
            encoding: measurement.encoding,
            byteLength: measurement.byteLength,
            ratio: ratio(measurement.byteLength, input.byteLength),
            encodeMs: measurement.encodeMs,
            origin: 'local' as const,
          })),
        ],
        suspectedDictionaryIgnored,
      };
      if (suspectedDictionaryIgnored) {
        fragments.push(
          fragmentForConformance(savingsFinding(options.inputPath)),
        );
      } else {
        fragments.push({
          findings: [],
          checks: [{
            id: 'SAVINGS_VS_BASELINE',
            status: 'pass',
            findings: [],
          }],
        });
      }
    } else {
      fragments.push({
        findings: [],
        checks: [{
          id: 'SAVINGS_VS_BASELINE',
          status: 'skip',
          skipReason: 'Baseline comparison was not requested',
          findings: [],
        }],
      });
    }

    const outputPath = appendDictionaryHash(
      options.outputPath,
      encoded.dictionaryHash,
      options.hashSuffix,
    );
    if (encoded.verified !== false) {
      await writeBytes(outputPath, encoded.stream);
    }
    return finishCommand({
      target,
      fragments,
      options,
      command: {
        kind: 'encode',
        inputPath: options.inputPath,
        dictionaryPath: options.dictionaryPath,
        outputPath,
        encoding: options.encoding,
        quality: options.quality ?? (options.encoding === 'dcb' ? 11 : 22),
        windowInfo: encoded.windowInfo,
        verified: encoded.verified,
        inputByteLength: input.byteLength,
        dictionaryByteLength: dictionary.byteLength,
        dictionaryHashBase64: bytesToBase64(encoded.dictionaryHash),
        outputByteLength: encoded.outputByteLength,
        encodeMs: encoded.encodeMs,
      },
      ...(savings === undefined ? {} : { savings }),
    });
  } catch (error) {
    return finishCommand({
      target,
      fragments: [
        fragmentForOperational(
          operationalFinding(
            'ENCODE_FAILED',
            'codec',
            'Could not encode the input',
            {
              detail: errorDetail(error),
              remediation:
                'Check the input paths and codec parameters, then run encode again',
              path: options.inputPath,
            },
          ),
        ),
      ],
      options,
    });
  }
}

function appendDictionaryHash(
  outputPath: string,
  dictionaryHash: Uint8Array,
  format: EncodeOptions['hashSuffix'],
): string {
  if (format === undefined) return outputPath;
  const suffix = format === 'hex'
    ? bytesToHex(dictionaryHash)
    : bytesToBase64(dictionaryHash)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/u, '');
  return `${outputPath}.${suffix}`;
}

function ratio(byteLength: number, identityByteLength: number): number | null {
  return identityByteLength === 0 ? null : byteLength / identityByteLength;
}

function savingsFinding(path: string): ConformanceFinding {
  return {
    kind: 'conformance',
    check: 'SAVINGS_VS_BASELINE',
    code: 'SAVINGS_VS_BASELINE',
    severity: 'warning',
    message: 'Dictionary compression does not beat plain compression by a useful margin',
    detail:
      'The dictionary-compressed artifact is at least 90% of the smallest plain-compressed baseline',
    remediation:
      'Confirm that the dictionary matches the input version and is attached as a prefix',
    subject: { path },
    rfc: cite('INTRODUCTION'),
  };
}
