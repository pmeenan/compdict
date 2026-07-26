# RFC 9842 coverage

This page records the section-by-section coverage audit for RFC 9842. The
[conformance matrix](conformance-matrix.md) lists the checks and their default
severity. This page explains what each RFC section contributes, including
requirements that compdict deliberately does not turn into findings.

The audit separates three kinds of coverage:

- A report check produces a `CheckResult` and, when applicable, an RFC-cited
  finding.
- A local behaviour test verifies an obligation that RFC 9842 places on the
  client. These tests protect compdict from sending an invalid probe. They do
  not make the tested server non-conformant.
- A deliberate exclusion records text that cannot be established from a
  server response or an encoded artifact.

## Section-by-section audit

| RFC section | Coverage | Result |
| --- | --- | --- |
| §1, Introduction | `SAVINGS_VS_BASELINE` and `ENCODE_COST` measure the two practical build concerns described by the introduction. | Covered as build diagnostics. The section has no conformance requirements. |
| §1.1, Use Cases | The encode and validate commands exercise version-upgrade and shared-content workflows. | No separate check. The examples are informative. |
| §1.2, Notational Conventions | Header parsing uses RFC 9651 Structured Fields and the RFC 8792 examples are treated as presentation, not literal field bytes. | Covered by parser tests. This section defines how to read the RFC, not peer behaviour. |
| §2, Dictionary Negotiation | The checks in §§2.1 to 2.3 cover the fields and selection rules. | Covered by the rows below. |
| §2.1, Use-As-Dictionary | `UAD_PRESENT` and `UAD_PARSES` check that a nominated dictionary advertises itself with a Structured Fields Dictionary. Unknown members remain available for extension. | Covered. |
| §2.1.1, `match` | `UAD_MATCH_REQUIRED`, `UAD_MATCH_IS_STRING`, `UAD_MATCH_NO_REGEXP` and `UAD_MATCH_SAME_ORIGIN` cover field shape and URLPattern validity. `PIPELINE_MATCH_COVERS_BUILD` checks intended build outputs. | Covered. Pattern construction and percent-encoded path behaviour also have local corpus tests. |
| §2.1.2, `match-dest` | `UAD_MATCH_DEST_VALID`, `UAD_MATCH_DEST_ALL_UNRECOGNISED` and `UAD_MATCH_DEST_EMPTY_STRING` cover field shape and common dead configurations. | Covered. Empty-list wildcard behaviour and the default are client matching rules verified by local tests, not server findings. |
| §2.1.3, `id` | `UAD_ID_LENGTH` checks String shape and the 1024-character limit. `DID_ECHOED` checks compdict's request. `ID_TRUST_REQUIRES_HASH` probes the server requirement not to trust the identifier in place of the hash. | Covered. The identifier is treated as opaque by the request builder. |
| §2.1.4, `type` | `UAD_TYPE_KNOWN` checks Token shape and reports an unsupported extension type without calling it a server violation. | Covered. The client obligation not to use an unknown type is enforced before negotiation. |
| §2.1.5, Examples | Parser and matching tests include the field forms used by the examples. | No separate check. Examples are informative. |
| §2.2, Available-Dictionary | `AD_BYTE_SEQUENCE` and `AD_SINGLE_HEADER` verify compdict's request. `STREAM_HASH_MATCHES_DICTIONARY` verifies the digest embedded in a returned stream. `FLEET_CONSISTENCY` and `PIPELINE_DICTIONARY_UNMUTATED` detect deployment drift. `DICT_HASH_OVER_DECODED_BYTES` verifies compdict's hashing boundary. | Covered. |
| §2.2.1, Dictionary Freshness Requirement | `DICT_CACHEABLE` diagnoses freshness that is too short to be useful. The CLI still forces a structurally usable dictionary through its diagnostic request matrix, without claiming that a browser would select it. | Partly observable. Future cache state and elapsed time are excluded below. |
| §2.2.2, Dictionary URL Matching | The matching implementation follows the destination, origin and URLPattern algorithm. The `match` command and URLPattern corpus test it locally. | Covered as client behaviour. It is deliberately not a server probe. |
| §2.2.3, Multiple Matching Dictionaries | `SELECTION_PRECEDENCE` checks destination specificity, match length and fetch time over a supplied candidate set. | Covered as client behaviour. A live browser's private cache order is excluded below. |
| §2.3, Dictionary-ID | `DID_ECHOED` checks that compdict serialises and echoes the exact non-empty identifier. `UAD_ID_LENGTH` rejects a source identifier over 1024 characters, and the Dictionary-ID parser independently enforces the request-field limit. | Covered as client behaviour. |
| §3, `compression-dictionary` link relation | `LINK_REL_DICTIONARY` checks the linked response and `LINK_DICTIONARY_COVERS_RESOURCE` diagnoses a link that is unlikely to help the linking resource. | Covered. Fetch timing remains a client policy choice. |
| §4, Dictionary-Compressed Brotli | The `STREAM_*` checks cover the 36-byte header, magic, SHA-256 digest, Shared Brotli payload, prefix dictionary, window and decoding. `DICT_WITHIN_BROTLI_REACH` reports an efficiency limit that RFC 9842 does not impose. | Covered. Findings produced for dcb cite §4. |
| §5, Dictionary-Compressed Zstandard | The `STREAM_*` checks cover the 40-byte skippable frame, magic, SHA-256 digest, raw dictionary, Zstandard payload, window and decoding. | Covered. Findings produced for dcz cite §5 even though the shared check definitions have one primary matrix citation. |
| §6, Negotiating the Content Encoding | `PROTOCOL_PARITY` detects negotiation differences between protocol stacks. The checks in §§6.1 and 6.2 cover the fields. | Covered. |
| §6.1, Accept-Encoding | The request builder only advertises dcb or dcz with a selected dictionary. `CE_ONLY_IF_OFFERED` also checks that a server does not return a dictionary encoding to a negative probe. | Covered. The client MUST NOT is a local behaviour test, not a server finding. |
| §6.2, Content-Encoding | `CE_IS_DICTIONARY_ENCODING` checks the selected coding. `CE_NOT_STACKED` diagnoses an interoperability risk without inventing a prohibition. `VARY_ACCEPT_ENCODING` and `VARY_AVAILABLE_DICTIONARY` cover the cacheable-response MUST. `Dictionary-ID` needs no separate `Vary` check because `Available-Dictionary` contains the dictionary hash. | Covered. |
| §7, IANA Considerations | The registered field names, content codings and link relation are constants exercised throughout the parser, transport and framing tests. | No runtime check. Registry contents are not a property of the tested peer. |
| §8, Compatibility Considerations | `DICT_SECURE_CONTEXT` and `RESPONSE_SECURE_CONTEXT` check potentially trustworthy origins for the dictionary and encoded response. | Covered. Loopback HTTP is a secure context for local testing. |
| §9, Security Considerations | Stream hashing and the checks in §§9.3.1 to 9.3.3 cover the protocol mitigations that are observable. | Covered where observable. Algorithm-specific security advice remains with the underlying codecs. |
| §9.1, Changing Content | `STREAM_HASH_MATCHES_DICTIONARY` detects a dictionary mismatch and `ID_TRUST_REQUIRES_HASH` confirms that the server validates the hash rather than trusting `Dictionary-ID`. | Covered. |
| §9.2, Reading Content | The section warns against compressing mixed public and secret inputs. | Deliberately excluded below. |
| §9.3, Security Mitigations | compdict refuses to advertise a dictionary that fails its client-side usability checks. | Covered as client behaviour. It cannot verify whether another client drops a bad response. |
| §9.3.1, Cross-Origin Protection | `UAD_MATCH_SAME_ORIGIN` and the local matching algorithm prevent a dictionary from affecting another origin. | Covered. |
| §9.3.2, Response Readability | `CORS_READABLE` checks the dictionary and encoded response with the caller's page and credentials context. | Covered when that context and the dictionary exchange are available. Otherwise the check is skipped. |
| §9.3.3, Server Responsibility | `SEC_FETCH_CROSS_ORIGIN` executes all branches of the six-step request-header algorithm, including wildcard and exact `Access-Control-Allow-Origin` matching. The CLI reports a synthetic context as information and an explicitly supplied cross-origin page context as a warning. | Covered. The broader side-channel guidance is excluded below. |
| §10, Privacy Considerations | Dictionary storage partitioning and clearing are client storage behaviour. | Deliberately excluded below. |
| §11, References | The implementation pins the specifications and codec versions that affect verdicts. | No conformance check. References do not describe peer behaviour. |

