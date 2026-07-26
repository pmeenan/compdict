# Architecture decision records

Settled questions and why they were settled that way. Read the relevant record
before re-opening a decision; most of these have a reason that is not obvious
from the code.

Records are immutable once accepted. To change a decision, add a new record that
supersedes the old one and mark the old one superseded.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-name-and-packaging.md) | Name `compdict`, three published packages | Accepted |
| [0002](0002-node-typescript-workspaces.md) | Node + TypeScript, npm workspaces only | Accepted |
| [0003](0003-pinned-urlpattern-polyfill.md) | Always the pinned `urlpattern-polyfill`, never native | Accepted |
| [0004](0004-core-is-browser-safe.md) | `@compdict/core` has no Node-only dependencies | **Superseded by 0016** |
| [0005](0005-webcrypto-for-hashing.md) | WebCrypto for SHA-256, so hashing is async | **Superseded by 0016** |
| [0006](0006-bundled-wasm-codecs.md) | Bundled wasm Brotli and Zstandard, not `node:zlib` | Accepted |
| [0007](0007-raw-transport.md) | `node:https` and `node:http2`, not `fetch` | Accepted |
| [0008](0008-http3-out-of-scope.md) | HTTP/3 out of scope for v1 | Accepted |
| [0009](0009-licence-policy.md) | One licence allowlist, no carve-outs | Accepted |
| [0010](0010-verdicts-and-exit-codes.md) | Four verdicts; `inconclusive` distinct from `non-conformant` | Accepted |
| [0011](0011-window-limits-and-sizes.md) | What the window limits bound, and what they do not | Accepted, resolved |
| [0012](0012-match-base-url-asymmetry.md) | Which base URL `match` is compiled against | Accepted, resolved |
| [0013](0013-own-structured-fields-parser.md) | A Structured Fields parser of our own | Accepted |
| [0014](0014-tests-via-tsc-and-node-test.md) | `tsc` plus `node:test`, no test framework | Accepted, revised by 0016 |
| [0015](0015-streaming-codec-abi.md) | Streaming codec ABI, so resource size is unbounded | Accepted |
| [0016](0016-core-is-node-only.md) | `@compdict/core` is Node-only | Accepted |
