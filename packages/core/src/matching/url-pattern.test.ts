import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compilePattern, urlPatternImplementationVersion } from './url-pattern.js';

test('compiles through the pinned boundary and reports its implementation', () => {
  const compiled = compilePattern('/app/*/main.js', 'https://example.com/dictionary');
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;

  assert.equal(compiled.value.source, '/app/*/main.js');
  assert.equal(compiled.value.baseUrl, 'https://example.com/dictionary');
  assert.equal(compiled.value.hasRegexpGroups, false);
  assert.equal(compiled.value.test('https://example.com/app/v2/main.js'), true);
  assert.equal(compiled.value.test('https://example.com/app/v2/vendor.js'), false);
  assert.equal(compiled.value.test('not a URL'), false);
  assert.equal(urlPatternImplementationVersion(), '10.1.0');
});

test('reports pattern and base URL construction failures without throwing', () => {
  const badPattern = compilePattern('/app/(', 'https://example.com/dictionary');
  assert.equal(badPattern.ok, false);
  if (!badPattern.ok) {
    assert.equal(badPattern.error.kind, 'invalid-pattern');
    assert.match(badPattern.error.message, /pattern/i);
  }

  const badBase = compilePattern('/app/*', 'not a URL');
  assert.equal(badBase.ok, false);
  if (!badBase.ok) {
    assert.equal(badBase.error.kind, 'invalid-pattern');
    assert.match(badBase.error.message, /baseURL|URL/i);
  }
});

test('uses the standard has-regexp-groups boundary exactly', () => {
  const cases = [
    ['/app/(\\d+)/main.js', true],
    ['/app/:version/main.js', false],
    ['/app/:version(\\d+)/main.js', true],
    ['/app/*/main.js', false],
  ] as const;

  for (const [source, expected] of cases) {
    const compiled = compilePattern(source, 'https://example.com/dictionary');
    assert.equal(compiled.ok, true, source);
    if (compiled.ok) assert.equal(compiled.value.hasRegexpGroups, expected, source);
  }
});

test('resolves a relative pattern against the explicit dictionary base', () => {
  const compiled = compilePattern('app*.js', 'https://example.com/static/dict.dat');
  assert.equal(compiled.ok, true);
  if (!compiled.ok) return;

  assert.equal(compiled.value.test('https://example.com/static/app.js'), true);
  assert.equal(compiled.value.test('https://example.com/other/app.js'), false);
});
