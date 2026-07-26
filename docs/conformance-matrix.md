<!--
  GENERATED FILE. DO NOT EDIT.

  Source: packages/core/src/spec/checks.ts
  Regenerate: npm run gen:conformance-matrix

  CI regenerates this file and fails if the result differs from what is
  committed. Edit the registry, not this document.
-->

# Conformance matrix

Every check compdict can run, mapped to the section of [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html) it
comes from. This is the implementation checklist and the test plan as well as
reference documentation: a check listed here with no test behind it is a visible
gap, which is the point.

**47 checks**: 33 error, 13 warning, 1 info.

## How to read this

**Requirement** is the normative keyword in the cited section. `derived` marks a
check that is not a literal MUST or SHOULD in the RFC but follows from it, or
from a failure mode seen in the wild. Derived checks are never errors on the
strength of the RFC alone. Where one is an error (6 of the 19 derived checks), it is
because the thing being checked makes dictionary compression demonstrably not
work, not because the RFC forbids it. The tool does not invent MUSTs.

**Severity** is the default. Some checks are downgraded in context: for example
`VARY_AVAILABLE_DICTIONARY` does not apply to a response that is not cacheable.

**Audience**: `server` matters to someone implementing or configuring an origin
or CDN; `application` matters to someone producing artifacts in a build pipeline.

Findings carry the check id verbatim in `--json` output. Ids are stable; renaming
one is a breaking change to the report schema.

## Stream and file level

Byte-level structure of a `dcb` or `dcz` stream. These run against a local file or a response body and need no network.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `STREAM_MAGIC_VALID` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | **MUST** | Error | server, application | A dcb stream starts with 0xff 0x44 0x43 0x42; a dcz stream starts with the 8-byte skippable-frame sequence 0x5e 0x2a 0x4d 0x18 0x20 0x00 0x00 0x00. |
| `STREAM_HEADER_COMPLETE` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | **MUST** | Error | server, application | At least 36 bytes are present for dcb, or 40 for dcz, so that the magic number and the 32-byte digest are both complete. |
| `STREAM_HASH_MATCHES_DICTIONARY` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | **MUST** | Error | server, application | The 32-byte digest in the header equals the SHA-256 of the dictionary bytes, computed over the decoded (content-encoding removed) representation. |
| `STREAM_PAYLOAD_PRESENT` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | **MUST** | Error | server, application | The stream contains at least one byte after the fixed header. |
| `STREAM_WINDOW_WITHIN_LIMIT` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | **MUST** | Error | server, application | dcb uses a window of at most 16 MB (Brotli lgwin <= 24). dcz uses a window no larger than the next power of two at or above max(8 MiB, 1.25 x dictionary size), capped at 128 MiB. The comparison is inclusive at both limits. |
| `STREAM_DECODES` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | **MUST** | Error | server, application | The payload decompresses to completion with the dictionary attached as a Brotli prefix dictionary or a Zstandard raw prefix, with no decoder error. |
| `STREAM_NO_TRAILING_GARBAGE` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | _derived_ | Warning | server, application | The decoder consumes the input exactly; bytes remaining after the final frame usually mean a concatenation or framing bug upstream. |
| `STREAM_ROUND_TRIP` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | _derived_ | Error | application | Given the original uncompressed asset, decoding the stream reproduces it byte for byte. Encoders that emit valid-but-wrong output exist and nothing else catches them. |

## The dictionary response

