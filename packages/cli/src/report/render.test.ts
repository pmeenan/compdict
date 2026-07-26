import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { cite } from '@compdict/core';
import type {
  CheckResult,
  ConformanceFinding,
  Finding,
  OperationalFinding,
  Report,
} from '@compdict/core';

import {
  aggregateReportResults,
  deriveVerdict,
  exitCodeFor,
  renderHuman,
  renderJson,
} from './render.js';

const implementations: Report['implementations'] = {
  compdict: '0.1.0',
  brotli: {
    commit: '0123456789abcdef0123456789abcdef01234567',
    version: '1.2.0',
  },
  zstd: {
    commit: '89abcdef0123456789abcdef0123456789abcdef',
    version: '1.5.7',
  },
  urlpattern: { package: 'urlpattern-polyfill', version: '10.1.0' },
  runtime: 'node v22.0.0',
};

const warning: ConformanceFinding = {
  kind: 'conformance',
  code: 'TRAILING_BYTES',
  check: 'STREAM_NO_TRAILING_GARBAGE',
  severity: 'warning',
  message: 'Compressed stream has trailing bytes',
  detail: '3 bytes remain after the frame',
  remediation: 'Remove the bytes after the compressed frame',
  rfc: cite('DCB'),
};

const conformanceError: ConformanceFinding = {
  kind: 'conformance',
  code: 'BAD_MAGIC',
  check: 'STREAM_MAGIC_VALID',
  severity: 'error',
  message: 'Stream does not begin with dcb magic',
  detail: '00 44 43 42',
  remediation: 'Write ff 44 43 42 before the digest',
  rfc: cite('DCB'),
};

const operationalError: OperationalFinding = {
  kind: 'operational',
  code: 'READ_FAILED',
  category: 'input',
  severity: 'error',
  message: 'Could not read the input file',
  detail: 'permission denied',
  remediation: 'Check the file path and permissions',
};

const renderOptions = {
  color: false,
  verbose: false,
  quiet: false,
  width: 80,
} as const;

test('aggregateReportResults rebases indices and merges duplicate checks', () => {
  const firstChecks: readonly CheckResult[] = [
    { id: 'STREAM_MAGIC_VALID', status: 'pass', findings: [] },
    {
      id: 'STREAM_NO_TRAILING_GARBAGE',
      status: 'warn',
      findings: [0],
    },
  ];
  const secondChecks: readonly CheckResult[] = [
    {
      id: 'STREAM_MAGIC_VALID',
      status: 'fail',
      findings: [0],
    },
    {
      id: 'STREAM_NO_TRAILING_GARBAGE',
      status: 'pass',
      findings: [],
    },
  ];

  const aggregated = aggregateReportResults([
    { findings: [warning], checks: firstChecks },
    { findings: [conformanceError], checks: secondChecks },
  ]);

  assert.deepEqual(aggregated.findings, [warning, conformanceError]);
  assert.deepEqual(aggregated.checks, [
    { id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [1] },
    {
      id: 'STREAM_NO_TRAILING_GARBAGE',
      status: 'warn',
      findings: [0],
    },
  ]);
  assert.deepEqual(aggregated.summary, {
    errors: 1,
    warnings: 1,
    infos: 0,
    checksRun: 2,
    checksPassed: 0,
    checksFailed: 1,
    checksSkipped: 0,
  });
  assert.equal(aggregated.verdict, 'non-conformant');
});

