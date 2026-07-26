import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { compilePattern } from './url-pattern.js';

interface PatternCorpus {
  readonly cases: readonly {
    readonly id: string;
    readonly pattern: string;
    readonly dictionaryUrl: string;
    readonly expectValid?: boolean;
    readonly candidates: readonly { readonly url: string; readonly expected: boolean }[];
  }[];
}

interface BrowserResult {
  readonly id: string;
  readonly valid: boolean;
  readonly error?: string;
  readonly candidates: readonly boolean[];
}

const enabled = process.env['COMPDICT_URLPATTERN_DIFFERENTIAL'] === '1';

test(
  'pinned polyfill agrees with Chrome for the URL pattern corpus',
  { skip: enabled ? undefined : 'set COMPDICT_URLPATTERN_DIFFERENTIAL=1 to run' },
  () => {
    const chrome = findChrome();
    assert.notEqual(chrome, null, 'Chrome was not found; set CHROME_BIN to its executable');
    if (chrome === null) return;

    const corpus = JSON.parse(
      readFileSync(
        new URL('../../../../fixtures/patterns/corpus.json', import.meta.url),
        'utf8',
      ),
    ) as PatternCorpus;
    const temporaryDirectory = mkdtempSync(join(tmpdir(), 'compdict-urlpattern-'));

    try {
      const htmlPath = join(temporaryDirectory, 'differential.html');
      writeFileSync(htmlPath, browserHarness(corpus), 'utf8');
      const browser = spawnSync(
        chrome,
        ['--headless=new', '--no-sandbox', '--disable-gpu', '--dump-dom', `file://${htmlPath}`],
        { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
      );
      assert.equal(browser.status, 0, browser.stderr);
      const encoded = /<pre id="result">([A-Za-z0-9+/=]+)<\/pre>/.exec(browser.stdout)?.[1];
      assert.notEqual(encoded, undefined, browser.stdout);
      if (encoded === undefined) return;

      const browserResults = JSON.parse(
        Buffer.from(encoded, 'base64').toString('utf8'),
      ) as readonly BrowserResult[];
      const divergences: string[] = [];

      for (const [caseIndex, patternCase] of corpus.cases.entries()) {
        const actual = browserResults[caseIndex];
        assert.notEqual(actual, undefined, patternCase.id);
        if (actual === undefined) continue;

        const compiled = compilePattern(patternCase.pattern, patternCase.dictionaryUrl);
        const polyfillValid = compiled.ok && !compiled.value.hasRegexpGroups;
        if (polyfillValid !== actual.valid) {
          divergences.push(
            `${patternCase.id}: validity polyfill=${polyfillValid} Chrome=${actual.valid}` +
              (actual.error === undefined ? '' : ` (${actual.error})`),
          );
        }
        const expectedValid = patternCase.expectValid ?? true;
        if (polyfillValid !== expectedValid || actual.valid !== expectedValid) {
          divergences.push(
            `${patternCase.id}: expected validity=${expectedValid} ` +
              `polyfill=${polyfillValid} Chrome=${actual.valid}`,
          );
        }
        for (const [candidateIndex, candidate] of patternCase.candidates.entries()) {
          const polyfillMatch = compiled.ok && compiled.value.test(candidate.url);
          const chromeMatch = actual.candidates[candidateIndex];
          if (polyfillMatch !== chromeMatch) {
            divergences.push(
              `${patternCase.id}: ${candidate.url} polyfill=${polyfillMatch} Chrome=${String(chromeMatch)}`,
            );
          }
          const sameOrigin =
            new URL(patternCase.dictionaryUrl).origin === new URL(candidate.url).origin;
          const polyfillRfcResult = sameOrigin && polyfillMatch;
          const chromeRfcResult = sameOrigin && chromeMatch === true;
          if (
            polyfillRfcResult !== candidate.expected ||
            chromeRfcResult !== candidate.expected
          ) {
            divergences.push(
              `${patternCase.id}: ${candidate.url} expected=${candidate.expected} ` +
                `polyfill RFC result=${polyfillRfcResult} Chrome RFC result=${chromeRfcResult}`,
            );
          }
        }
      }

      assert.deepEqual(divergences, []);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  },
);

function findChrome(): string | null {
  const configured = process.env['CHROME_BIN'];
  const candidates = [
    ...(configured === undefined ? [] : [configured]),
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function browserHarness(corpus: PatternCorpus): string {
  const data = JSON.stringify(corpus).replaceAll('<', '\\u003c');
  return `<!doctype html>
<meta charset="utf-8">
<pre id="result">pending</pre>
<script>
const corpus = ${data};
const PatternConstructor = globalThis['URL' + 'Pattern'];
const results = corpus.cases.map((patternCase) => {
  try {
    const pattern = new PatternConstructor(patternCase.pattern, patternCase.dictionaryUrl);
    return {
      id: patternCase.id,
      valid: !pattern.hasRegExpGroups,
      candidates: patternCase.candidates.map((candidate) => pattern.test(candidate.url)),
    };
  } catch (error) {
    return {
      id: patternCase.id,
      valid: false,
      error: String(error),
      candidates: patternCase.candidates.map(() => false),
    };
  }
});
document.getElementById('result').textContent =
  btoa(unescape(encodeURIComponent(JSON.stringify(results))));
</script>`;
}
