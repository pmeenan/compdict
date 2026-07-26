# 0011 - Window limits, and what they do and do not bound

**Status:** Accepted, resolved 2026-07-25

## Context

RFC 9842 constrains the compression window for both encodings. The text leaves a
few things underdetermined, and the constraint is easy to over-read as a limit on
things it does not limit. `STREAM_WINDOW_WITHIN_LIMIT` is an error-severity check,
so compdict has to commit to a reading, and the reading should be visible rather
than buried in a constant.

## The text

Section 4, for `dcb`:

> The Shared Brotli stream is created using the referenced external dictionary
> and a compression window that is at most 16 MB in size. [...] Clients that
> announce support for dcb content encoding MUST be able to decompress resources
> that were compressed with a window size of up to 16 MB.
>
> With Brotli compression, the full dictionary is available during compression and
> decompression independent of the compression window, allowing for
> delta-compression of resources larger than the compression window.

Section 5, for `dcz`:

> Clients that announce support for dcz content encoding MUST be able to
> decompress resources that were compressed with a window size of at least 8 MB or
> 1.25 times the size of the dictionary, whichever is greater, up to a maximum of
> 128 MB.
>
> The window size used will be encoded in the content (currently, this can be
> expressed in powers of two only) and it MUST be lower than this limit.

## Decisions

### 1. The window bounds the window. Nothing else.

The 16 MB `dcb` cap is not a dictionary size limit and not a resource size limit.
The last paragraph of Section 4 says so directly, and Brotli's implementation
matches: the decoder addresses the attached dictionary at distances beyond
`max_distance`, in the compound-dictionary branch of `dec/decode.c`.

Verified rather than assumed. A 17.6 MiB dictionary, at `lgwin = 24` with
large-window mode **off**, compresses a 17.6 MiB resource whose only change is in
its first 100 bytes down to 2,301 bytes, and round-trips byte-identically. If the
window had bounded dictionary reach, that delta would have been megabytes.

The `dcz` case is different, and the difference is the interesting part. For
`dcz` the window genuinely does bound dictionary reach, because Section 5 says
the dictionary "becomes unavailable" once the input exceeds the window. That is
exactly why the `dcz` limit scales with dictionary size while the `dcb` limit is a
flat 16 MB.

Resource size is unbounded for both.

### 2. What actually bounds a `dcb` dictionary

Brotli's `BROTLI_MAX_DISTANCE` (`c/common/constants.h`) is `0x3FFFFFC`, which is
67,108,860 bytes or about 64 MB. That is the furthest backward distance encodable
without the large-window extension. The dictionary is a prefix sitting
conceptually before the stream, so this is the furthest into it an encoder can
reach.

RFC 9842 sets no dictionary size limit at all, so a larger dictionary is legal and
still works. The portion beyond that distance simply cannot contribute. Because
the dictionary is a prefix, it is the **earliest** bytes of an oversized
dictionary that become unreachable.

compdict reports this as a warning, never an error. Nothing in the RFC is
violated, but serving tens of megabytes that cannot affect the output is worth
knowing about.

### 3. "MB" is read as MiB

8 MB is 2^23 and 128 MB is 2^27. The same paragraph says the window "can be
expressed in powers of two only", which the decimal reading does not satisfy:
8,000,000 is not a power of two, so a decimal reading makes the stated limit
unrepresentable.

For `dcb` the reading is exact rather than merely convenient. `lgwin = 24` gives
2^24 - 16 = 16,777,200 bytes, so "16 MB" lands precisely on Brotli's standard
ceiling.

### 4. `dcb` does not need Brotli's large-window extension

Because 16 MB is `lgwin = 24`, and that is the maximum expressible without the
extension, a conformant `dcb` decoder needs no large-window support.

This has a useful consequence. compdict leaves large-window mode **off** by
default, so a stream with `lgwin > 24` simply fails to decode, which is the
correct conformance outcome. It turns the mode on only for a second,
diagnostic-only pass, so the report can say "this stream uses a 32 MB window,
which exceeds the 16 MB limit" instead of "corrupt input".

### 5. `MUST be lower than this limit` means `<=`, not `<`

Section 5 says the encoded window MUST be *lower than* the limit. Read strictly,
that would forbid a window equal to the limit. **The permissive reading is the
intended one**, confirmed by an author of RFC 9842, so compdict implements
`windowSize <= dczMaxWindowBytes(dictionaryLength)`.

The strict reading is untenable anyway. The preceding sentence requires clients
to support a window of *at least* 8 MB, so a strict reading would have the spec
guarantee support for a window it then forbids anyone from producing.

#### Where the two readings actually differ

Barely anywhere, which is why this is easy to miss. Zstandard windows are powers
of two, and `1.25 x dictionary` usually is not, so the largest expressible window
is normally the same under either reading. They diverge only when the limit is
itself a power of two, which happens in exactly two places:

| dictionary | limit | strict `<` | permissive `<=` | differs |
| --- | --- | --- | --- | --- |
| 1 MiB | 8 MiB | 4 MiB | **8 MiB** | yes |
| 6.4 MiB | 8 MiB | 4 MiB | **8 MiB** | yes |
| 8 MiB | 10 MiB | 8 MiB | 8 MiB | no |
| 16 MiB | 20 MiB | 16 MiB | 16 MiB | no |
| 50 MiB | 62.5 MiB | 32 MiB | 32 MiB | no |
| 102.4 MiB | 128 MiB | 64 MiB | **128 MiB** | yes |

The 8 MiB floor covers every dictionary up to 6.4 MiB, which is most of them. For
dcz the dictionary becomes unavailable once input exceeds the window, so under the
strict reading a 6 MiB resource with a 1 MiB dictionary would lose the dictionary
two thirds of the way through, to satisfy one word.

#### Erratum candidate

The wording. "MUST be lower than this limit" would be clearer as **"MUST NOT
exceed this limit"**. The behaviour is settled; only the text is ambiguous.

## Consequences

- `dczMaxWindowBytes()` returns `min(max(8 MiB, ceil(1.25 x |dict|)), 128 MiB)`
  and `STREAM_WINDOW_WITHIN_LIMIT` compares inclusively. A window exactly equal to
  the limit passes. There is a guard test for the 8 MiB floor boundary
  specifically, because that is the case someone will "fix" to `<` one day.
- `DCB_MAX_WINDOW_LOG = 24` and `DCB_MAX_WINDOW_BYTES = 16_777_200` are asserted
  by a guard test that restates the arithmetic independently.
- `DCB_MAX_REACHABLE_DICTIONARY_BYTES` exists so nothing has to rediscover the
  64 MB figure, and carries the warning-not-error rule with it.
- The codec ABI is streaming, so resource size is bounded by nothing in this tool
  either. See [0015](0015-streaming-codec-abi.md).
- The remaining erratum is editorial only, so no verdict depends on it.