test('aggregateReportResults deduplicates findings across labelled test cases', () => {
  const check: CheckResult = {
    id: 'STREAM_MAGIC_VALID',
    status: 'fail',
    findings: [0],
  };
  const differentObservation: ConformanceFinding = {
    ...conformanceError,
    detail: 'ff 00 00 00',
  };
  const aggregated = aggregateReportResults([
    {
      findings: [conformanceError],
      checks: [check],
      testCase: 'http/1.1',
    },
    {
      findings: [conformanceError],
      checks: [check],
      testCase: 'h2',
    },
    {
      findings: [differentObservation],
      checks: [check],
      testCase: 'h2',
    },
  ]);

  assert.deepEqual(aggregated.findings, [
    {
      ...conformanceError,
      data: { testCases: ['http/1.1', 'h2'] },
    },
    {
      ...differentObservation,
      data: { testCases: ['h2'] },
    },
  ]);
  assert.deepEqual(aggregated.checks, [
    {
      id: 'STREAM_MAGIC_VALID',
      status: 'fail',
      findings: [0, 1],
    },
  ]);
  assert.deepEqual(aggregated.summary, {
    errors: 2,
    warnings: 0,
    infos: 0,
    checksRun: 1,
    checksPassed: 0,
    checksFailed: 1,
    checksSkipped: 0,
  });
});

test('aggregateReportResults applies skips after merging and preserves operational failures', () => {
  const aggregated = aggregateReportResults(
    [
      {
        findings: [warning, operationalError],
        checks: [
          {
            id: 'STREAM_NO_TRAILING_GARBAGE',
            status: 'warn',
            findings: [0],
          },
          {
            id: 'STREAM_MAGIC_VALID',
            status: 'fail',
            findings: [1],
          },
        ],
      },
    ],
    { skipChecks: ['STREAM_NO_TRAILING_GARBAGE'] },
  );

  assert.deepEqual(aggregated.findings, [operationalError]);
  assert.deepEqual(aggregated.checks, [
    {
      id: 'STREAM_NO_TRAILING_GARBAGE',
      status: 'skip',
      skipReason: 'Skipped by --skip-check',
      findings: [],
    },
    { id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [0] },
  ]);
  assert.deepEqual(aggregated.summary, {
    errors: 1,
    warnings: 0,
    infos: 0,
    checksRun: 1,
    checksPassed: 0,
    checksFailed: 1,
    checksSkipped: 1,
  });
  assert.equal(aggregated.verdict, 'inconclusive');
});

test('aggregateReportResults lists an explicitly skipped absent check', () => {
  const aggregated = aggregateReportResults([], {
    skipChecks: ['STREAM_DECODES'],
  });
  assert.deepEqual(aggregated.checks, [{
    id: 'STREAM_DECODES',
    status: 'skip',
    skipReason: 'Skipped by --skip-check',
    findings: [],
  }]);
});

test('aggregateReportResults combines skip reasons and validates local indices', () => {
  const aggregated = aggregateReportResults([
    {
      findings: [],
      checks: [
        {
          id: 'STREAM_MAGIC_VALID',
          status: 'skip',
          skipReason: 'No stream',
          findings: [],
        },
      ],
    },
    {
      findings: [],
      checks: [
        {
          id: 'STREAM_MAGIC_VALID',
          status: 'skip',
          skipReason: 'No dictionary',
          findings: [],
        },
      ],
    },
  ]);
  assert.deepEqual(aggregated.checks, [
    {
      id: 'STREAM_MAGIC_VALID',
      status: 'skip',
      skipReason: 'No stream; No dictionary',
      findings: [],
    },
  ]);

  assert.throws(
    () =>
      aggregateReportResults([
        {
          findings: [],
          checks: [
            {
              id: 'STREAM_MAGIC_VALID',
              status: 'fail',
              findings: [0],
            },
          ],
        },
      ]),
    {
      name: 'RangeError',
      message: 'Check STREAM_MAGIC_VALID references finding 0, but its fragment has 0 findings',
    },
  );
});

test('deriveVerdict implements the ADR precedence', () => {
  assert.equal(deriveVerdict({ findings: [] }), 'conformant');
  assert.equal(deriveVerdict({ findings: [warning] }), 'conformant-with-warnings');
  assert.equal(deriveVerdict({ findings: [conformanceError] }), 'non-conformant');
  assert.equal(
    deriveVerdict({ findings: [conformanceError, operationalError] }),
    'inconclusive',
  );
});

