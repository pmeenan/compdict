# JSON output

Pass `--json` to `validate`, `encode`, `inspect`, or `match` to emit one report
to standard output.

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --json > compdict-report.json
```

The current schema version is `1.1.0`. Its JSON Schema is:

- [Repository copy](../schema/report-1.1.0.json)
- Installed with `@compdict/cli` as
  `@compdict/cli/schema/report-1.1.0.json`

`serve` starts an origin and does not produce a conformance report.
With `--json` it prints only the bound `http1`, `h2c`, and optional `https`
origins.

## Top-level fields

| Field | Always present | Meaning |
| --- | --- | --- |
| `schemaVersion` | yes | Version of the JSON contract, independent from the package version. |
| `generatedAt` | yes | RFC 3339 timestamp for the report. |
| `implementations` | yes | compdict, codec, URLPattern, and Node versions needed to reproduce the result. |
| `target` | yes | The HTTP resource or local file tested. |
| `verdict` | yes | Overall result. |
| `summary` | yes | Finding and check counts. |
| `findings` | yes | Actionable observations in production order. |
| `checks` | yes | Every check considered, including skipped checks. |
| `command` | no | Command-specific details for `encode`, `inspect`, and `match`. |
| `savings` | no | Local or observed size measurements. |
| `exchanges` | no | Captured HTTP requests and responses, included by `validate --verbose`. |

A `validate` report has an HTTP target and no `command` field. The target holds
the resource URL, selected dictionary URL, and exercised protocols. `encode` and
`inspect` have file targets. `match` uses an HTTP target with an empty protocol
list because it performs no network requests. A command that fails before its
specific details are available can also omit `command`.

## Verdicts and exit codes

| Verdict | Exit code | Meaning |
| --- | --- | --- |
| `conformant` | `0` | No error or warning findings. |
| `conformant-with-warnings` | `1` | At least one warning and no error. |
| `non-conformant` | `2` | At least one RFC conformance error and no operational error. |
| `inconclusive` | `3` | An operational error prevented a complete test. |

`--allow-warnings` changes exit code `1` to `0`. It does not change the report's
verdict or findings. A command-line usage error exits with `64` before a report
is produced.

An operational error takes precedence over a conformance error because the run
did not complete. This prevents a timeout, TLS failure, or missing input from
being presented as evidence that a server violates RFC 9842.

## Findings

Conformance and operational findings are different JSON shapes.

```json
{
  "kind": "conformance",
  "code": "VARY_AVAILABLE_DICTIONARY",
  "severity": "error",
  "message": "Vary does not include available-dictionary",
  "detail": "Observed accept-encoding",
  "remediation": "Add available-dictionary to Vary",
  "check": "VARY_AVAILABLE_DICTIONARY",
  "rfc": {
    "rfc": "RFC 9842",
    "section": "6.2",
    "title": "Content-Encoding",
    "url": "https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2"
  },
  "subject": {
    "url": "https://example.com/app.v2.js",
    "header": "vary"
  },
  "data": {
    "testCases": ["http/1.1", "h2"]
  }
}
```

Every conformance finding has:

- `check`, a stable id from the check registry.
- `rfc`, a direct RFC 9842 citation.
- `code`, a machine-readable finding code. It is often the same as `check`, but
  consumers must not require that.

Operational findings have `kind: "operational"` and a `category` of `network`,
`tls`, `input`, `codec`, or `internal`. They do not have `check` or `rfc`
fields because they make no RFC conformance claim.

All findings contain `code`, `severity`, and `message`. `detail`,
`remediation`, `subject`, and `data` are present when relevant. Consumers must
handle their absence.

For `validate`, exact duplicate findings from protocol-specific tests are
reported once. Their `data.testCases` array lists the protocols that produced
the finding, in test order. Findings whose observed details differ are kept as
separate entries, each with its own `testCases` array.

## Checks and finding indices

Each check result has:

- `id`, the registry id.
- `status`: `pass`, `fail`, `warn`, `skip`, or `not-applicable`.
- `findings`, containing zero-based indices into the top-level `findings` array.
- `skipReason`, required when `status` is `skip` and optionally used to explain
  `not-applicable`.

Do not assume that a failed check has exactly one finding. The same check can
produce distinct observations across protocols or requests, and its result
references each distinct finding.

`summary.checksRun` counts `pass`, `fail`, and `warn`. Skipped checks are counted
in `checksSkipped`. A `not-applicable` check is listed but is not included in
either count.

## Command-specific data

The optional `command` field is discriminated by `kind`.

### `encode`

The payload records all inputs needed to explain the artifact:

- input, dictionary, and output paths
- encoding, effective quality, and window
- input, dictionary, and output byte lengths
- dictionary digest in base64
- encode time
- round-trip result

`verified` is `null` when `--no-verify` was used.

### `inspect`

The payload records the stream, expected file, output file, embedded digest,
window, and decoded size. Unavailable values are `null`, not omitted.

### `match`

The payload records the effective pattern, dictionary URL, destination, pattern
validity, and one result per candidate. Each candidate reports `matches` and
`sameOrigin` separately.

## Savings

`savings.measurements` contains:

| Field | Meaning |
| --- | --- |
| `encoding` | `dcb`, `dcz`, `br`, `zstd`, `gzip`, `identity`, or another observed coding. |
| `byteLength` | Representation size. |
| `ratio` | Size divided by identity size. `null` when identity size is unavailable or zero. |
| `encodeMs` | Local encode time. `null` for an observed response. |
| `origin` | `local` or `observed`. |

For `validate`, `identityByteLength` comes from a clean
`Accept-Encoding: identity` request. The ordinary-compression measurement comes
from a request offering exactly `gzip, br, zstd` without
`Available-Dictionary` or `Dictionary-ID`. Separate dictionary requests offer
only dcb or only dcz. Measurements are made on the first successful protocol
only. A dictionary coding is omitted when the server does not select it.

`suspectedDictionaryIgnored` is a diagnostic. It becomes true when dictionary
compression does not beat plain compression by the threshold used by the
command. It is not proof that a server ignored the dictionary.

## Verbose exchanges

`validate --verbose --json` includes the exchanges used for the request matrix.
Headers remain ordered and preserve their recorded spelling. Request and
response bodies are base64 strings because JSON has no byte type.

Verbose reports can be large and can contain response data or sensitive
headers. Apply the same access controls and retention policy that you use for
HTTP traces. Omit `--verbose` in routine CI unless you need the evidence.

## Query examples

Print the verdict and summary:

```bash
jq '{verdict, summary}' compdict-report.json
```

List error findings with their RFC sections:

```bash
jq -r '
  .findings[]
  | select(.severity == "error")
  | if .kind == "conformance"
    then "\\(.code) RFC 9842 §\\(.rfc.section): \\(.message)"
    else "\\(.code) operational/\\(.category): \\(.message)"
    end
' compdict-report.json
```

List every skipped check and its reason:

```bash
jq -r '
  .checks[]
  | select(.status == "skip")
  | "\\(.id): \\(.skipReason)"
' compdict-report.json
```

Fail a script only for a conformance failure:

```bash
verdict=$(jq -r '.verdict' compdict-report.json)
test "$verdict" != "non-conformant"
```

The process exit code is usually a better CI signal because it preserves
warnings and inconclusive runs as separate outcomes.

## Compatibility rules

The report schema follows semantic versioning independently from the packages:

- A patch changes documentation only.
- A minor version may add optional fields, finding codes, or check ids.
- A major version may remove, rename, or change the type of an existing field.

Consumers must ignore unknown object properties and unknown finding or check
ids. Read `schemaVersion` before validating. Pin a major schema version when
generating typed models.

Schema `1.0.0` remains available for consumers of older reports. Version `1.1.0`
adds the optional `command` payload. It does not change the existing 1.0 fields.
