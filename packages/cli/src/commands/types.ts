/**
 * The command surface.
 *
 * FROZEN CONTRACT. `docs/cli.md` documents these and is expected to match
 * exactly; the two are reconciled at each phase boundary.
 *
 * Five commands, mapping onto the three things the tool does:
 *
 *   validate  — test a live origin over HTTP           (server implementers)
 *   encode    — produce a dcb/dcz artifact              (application developers)
 *   inspect   — decode and explain a local stream       (both)
 *   match     — evaluate a `match` pattern against URLs (both)
 *   serve     — a deliberately misbehaving test origin  (both, and our own tests)
 */

import type { DictionaryEncoding, ExitCode, Report } from '@compdict/core';

/** Options common to every command. */
export interface GlobalOptions {
  /** Emit the versioned JSON report instead of human-readable output. */
  readonly json: boolean;
  /** Map the `WARNINGS` exit code to `CONFORMANT`. */
  readonly allowWarnings: boolean;
  /** Suppress everything except errors. */
  readonly quiet: boolean;
  /** Colour control. `auto` respects NO_COLOR and TTY detection. */
  readonly color: 'auto' | 'always' | 'never';
  /** Print the request and response for every exchange. */
  readonly verbose: boolean;
}

export interface ValidateOptions extends GlobalOptions {
  /** The resource under test. */
  readonly url: string;
  /**
   * URL of the dictionary to advertise.
   *
   * When this and `dictionaryFile` are both omitted, compdict resolves a
   * dictionary from the resource itself, in this order:
   *
   *  1. **The resource is its own dictionary.** It carries `Use-As-Dictionary`
   *     and its `match` pattern covers its own URL. Usual for versioned bundles.
   *  2. **The resource links to one.** It carries
   *     `Link: rel="compression-dictionary"` (RFC 9842 Section 3), so compdict
   *     fetches that target and uses it. Usual for HTML documents, which are not
   *     themselves dictionaries but point at a shared one.
   *  3. **Neither.** The run reports that it had nothing to test with, and says
   *     to pass `--dictionary`.
   *
   * That is the whole of the resolution. compdict does not guess beyond the two
   * mechanisms the RFC defines.
   */
  readonly dictionaryUrl?: string;
  /**
   * Local dictionary bytes.
   *
   * Alone: compdict advertises these bytes and never fetches a dictionary. The
   * checks that need an origin-served dictionary are skipped with that reason.
   *
   * Combined with `dictionaryUrl`: compdict fetches the URL **and** compares it
   * against these bytes, decoded. That combination is what drives
   * `PIPELINE_DICTIONARY_UNMUTATED`, so it is supported rather than rejected as
   * ambiguous.
   */
  readonly dictionaryFile?: string;
  /** Which dictionary encodings to offer. Defaults to both. */
  readonly encodings: readonly DictionaryEncoding[];
  /** Protocol candidates. CLI auto mode tries h2, then HTTP/1.1 on failure. */
  readonly protocols: readonly ('http/1.1' | 'h2')[];
  /** Stop after the first protocol that completes. Defaults to false. */
  readonly protocolFallback?: boolean;
  /** Repetitions for the fleet-consistency check. Defaults to 1 (check skipped). */
  readonly repeat: number;
  /**
   * Fetch **destination** for the request, checked against `match-dest`.
   *
   * Takes a destination, not a header value, so the empty destination is `''`.
   * When omitted, compdict first uses a supplied dictionary's first recognised
   * matching `match-dest`, then infers `script` or `style` from the resource
   * pathname extension, and otherwise uses `document`. Query parameters and
   * fragments do not participate in extension inference.
   */
  readonly dest?: string;
  /** Page URL, for CORS and credentials-mode checks. */
  readonly pageUrl?: string;
  readonly credentialsMode?: 'omit' | 'same-origin' | 'include';
  /** Compare against a local copy of the asset, enabling the round-trip check. */
  readonly expectFile?: string;
  /**
   * Use the resource as its own dictionary when no dictionary is supplied.
   * Defaults to true.
   *
   * Valid whenever the resource's own `match` pattern covers its own URL, which
   * is the common shape for versioned bundles: `match="/app*.js"` served on
   * `/app.v1.js` matches `/app.v1.js`. Requesting the resource back with its own
   * digest in `Available-Dictionary` is a legitimate request, and the delta is
   * the smallest one that can exist, since the dictionary already contains the
   * whole answer.
   *
   * That makes it a good end-to-end probe with nothing to prepare: it exercises
   * the entire negotiation path, and a response that comes back anywhere near
   * full size proves the dictionary was not applied. Drives
   * `SELF_DICTIONARY_DELTA`.
   */
  readonly selfDictionary?: boolean;
  /**
   * Follow `Link: rel="compression-dictionary"` when no dictionary is supplied
   * and the resource is not its own. Defaults to true.
   *
   * The link is only a hint that fetching the target is likely to help future
   * requests (RFC 9842 Section 3), so the target still has to earn its place:
   * it must carry its own `Use-As-Dictionary` and be cacheable. Whether its
   * `match` covers the resource that linked to it drives
   * `LINK_DICTIONARY_COVERS_RESOURCE`.
   */
  readonly followDictionaryLink?: boolean;
  /** Per-request timeout in milliseconds. Defaults to 30_000. */
  readonly timeoutMs?: number;
  /** Skip TLS verification. Emits a warning that taints the report. */
  readonly insecure?: boolean;
  /** Connect here instead of resolving the URL, for targeting a specific PoP. */
  readonly connectTo?: { readonly host: string; readonly port: number };
  /** Skip named checks. Escape hatch for known-and-accepted deviations. */
  readonly skipChecks?: readonly string[];
}