## Deliberately not checked

These exclusions are intentional. A failed probe must not be turned into a
server violation when the RFC places the obligation elsewhere.

| RFC section | Exclusion and rationale |
| --- | --- |
| §1.1 | The use cases describe expected benefits. They do not require a server to achieve a particular compression ratio or choose dictionary compression. |
| §2.1.2 | Support for Fetch request destinations is a client capability. compdict supports destinations and tests the empty-list wildcard locally. It cannot infer another client's capability from a response. |
| §2.1.3 | Treating an identifier as opaque is internal client behaviour. Exact echoing is checked, but there is no wire observation that proves an implementation did not interpret the string internally. |
| §2.1.4 | A client that does not understand an extension dictionary type MUST NOT use it. compdict enforces that rule locally. An unknown type is not a server violation. |
| §2.2.1 | Actual freshness at a later request depends on cache state and elapsed time. compdict checks current headers and stale permissions, but it does not simulate a private cache lifetime. |
| §2.2.2 | URL matching is a client-side algorithm performed before the request. A server is entitled to use a dictionary after the client advertises it, so sending a deliberately mismatched destination and expecting refusal would reject a conformant server. |
| §2.2.3 | The most-recently-fetched tie-break depends on private client cache state. compdict tests candidate metadata supplied to it, but it does not inspect a browser cache. |
| §3 | The client chooses when, or whether, to fetch a link target. A server response cannot prove that policy. |
| §4 | The requirement to decode every dcb stream up to the stated window binds a client implementation. compdict tests its bundled decoder, but does not issue a server finding for another client's decoder capability. |
| §5 | The minimum dcz decoder capability and permission to reject an excessive window bind clients. compdict tests its bundled decoder and reports whether a produced stream stays within the interoperable limit. |
| §6.1 | The MUST NOT on advertising dcb or dcz without a matching dictionary binds clients. The request builder enforces it. Returning a dictionary coding that was not offered is diagnosed separately by `CE_ONLY_IF_OFFERED`. |
| §7 | IANA registry state is not controlled by the tested origin or artifact. |
| §9 | Security considerations inherited from Brotli, Shared Brotli and Zstandard are properties of those formats and implementations, not additional RFC 9842 wire requirements. |
| §9.2 | Whether compressed inputs mix public and secret data is an application data-flow property. Response bytes and headers cannot establish it without knowledge compdict does not have. |
| §9.3 | The MUST to drop a response after a failed mitigation binds clients. compdict stops negotiation for structural, matching and safety failures. It can force a freshness-deficient dictionary for diagnostics, but cannot observe another client's error handling. |
| §9.3.2 | Readability depends on a page origin, request mode and credentials mode. Without that caller-supplied context, compdict skips the check instead of guessing. |
| §9.3.3 | The advice about uncontrolled sources, multiple dictionaries, timing and response-size variation requires application threat modelling. The six-step `Sec-Fetch-*` algorithm is the externally testable part. |
| §10 | Partitioning dictionary storage like cookies and clearing it with cookies are browser storage obligations. A server-side and artifact-side tool cannot observe them. |