test('exitCodeFor maps all verdicts and only allows warnings', () => {
  assert.deepEqual(
    (
      [
        'conformant',
        'conformant-with-warnings',
        'non-conformant',
        'inconclusive',
      ] as const
    ).map((verdict) => exitCodeFor(verdict, false)),
    [0, 1, 2, 3],
  );
  assert.equal(exitCodeFor('conformant-with-warnings', true), 0);
  assert.equal(exitCodeFor('non-conformant', true), 2);
  assert.equal(exitCodeFor('inconclusive', true), 3);
});

test('renderHuman has a stable conformant golden output', () => {
  assert.equal(
    renderHuman(
      makeReport([], [{ id: 'STREAM_MAGIC_VALID', status: 'pass', findings: [] }]),
      renderOptions,
    ),
    `compdict 0.1.0   RFC 9842 conformance

  target      artifact.dcb
  dictionary  dictionary.bin
  encoding    dcb

CONFORMANT: 1 check passed, 0 errors, 0 warnings, 0 checks skipped

  brotli 1.2.0 (01234567)   zstd 1.5.7 (89abcdef)   urlpattern-polyfill 10.1.0
`,
  );
});

test('renderHuman has a stable warnings golden output', () => {
  assert.equal(
    renderHuman(
      makeReport(
        [warning],
        [
          {
            id: 'STREAM_NO_TRAILING_GARBAGE',
            status: 'warn',
            findings: [0],
          },
        ],
      ),
      renderOptions,
    ),
    `compdict 0.1.0   RFC 9842 conformance

  target      artifact.dcb
  dictionary  dictionary.bin
  encoding    dcb

WARN  TRAILING_BYTES                                    RFC 9842 §4
  Compressed stream has trailing bytes
    observed  3 bytes remain after the frame
    fix  Remove the bytes after the compressed frame

CONFORMANT-WITH-WARNINGS: 0 checks passed, 0 errors, 1 warning, 0 checks skipped

  brotli 1.2.0 (01234567)   zstd 1.5.7 (89abcdef)   urlpattern-polyfill 10.1.0
`,
  );
});

test('renderHuman omits observed when a warning has no detail', () => {
  const warningWithoutDetail: ConformanceFinding = {
    kind: 'conformance',
    code: 'TRAILING_BYTES',
    check: 'STREAM_NO_TRAILING_GARBAGE',
    severity: 'warning',
    message: 'Compressed stream has trailing bytes',
    remediation: 'Remove the bytes after the compressed frame',
    rfc: cite('DCB'),
  };

  const rendered = renderHuman(
    makeReport(
      [warningWithoutDetail],
      [
        {
          id: 'STREAM_NO_TRAILING_GARBAGE',
          status: 'warn',
          findings: [0],
        },
      ],
    ),
    renderOptions,
  );

  assert.match(rendered, /Compressed stream has trailing bytes/u);
  assert.doesNotMatch(rendered, /observed/u);
  assert.match(rendered, /fix {2}Remove the bytes after the compressed frame/u);
});

test('renderHuman lists the test cases attached to a finding', () => {
  const rendered = renderHuman(
    makeReport(
      [{
        ...conformanceError,
        data: { testCases: ['http/1.1', 'h2'] },
      }],
      [{ id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [0] }],
    ),
    renderOptions,
  );

  assert.match(rendered, /tests {2}http\/1\.1, h2/u);
});

test('renderHuman has a stable non-conformant golden output', () => {
  assert.equal(
    renderHuman(
      makeReport(
        [conformanceError],
        [{ id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [0] }],
      ),
      renderOptions,
    ),
    `compdict 0.1.0   RFC 9842 conformance

  target      artifact.dcb
  dictionary  dictionary.bin
  encoding    dcb

ERROR  BAD_MAGIC                                        RFC 9842 §4
  Stream does not begin with dcb magic
    observed  00 44 43 42
    fix  Write ff 44 43 42 before the digest

NON-CONFORMANT: 0 checks passed, 1 error, 0 warnings, 0 checks skipped

  brotli 1.2.0 (01234567)   zstd 1.5.7 (89abcdef)   urlpattern-polyfill 10.1.0
`,
  );
});