The response that advertises itself with `Use-As-Dictionary`. A fault here means no dictionary is ever stored, so nothing downstream can work.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `UAD_PRESENT` | [§2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1 "Use-As-Dictionary") | _derived_ | Error | server, application | The resource nominated as a dictionary actually advertises itself with a Use-As-Dictionary response header. |
| `UAD_PARSES` | [§2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1 "Use-As-Dictionary") | **MUST** | Error | server | The field parses as a Structured Fields Dictionary. A parse failure means the entire header is ignored, not partially honoured. |
| `UAD_MATCH_REQUIRED` | [§2.1.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.1 ""match"") | **MUST** | Error | server | "match" is required and must be included for the dictionary to be considered valid. |
| `UAD_MATCH_IS_STRING` | [§2.1.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.1 ""match"") | **MUST** | Error | server | "match" is a Structured Fields String, i.e. double-quoted. A bare token is a common and silent mistake. |
| `UAD_MATCH_NO_REGEXP` | [§2.1.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.1 ""match"") | **MUST NOT** | Error | server | Running "has regexp groups" over the created URL pattern returns false; a pattern with regexp groups must not be used. |
| `UAD_MATCH_SAME_ORIGIN` | [§9.3.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.1 "Cross-Origin Protection") | **MUST** | Error | server | No candidate URL outside the dictionary origin can match the pattern, so a dictionary can only affect same-origin content. |
| `UAD_MATCH_DEST_VALID` | [§2.1.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.2 ""match-dest"") | **MUST** | Error | server | "match-dest" is an Inner List of String values; an empty list matches all destinations. Unrecognised destination names are reported as warnings. |
| `UAD_MATCH_DEST_ALL_UNRECOGNISED` | [§2.1.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.2 ""match-dest"") | _derived_ | Warning | server | A non-empty match-dest whose entries are all unrecognised matches nothing, and deliberately does not fall back to matching everything. A single typo in the only listed destination therefore disables the dictionary silently. Note that an empty list written as match-dest=() is different: that is a wildcard and matches all destinations. |
| `UAD_MATCH_DEST_EMPTY_STRING` | [§2.1.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.2 ""match-dest"") | _derived_ | Warning | server | A match-dest listing "empty" never matches a fetch() or XHR request, whose destination is the empty string. "empty" is only how Sec-Fetch-Dest represents that destination on the wire, because a header cannot carry an empty value. |
| `UAD_ID_LENGTH` | [§2.1.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.3 ""id"") | **MUST** | Error | server | The "id" value supports up to 1024 characters after any decoding. |
| `UAD_TYPE_KNOWN` | [§2.1.4](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.4 ""type"") | **MUST** | Error | server | "type" is a Token and defaults to "raw"; a client that does not understand the type must not use the dictionary, so an unknown type disables the dictionary entirely. |
| `DICT_SECURE_CONTEXT` | [§8](https://www.rfc-editor.org/rfc/rfc9842.html#section-8 "Compatibility Considerations") | **MUST** | Error | server | The dictionary is served from a potentially trustworthy origin. HTTPS qualifies, and so do http://localhost, 127.0.0.1 and [::1], which are secure contexts without TLS. |
| `DICT_CACHEABLE` | [§2.2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.1 "Dictionary Freshness Requirement") | _derived_ | Warning | server, application | To be a match the dictionary must be fresh or servable stale. `no-store`, or a max-age too short to survive to the next request, makes the dictionary unusable in practice. |
| `DICT_HASH_OVER_DECODED_BYTES` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | _derived_ | Error | server, application | A dictionary served with a Content-Encoding must be decompressed before hashing. Hashing the transfer-encoded bytes yields a digest no client will ever send. |
| `DICT_WITHIN_BROTLI_REACH` | [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | _derived_ | Warning | application | For dcb, the dictionary is no larger than Brotli can address (BROTLI_MAX_DISTANCE, about 64 MB). RFC 9842 sets no dictionary size limit and a larger dictionary is still legal, but its earliest bytes cannot contribute to any delta. Note this is unrelated to the 16 MB window, which bounds neither dictionary nor resource size. |
| `LINK_REL_DICTIONARY` | [§3](https://www.rfc-editor.org/rfc/rfc9842.html#section-3 "The "compression-dictionary" Link Relation Type") | _derived_ | Warning | server | Where a Link header advertises rel="compression-dictionary", the target resolves and itself returns a Use-As-Dictionary header plus caching headers. |
| `LINK_DICTIONARY_COVERS_RESOURCE` | [§3](https://www.rfc-editor.org/rfc/rfc9842.html#section-3 "The "compression-dictionary" Link Relation Type") | _derived_ | Warning | server | Where a resource advertises Link: rel="compression-dictionary", the linked dictionary's match pattern covers that resource's own URL. RFC 9842 Section 3 frames the link as a hint about future requests, so a dictionary aimed at a different set of resources is legitimate. It is far more often a wrong pattern, and the client pays to download a dictionary it will never use here. |

## The request

What a conformant client sends. compdict emits these itself; the checks verify that a server accepts the form browsers actually use rather than a more forgiving one.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `AD_BYTE_SEQUENCE` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | **MUST** | Error | server | The header is colon-delimited base64 of the 32-byte digest, not hex and not bare base64. Servers that accept hex are accepting something no browser sends. |
| `AD_SINGLE_HEADER` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | **MUST** | Error | server | A client sends a single Available-Dictionary header carrying a single hash, for the best available match. |
| `DID_ECHOED` | [§2.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.3 "Dictionary-ID") | **MUST** | Error | server | When the stored dictionary carried a non-empty "id", the request carries a Dictionary-ID header identical to it, as a Structured Fields String. |

## The dictionary-compressed response

A single dictionary-compressed response. `Vary` faults in this group are cache-poisoning bugs and are invisible to a single-request test that only looks at the body.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `CE_IS_DICTIONARY_ENCODING` | [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | **MUST** | Error | server | A dictionary-compressed response sets Content-Encoding to exactly `dcb` or `dcz`, matching the stream framing actually returned. |
| `CE_NOT_STACKED` | [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | _derived_ | Error | server | Values such as `dcb, gzip` are rejected: the encoding is negotiated as a single algorithm, and stacked encodings are a well-known way to break real clients. |
| `VARY_ACCEPT_ENCODING` | [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | **MUST** | Error | server | A cacheable dictionary-compressed response varies on accept-encoding so caches cannot serve it to clients that do not support the encoding. |
| `VARY_AVAILABLE_DICTIONARY` | [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | **MUST** | Error | server | A cacheable dictionary-compressed response varies on available-dictionary, preventing a cache from serving a response compressed with the wrong dictionary. Omitting it is a cache-poisoning bug invisible to a single-request test. |
| `VARY_DICTIONARY_ID` | [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | _derived_ | Warning | server | Where the server keys dictionary selection off Dictionary-ID, the cache key must include it too. The RFC names only accept-encoding and available-dictionary; this is the consistent extension of the same rule. |
| `RESPONSE_SECURE_CONTEXT` | [§8](https://www.rfc-editor.org/rfc/rfc9842.html#section-8 "Compatibility Considerations") | **MUST** | Error | server | The dictionary-compressed response is served from a potentially trustworthy origin. HTTPS qualifies, and so do http://localhost, 127.0.0.1 and [::1]. |
| `CORS_READABLE` | [§9.3.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.2 "Response Readability") | **MUST** | Error | server | For clients that enforce response readability, dictionary compression is used only when both the dictionary and the compressed response are readable. In Fetch terms: a dictionary is stored only when response tainting is not opaque, it is used only when the request mode is not no-cors, and a dictionary-encoded response with opaque tainting is a network error. |

## Across several requests

Properties that only become observable across several requests. These are the checks that a hand-rolled `curl` test cannot make.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `CE_ONLY_IF_OFFERED` | [§6.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.1 "Accept-Encoding") | **MUST** | Error | server | A request whose Accept-Encoding omits dcb and dcz does not come back dictionary-compressed. This is the negative test a single-request check cannot make. |
| `ID_TRUST_REQUIRES_HASH` | [§2.1.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.3 ""id"") | **MUST NOT** | Error | server | Sending a valid Dictionary-ID with a hash the server has never issued must not produce a dictionary-compressed response. The identifier must not be relied upon to guarantee dictionary contents; the hash must be validated before use. |
| `MATCH_DEST_HONOURED` | [§2.2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.2 "Dictionary URL Matching") | **MUST** | Error | server | A request whose Sec-Fetch-Dest is outside a non-empty match-dest list is not served with that dictionary. |
| `SELF_DICTIONARY_DELTA` | [§2.2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.2 "Dictionary URL Matching") | _derived_ | Warning | server | Where a resource advertises Use-As-Dictionary with a match pattern that covers its own URL, re-requesting it with its own digest in Available-Dictionary returns a dictionary-compressed response that decodes to identical bytes and is dramatically smaller than the plain-compressed response. Compressing a resource against itself is the smallest possible delta, so anything else means the dictionary was not applied. |
| `SEC_FETCH_CROSS_ORIGIN` | [§9.3.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.3 "Server Responsibility") | **SHOULD** | Warning | server | Applying the Sec-Fetch-Site / Sec-Fetch-Mode algorithm, a request that resolves to false is not served dictionary-compressed. |
| `PROTOCOL_PARITY` | [§6](https://www.rfc-editor.org/rfc/rfc9842.html#section-6 "Negotiating the Content Encoding") | _derived_ | Warning | server | The same request produces the same negotiation outcome over both protocol versions. CDN edges do negotiate encodings differently per stack. |
| `FLEET_CONSISTENCY` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | _derived_ | Warning | server | Repeated requests return the same embedded dictionary digest. A varying digest indicates a rolling deploy or a PoP holding a stale dictionary. |

## Build pipeline

Concerns for teams delta-compressing artifacts in a build. Mostly about the gap between what the build produced and what the origin actually serves.

| Check | RFC | Requirement | Severity | Audience | What passing means |
| --- | --- | --- | --- | --- | --- |
| `SELECTION_PRECEDENCE` | [§2.2.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.3 "Multiple Matching Dictionaries") | **MUST** | Error | application | With multiple matching dictionaries, selection follows match-dest precedence, then longest match, then most recently fetched. |
| `PIPELINE_DICTIONARY_UNMUTATED` | [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | _derived_ | Error | application | The SHA-256 of the local dictionary artifact equals the SHA-256 of the decoded bytes the origin returns. A minify or banner step running after the hash was taken breaks every delta silently. |
| `PIPELINE_MATCH_COVERS_BUILD` | [§2.1.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.1 ""match"") | _derived_ | Error | application | Every asset the build intends to delta-compress matches the advertised pattern, including content-hashed filenames. |
| `SAVINGS_VS_BASELINE` | [§1](https://www.rfc-editor.org/rfc/rfc9842.html#section-1 "Introduction") | _derived_ | Warning | application | The dcb/dcz size is compared against br, zstd and gzip for the same asset. A delta within a few percent of plain br means the dictionary was almost certainly ignored. |
| `ENCODE_COST` | [§1](https://www.rfc-editor.org/rfc/rfc9842.html#section-1 "Introduction") | _derived_ | Info | application | Wall-clock encode time is measured and reported. Quality 11 with a large dictionary on a multi-megabyte bundle is slow enough to matter before it goes into every build. |

## Coverage by RFC section

Sections of RFC 9842 that carry at least one check.

| Section | Title | Checks |
| --- | --- | --- |
| [§1](https://www.rfc-editor.org/rfc/rfc9842.html#section-1 "Introduction") | Introduction | 2 |
| [§2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1 "Use-As-Dictionary") | Use-As-Dictionary | 2 |
| [§2.1.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.1 ""match"") | "match" | 4 |
| [§2.1.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.2 ""match-dest"") | "match-dest" | 3 |
| [§2.1.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.3 ""id"") | "id" | 2 |
| [§2.1.4](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.1.4 ""type"") | "type" | 1 |
| [§2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2 "Available-Dictionary") | Available-Dictionary | 6 |
| [§2.2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.1 "Dictionary Freshness Requirement") | Dictionary Freshness Requirement | 1 |
| [§2.2.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.2 "Dictionary URL Matching") | Dictionary URL Matching | 2 |
| [§2.2.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.3 "Multiple Matching Dictionaries") | Multiple Matching Dictionaries | 1 |
| [§2.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.3 "Dictionary-ID") | Dictionary-ID | 1 |
| [§3](https://www.rfc-editor.org/rfc/rfc9842.html#section-3 "The "compression-dictionary" Link Relation Type") | The "compression-dictionary" Link Relation Type | 2 |
| [§4](https://www.rfc-editor.org/rfc/rfc9842.html#section-4 "Dictionary-Compressed Brotli") | Dictionary-Compressed Brotli | 8 |
| [§6](https://www.rfc-editor.org/rfc/rfc9842.html#section-6 "Negotiating the Content Encoding") | Negotiating the Content Encoding | 1 |
| [§6.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.1 "Accept-Encoding") | Accept-Encoding | 1 |
| [§6.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-6.2 "Content-Encoding") | Content-Encoding | 5 |
| [§8](https://www.rfc-editor.org/rfc/rfc9842.html#section-8 "Compatibility Considerations") | Compatibility Considerations | 2 |
| [§9.3.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.1 "Cross-Origin Protection") | Cross-Origin Protection | 1 |
| [§9.3.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.2 "Response Readability") | Response Readability | 1 |
| [§9.3.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.3.3 "Server Responsibility") | Server Responsibility | 1 |

## Deliberately not checked

Sections of RFC 9842 that compdict does not test, and why.

| Section | Why not |
| --- | --- |
| [§2.2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.1 "Dictionary Freshness Requirement") (partly) | Whether a dictionary is *actually* fresh at the moment a future request is made depends on the client's cache state and elapsed time. compdict checks that the response is cacheable and warns on a max-age too short to be useful, which is the part that is observable from outside. |
| [§2.2.3](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.3 "Multiple Matching Dictionaries") (partly) | The "most recently fetched" tie-break is a property of client cache state, not of the server. compdict evaluates it over a candidate set the caller supplies rather than over anything it can observe on the wire. |
| [§10](https://www.rfc-editor.org/rfc/rfc9842.html#section-10 "Privacy Considerations") | Dictionary partitioning and clearing alongside cookies is a client obligation. There is nothing a server-side or artifact-side tool can observe about it. |
| [§9.2](https://www.rfc-editor.org/rfc/rfc9842.html#section-9.2 "Reading Content") | The compression side-channel concerns are advice to implementers about what to compress, not a testable property of a response. |
