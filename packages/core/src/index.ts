/**
 * `@compdict/core` — RFC 9842 Compression Dictionary Transport primitives.
 *
 * Node-only. The full Node API surface is available and preferred; see
 * docs/decisions/0016-core-is-node-only.md.
 *
 * The codecs are **not** re-exported here. They live behind the
 * `@compdict/core/codec/brotli` and `@compdict/core/codec/zstd` subpath exports
 * so that importing this module never pulls a wasm binary into the bundle.
 *
 * @see https://www.rfc-editor.org/rfc/rfc9842.html
 */

/* Spec tables -------------------------------------------------------------- */
export {
  DICTIONARY_ENCODINGS,
  DCB_MAGIC,
  DCB_HEADER_LENGTH,
  DCB_HASH_OFFSET,
  DCB_MAX_WINDOW_LOG,
  DCB_MAX_WINDOW_BYTES,
  DCB_MAX_REACHABLE_DICTIONARY_BYTES,
  DCZ_MAGIC,
  DCZ_HEADER_LENGTH,
  DCZ_HASH_OFFSET,
  DCZ_MIN_REQUIRED_WINDOW_BYTES,
  DCZ_MAX_REQUIRED_WINDOW_BYTES,
  DCZ_DICTIONARY_WINDOW_MULTIPLIER,
  DCZ_MIN_WINDOW_LOG,
  DCZ_MAX_WINDOW_LOG,
  dczRequiredWindowBytes,
  dczMaxWindowLog,
  dczMaxWindowBytes,
  magicBytes,
  DICTIONARY_HASH_LENGTH,
  HEADER_USE_AS_DICTIONARY,
  HEADER_AVAILABLE_DICTIONARY,
  HEADER_DICTIONARY_ID,
  LINK_REL_COMPRESSION_DICTIONARY,
  DICTIONARY_ID_MAX_LENGTH,
  DEFAULT_DICTIONARY_TYPE,
  KNOWN_DICTIONARY_TYPES,
  FETCH_REQUEST_DESTINATIONS,
  SEC_FETCH_DEST_EMPTY,
  destinationToSecFetchDest,
  secFetchDestToDestination,
} from './spec/constants.js';
export type { DictionaryEncoding } from './spec/constants.js';

export {
  RFC_NUMBER,
  RFC_TITLE,
  RFC_URL,
  RFC_SECTIONS,
  RFC_SECTION_TITLES,
  cite,
} from './spec/rfc.js';
export type { RfcCitation, RfcSectionKey } from './spec/rfc.js';

export { CHECKS, CHECK_IDS, getCheck } from './spec/checks.js';
export type {
  CheckAudience,
  CheckDefinition,
  CheckId,
  CheckScope,
  RequirementLevel,
} from './spec/checks.js';

/* Types -------------------------------------------------------------------- */
export { EXIT_CODES, isConformanceFinding } from './types/findings.js';
export type {
  CheckResult,
  CheckStatus,
  ConformanceFinding,
  ExitCode,
  Finding,
  FindingSubject,
  HttpProtocol,
  OperationalFinding,
  Severity,
  Verdict,
} from './types/findings.js';

export type {
  DictionaryMetadata,
  DictionarySource,
  FramedStreamHeader,
  LoadedDictionary,
  StreamWindowInfo,
  UseAsDictionary,
  UseAsDictionaryParse,
} from './types/dictionary.js';

export type {
  HeaderField,
  HttpExchange,
  HttpRequestMessage,
  HttpResponseMessage,
  ResponseTimings,
  TlsInfo,
} from './types/http.js';

export { REPORT_SCHEMA_VERSION } from './types/report.js';
export type {
  EncodeCommandReport,
  EncodingMeasurement,
  ImplementationVersions,
  InspectCommandReport,
  MatchCandidateReport,
  MatchCommandReport,
  Report,
  ReportCommand,
  ReportSchemaVersion,
  ReportSummary,
  ReportTarget,
  SavingsReport,
} from './types/report.js';

export type { JsonObject, JsonPrimitive, JsonValue } from './types/json.js';
export { err, ok } from './types/result.js';
export type { Err, Ok, Result } from './types/result.js';

/* Behaviour ---------------------------------------------------------------- */
export { sha256, digestsEqual, isDigestLength } from './hash/sha256.js';
export { codecVersions } from './codec/registry.js';
export { bytesToBase64, base64ToBytes, bytesToHex } from './util/base64.js';

export {
  parseDictionary,
  parseItem,
  getMember,
} from './headers/structured-fields.js';
export type {
  BareItemValue,
  SfDictionary,
  SfInnerList,
  SfItem,
  SfMember,
  SfParameters,
  SfParseError,
} from './headers/structured-fields.js';

export { getAll, getOne, count, splitListField } from './headers/field-list.js';

export {
  parseUseAsDictionary,
  validateUseAsDictionary,
  serialiseUseAsDictionary,
} from './headers/use-as-dictionary.js';

export {
  parseAvailableDictionary,
  serialiseAvailableDictionary,
  parseDictionaryId,
  serialiseDictionaryId,
} from './headers/available-dictionary.js';
export type {
  AvailableDictionaryError,
  DictionaryIdError,
} from './headers/available-dictionary.js';

export {
  analyseContentEncoding,
  analyseVary,
  parseCacheControl,
  responseFreshnessIssue,
  parseLink,
  buildAcceptEncoding,
} from './headers/negotiation.js';
export type {
  CacheDirectives,
  ContentEncodingAnalysis,
  LinkRelation,
  ResponseFreshnessOptions,
  VaryAnalysis,
} from './headers/negotiation.js';

export {
  compilePattern,
  isPatternConfinedToOrigin,
  urlPatternImplementationVersion,
} from './matching/url-pattern.js';
export type { CompiledPattern, PatternCompileError } from './matching/url-pattern.js';

export {
  isValidMatchPattern,
  matchPatternCoversOnlyDictionaryOrigin,
  requestMatchesDictionary,
  findCrossOriginEscape,
  selectDictionary,
  validatePipelineMatchCoverage,
} from './matching/match.js';
export type {
  PipelineMatchCoverageInput,
  PipelineMatchCoverageResult,
  SelectionCandidate,
  SelectionResult,
} from './matching/match.js';

export {
  sniffEncoding,
  parseFramedHeader,
  buildFramedHeader,
  readBrotliWindow,
  readZstdWindows,
} from './framing/framed.js';
export type { FramingError, ZstdStreamWindows } from './framing/framed.js';

export { validateStream } from './validate/stream.js';
export type {
  StreamValidationInput,
  StreamValidationResult,
} from './validate/stream.js';

export {
  validateDictionaryResponse,
  validateCompressedResponse,
  validateCrossRequest,
  passesCrossOriginCheck,
  isPotentiallyTrustworthy,
} from './validate/http.js';
export type {
  CompressedResponseInput,
  CompressedResponseResult,
  CrossRequestInput,
  DictionaryResponseInput,
  DictionaryResponseResult,
} from './validate/http.js';

export { encodeStream, measureBaselines } from './encode.js';
export type {
  BaselineMeasurement,
  BaselineOptions,
  EncodeStreamOptions,
  EncodeStreamResult,
} from './encode.js';

/* Codec types are exported; codec *implementations* are subpath-only. */
export type {
  CodecInfo,
  DecodeOptions,
  DecodeResult,
  DecodeStream,
  Decoder,
  DecoderLoader,
  EncodeOptions,
  EncodeResult,
  EncodeStream,
  Encoder,
  EncoderLoader,
} from './codec/types.js';