test('renderHuman has a stable inconclusive golden output', () => {
  assert.equal(
    renderHuman(
      makeReport(
        [operationalError],
        [{ id: 'STREAM_MAGIC_VALID', status: 'skip', skipReason: 'No input', findings: [] }],
      ),
      renderOptions,
    ),
    `compdict 0.1.0   RFC 9842 conformance

  target      artifact.dcb
  dictionary  dictionary.bin
  encoding    dcb

ERROR  READ_FAILED                                      operational/input
  Could not read the input file
    observed  permission denied
    fix  Check the file path and permissions

INCONCLUSIVE: 0 checks passed, 1 error, 0 warnings, 1 check skipped

  brotli 1.2.0 (01234567)   zstd 1.5.7 (89abcdef)   urlpattern-polyfill 10.1.0
`,
  );
});

test('renderHuman supports quiet, colour, wrapping and verbose checks', () => {
  const report = makeReport(
    [warning, conformanceError],
    [
      {
        id: 'STREAM_NO_TRAILING_GARBAGE',
        status: 'warn',
        findings: [0],
      },
      { id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [1] },
    ],
  );

  const quiet = renderHuman(report, {
    color: false,
    verbose: false,
    quiet: true,
    width: 40,
  });
  assert.doesNotMatch(quiet, /TRAILING_BYTES/u);
  assert.match(quiet, /^ERROR {2}BAD_MAGIC/u);
  assert.ok(quiet.split('\n').every((line) => line.length <= 40 || line.startsWith('ERROR')));

  const verbose = renderHuman(report, {
    color: true,
    verbose: true,
    quiet: false,
    width: 80,
  });
  assert.ok(verbose.includes('\u001b[1mcompdict 0.1.0\u001b[0m'));
  assert.ok(verbose.includes('\u001b[31mERROR\u001b[0m'));
  assert.match(verbose, /checks\n {2}warn {11}STREAM_NO_TRAILING_GARBAGE/u);
});