export interface EncodeOptions extends GlobalOptions {
  readonly inputPath: string;
  readonly dictionaryPath: string;
  readonly outputPath: string;
  /** Append the dictionary digest to outputPath in this filename-safe form. */
  readonly hashSuffix?: 'base64url' | 'hex';
  readonly encoding: DictionaryEncoding;
  readonly quality?: number;
  readonly windowLog?: number;
  /** Round-trip verify before writing. Defaults to true. */
  readonly verify: boolean;
  /** Measure br/zstd/gzip baselines and report the savings comparison. */
  readonly compare: boolean;
}

export interface InspectOptions extends GlobalOptions {
  readonly streamPath: string;
  /** Dictionary to verify the digest against and decode with. */
  readonly dictionaryPath?: string;
  /** Original asset, enabling the round-trip check. */
  readonly expectPath?: string;
  /** Write the decoded output here. */
  readonly outputPath?: string;
}

export interface MatchOptions extends GlobalOptions {
  /** The `match` pattern, or a full `Use-As-Dictionary` value to parse. */
  readonly pattern: string;
  /** The dictionary URL the pattern resolves against. */
  readonly dictionaryUrl: string;
  /** Candidate URLs to test. */
  readonly urls: readonly string[];
  /** Fetch destination for the candidates. */
  readonly dest?: string;
  /** Read additional candidate URLs from a file, one per line. */
  readonly urlsFrom?: string;
}

/**
 * Misconfigurations `compdict serve` can be asked to exhibit.
 *
 * The test origin exists so integration tests need no network, and so that
 * implementers can confirm the tool detects a fault they deliberately introduce
 * before trusting it on a fault they did not.
 */
export type Misconfiguration =
  | 'none'
  | 'missing-vary'
  | 'missing-vary-available-dictionary'
  | 'missing-vary-dictionary-id'
  | 'stacked-content-encoding'
  | 'wrong-content-encoding'
  | 'hash-mismatch'
  | 'truncated-stream'
  | 'trailing-garbage'
  | 'oversized-window'
  | 'ignores-accept-encoding'
  | 'trusts-dictionary-id'
  | 'hex-available-dictionary'
  | 'unparseable-use-as-dictionary'
  | 'cross-origin-match'
  | 'no-store-dictionary'
  | 'gzipped-dictionary-hashed-encoded'
  | 'rolling-dictionary';

/**
 * Origins the test server is listening on.
 *
 * Two ports, not one. Cleartext HTTP/1.1 and cleartext h2c **cannot share a
 * port**: h2c with prior knowledge begins with the connection preface, which is
 * not valid HTTP/1.1, and `http2.createServer({ allowHTTP1: true })` only
 * upgrades over TLS via ALPN. Verified rather than assumed.
 */
export interface ServeOrigins {
  /** e.g. `http://127.0.0.1:8080`. */
  readonly http1: string;
  /** e.g. `http://127.0.0.1:8081`, cleartext h2c, prior knowledge. */
  readonly h2c: string;
  /** Present only when `tls` was set. Serves both protocols via ALPN. */
  readonly https?: string;
}

export interface ServeOptions extends GlobalOptions {
  /** Port for cleartext HTTP/1.1. `0` binds an ephemeral port. */
  readonly port: number;
  /**
   * Port for cleartext h2c. `0` binds an ephemeral port.
   *
   * Defaults to `port + 1`, **except when `port` is 0**, where it defaults to 0
   * as well. Deriving it arithmetically from an ephemeral port would ask for
   * port 1, which is privileged and not what anyone meant.
   */
  readonly h2cPort?: number;
  /**
   * Port for TLS, serving both protocols via ALPN. Only used when `tls` is set.
   * `0` binds an ephemeral port; defaults to 0 when `port` is 0, else `port + 2`.
   *
   * A derived port above 65535 is a usage error (`EXIT_CODES.USAGE`), not a
   * silent fallback to something the caller did not ask for.
   */
  readonly tlsPort?: number;
  /** PEM certificate path. Required when `tls` is set. */
  readonly certPath?: string;
  /** PEM private key path. Required when `tls` is set. */
  readonly keyPath?: string;
  readonly misconfigure: readonly Misconfiguration[];
  /**
   * Serve over TLS. Defaults to **false**, and normally stays false.
   *
   * `http://localhost` is already a secure context, so plain HTTP exercises the
   * real path for every check including the secure-context ones. That removes
   * any need for a self-signed certificate, which is fortunate: Node can
   * generate keypairs and parse X.509 but has no API to sign a certificate, so
   * the alternative was committing a private key or taking a dependency.
   *
   * Set true, with `certPath` and `keyPath`, only to test a TLS-specific
   * behaviour.
   */
  readonly tls: boolean;
}

/** Every command returns this. The CLI turns it into output and an exit code. */
export interface CommandResult {
  readonly report: Report;
  readonly exitCode: ExitCode;
}
