import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { loadDecoder } from '../codec/registry.js';
import { DCB_HEADER_LENGTH, DCZ_HEADER_LENGTH } from '../spec/constants.js';
import type { CheckId } from '../spec/checks.js';
import { validateStream } from './stream.js';

interface FixtureManifest {
  readonly fixtures: readonly Fixture[];
}

interface Fixture {
  readonly id: string;
  readonly encoding: 'dcb' | 'dcz';
  readonly files: {
    readonly stream: string;
    readonly dictionary: string;
    readonly original?: string;
  };
  readonly expect: {
    readonly valid: boolean;
    readonly checks: readonly CheckId[];
    readonly decodes: boolean;
  };
}

const fixtureRoot = new URL('../../../../fixtures/', import.meta.url);
const manifest = JSON.parse(
  await readFile(new URL('manifest.json', fixtureRoot), 'utf8'),
) as FixtureManifest;

function failedChecks(
  result: Awaited<ReturnType<typeof validateStream>>,
): readonly CheckId[] {
  return result.checks
    .filter((check) => check.status === 'fail' || check.status === 'warn')
    .map((check) => check.id);
}

for (const fixture of manifest.fixtures) {
  test(`fixture manifest agrees with validation: ${fixture.id}`, async () => {
    const stream = new Uint8Array(
      await readFile(new URL(fixture.files.stream, fixtureRoot)),
    );
    const dictionary = new Uint8Array(
      await readFile(new URL(fixture.files.dictionary, fixtureRoot)),
    );
    const original = fixture.files.original === undefined
      ? undefined
      : new Uint8Array(
          await readFile(new URL(fixture.files.original, fixtureRoot)),
        );

    const result = await validateStream({
      stream,
      dictionary,
      ...(original === undefined ? {} : { original }),
      expectedEncoding: fixture.encoding,
    });
    const observedChecks = failedChecks(result);

    assert.deepEqual(observedChecks, fixture.expect.checks);
    assert.equal(observedChecks.length === 0, fixture.expect.valid);

    const decoder = await loadDecoder(fixture.encoding);
    const payloadOffset =
      fixture.encoding === 'dcb' ? DCB_HEADER_LENGTH : DCZ_HEADER_LENGTH;
    const decode = decoder.decode(stream.subarray(payloadOffset), {
      dictionary,
      allowOversizedWindow: true,
    });

    if (!fixture.expect.decodes) {
      await assert.rejects(decode);
      return;
    }

    const decoded = await decode;
    assert.ok(original, 'decodable fixtures must name their original bytes');
    assert.deepEqual(decoded.output, original);
  });
}