test('renderHuman renders command details, savings and exchanges', () => {
  const base = makeReport([], []);
  const report: Report = {
    ...base,
    command: {
      kind: 'encode',
      inputPath: 'input.js',
      dictionaryPath: 'dictionary.js',
      outputPath: 'output.dcb',
      encoding: 'dcb',
      inputByteLength: 1000,
      dictionaryByteLength: 900,
      dictionaryHashBase64: 'pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4=',
      outputByteLength: 100,
      encodeMs: 2,
      quality: 11,
      windowInfo: { windowLog: 24, windowBytes: 16_777_200 },
      verified: true,
    },
    savings: {
      identityByteLength: 1000,
      measurements: [
        {
          encoding: 'dcb',
          byteLength: 100,
          ratio: 0.1,
          encodeMs: 2,
          origin: 'local',
        },
        {
          encoding: 'zstd',
          byteLength: 250,
          ratio: 0.25,
          encodeMs: 1,
          origin: 'local',
        },
        {
          encoding: 'dcz',
          byteLength: 125,
          ratio: 0.125,
          encodeMs: 1,
          origin: 'local',
        },
      ],
      suspectedDictionaryIgnored: false,
    },
    exchanges: [{ status: 200 }],
  };
  const output = renderHuman(report, {
    color: false,
    verbose: true,
    quiet: false,
  });
  assert.match(output, /^encoded {2}output\.dcb/u);
  assert.match(output, /sha256 pZGm1Av0…2a2fFG4=/u);
  assert.match(
    output,
    /output {6}dcb \(quality 11, lgwin 24\) {2}100 B {2}encoded in 2\.0 ms/u,
  );
  assert.match(output, /round-trip {2}verified: decoded output matches the input/u);
  assert.match(output, /savings {2}uncompressed 1\.0 kB/u);
  assert.match(
    output,
    /dcb 100 B, 90\.0% smaller, 60\.0% smaller than zstd\n {9}zstd 250 B, 75\.0% smaller\n {9}dcz 125 B, 87\.5% smaller, 50\.0% smaller than zstd/u,
  );
  assert.match(output, /exchanges\n {2}\[/u);
});

test('renderHuman renders inspect and match command details', () => {
  const base = makeReport([], []);
  const inspect = renderHuman(
    {
      ...base,
      command: {
        kind: 'inspect',
        streamPath: 'asset.dcz',
        outputPath: 'asset.js',
        expectPath: null,
        embeddedDictionaryHashBase64: 'AA==',
        windowInfo: { windowLog: 23, windowBytes: 8_388_608 },
        decodedByteLength: 2048,
      },
    },
    renderOptions,
  );
  assert.match(inspect, /inspected {2}asset\.dcz/u);
  assert.match(inspect, /digest {6}AA==/u);
  assert.match(inspect, /decoded {5}2\.0 kB/u);

  const match = renderHuman(
    {
      ...base,
      command: {
        kind: 'match',
        pattern: '/app/*',
        dictionaryUrl: 'https://example.test/app/v1.js',
        destination: 'script',
        valid: true,
        candidates: [
          {
            url: 'https://example.test/app/v2.js',
            matches: true,
            sameOrigin: true,
          },
          {
            url: 'https://other.test/app/v2.js',
            matches: false,
            sameOrigin: false,
          },
        ],
      },
    },
    renderOptions,
  );
  assert.match(match, /MATCH {4}https:\/\/example\.test\/app\/v2\.js/u);
  assert.match(match, /NO MATCH {4}https:\/\/other\.test\/app\/v2\.js \(cross-origin\)/u);
});

test('renderJson is canonical, newline terminated and does not mutate the report', () => {
  const report = makeReport([conformanceError], [
    { id: 'STREAM_MAGIC_VALID', status: 'fail', findings: [0] },
  ]);
  const before = structuredClone(report);
  const output = renderJson(report);

  assert.ok(output.endsWith('\n'));
  assert.deepEqual(report, before);
  assert.deepEqual(JSON.parse(output), report);
  assert.equal(output.indexOf('"checks"'), 4);
  assert.ok(output.indexOf('"findings"') > output.indexOf('"checks"'));
  assert.ok(output.indexOf('"schemaVersion"') > output.indexOf('"implementations"'));
});

test('renderJson output conforms to schema/report-1.1.0.json', async () => {
  const schemaUrl = new URL('../../../../schema/report-1.1.0.json', import.meta.url);
  const schema = JSON.parse(await readFile(schemaUrl, 'utf8')) as Schema;
  const reports = [
    makeReport([], []),
    {
      ...makeReport([warning], [
        {
          id: 'STREAM_NO_TRAILING_GARBAGE',
          status: 'warn',
          findings: [0],
        },
      ]),
      command: {
        kind: 'match',
        pattern: '/app/*',
        dictionaryUrl: 'https://example.test/app/v1.js',
        destination: '',
        valid: true,
        candidates: [
          {
            url: 'https://example.test/app/v2.js',
            matches: true,
            sameOrigin: true,
          },
        ],
      },
    },
    {
      ...makeReport([], []),
      command: {
        kind: 'encode',
        inputPath: 'input.js',
        dictionaryPath: 'dictionary.js',
        outputPath: 'output.dcb',
        encoding: 'dcb',
        inputByteLength: 1000,
        dictionaryByteLength: 900,
        dictionaryHashBase64: 'AA==',
        outputByteLength: 100,
        encodeMs: 2,
        quality: 11,
        windowInfo: { windowLog: 24, windowBytes: 16_777_200 },
        verified: null,
      },
      savings: {
        identityByteLength: 1000,
        measurements: [
          {
            encoding: 'dcb',
            byteLength: 100,
            ratio: 0.1,
            encodeMs: 2,
            origin: 'local',
          },
        ],
        suspectedDictionaryIgnored: false,
      },
    },
    {
      ...makeReport([], []),
      command: {
        kind: 'inspect',
        streamPath: 'output.dcz',
        outputPath: null,
        expectPath: null,
        embeddedDictionaryHashBase64: null,
        windowInfo: null,
        decodedByteLength: null,
      },
      exchanges: [{ response: { status: 200 } }],
    },
  ] satisfies readonly Report[];

  for (const report of reports) {
    const errors = validateSchema(JSON.parse(renderJson(report)), schema, schema, '$');
    assert.deepEqual(errors, []);
  }
});

function makeReport(
  findings: readonly Finding[],
  checks: readonly CheckResult[],
): Report {
  const aggregated = aggregateReportResults([{ findings, checks }]);
  return {
    schemaVersion: '1.1.0',
    generatedAt: '2026-07-25T12:00:00.000Z',
    implementations,
    target: {
      kind: 'file',
      path: 'artifact.dcb',
      dictionaryPath: 'dictionary.bin',
      encoding: 'dcb',
    },
    ...aggregated,
  };
}

interface Schema {
  readonly [key: string]: unknown;
}

function validateSchema(
  value: unknown,
  schema: Schema,
  root: Schema,
  path: string,
): string[] {
  if (typeof schema.$ref === 'string') {
    const target = resolveReference(root, schema.$ref);
    return validateSchema(value, target, root, path);
  }
  if (Array.isArray(schema.oneOf)) {
    const results = schema.oneOf.map((candidate) =>
      validateSchema(value, candidate as Schema, root, path),
    );
    return results.filter((errors) => errors.length === 0).length === 1
      ? []
      : [`${path} does not match exactly one oneOf branch`];
  }

  const errors: string[] = [];
  if ('const' in schema && !Object.is(value, schema.const)) {
    errors.push(`${path} is not the required constant`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => Object.is(value, item))) {
    errors.push(`${path} is not in enum`);
  }
  if (schema.type !== undefined && !matchesType(value, schema.type)) {
    return [...errors, `${path} has the wrong type`];
  }
  if (typeof value === 'string') {
    validateString(value, schema, path, errors);
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path} is below minimum`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path} is above maximum`);
    }
  }
  if (Array.isArray(value) && isSchema(schema.items)) {
    value.forEach((item, index) => {
      errors.push(...validateSchema(item, schema.items as Schema, root, `${path}[${String(index)}]`));
    });
  }
  if (isPlainObject(value)) {
    const properties = isSchema(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === 'string')
      : [];
    for (const key of required) {
      if (!(key in value)) {
        errors.push(`${path}.${key} is required`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) {
          errors.push(`${path}.${key} is not allowed`);
        }
      }
    }
    for (const [key, child] of Object.entries(value)) {
      const childSchema = properties[key];
      if (isSchema(childSchema)) {
        errors.push(...validateSchema(child, childSchema, root, `${path}.${key}`));
      }
    }
  }
  return errors;
}

function resolveReference(root: Schema, reference: string): Schema {
  assert.ok(reference.startsWith('#/'));
  let value: unknown = root;
  for (const part of reference.slice(2).split('/')) {
    assert.ok(isPlainObject(value));
    value = value[part];
  }
  assert.ok(isSchema(value));
  return value;
}

function matchesType(value: unknown, type: unknown): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.some((candidate) => {
    switch (candidate) {
      case 'null':
        return value === null;
      case 'array':
        return Array.isArray(value);
      case 'object':
        return isPlainObject(value);
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value);
      default:
        return typeof value === candidate;
    }
  });
}

function validateString(
  value: string,
  schema: Schema,
  path: string,
  errors: string[],
): void {
  if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) {
    errors.push(`${path} does not match pattern`);
  }
  if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) {
    errors.push(`${path} is not a date-time`);
  }
  if (schema.format === 'uri') {
    try {
      new URL(value);
    } catch {
      errors.push(`${path} is not a URI`);
    }
  }
}

function isSchema(value: unknown): value is Schema {
  return isPlainObject(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
