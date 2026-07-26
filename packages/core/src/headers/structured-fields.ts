/**
 * A minimal RFC 9651 Structured Fields parser, covering exactly what RFC 9842
 * uses: Dictionary, Item, Inner List, String, Token, Byte Sequence.
 *
 * FROZEN CONTRACT.
 *
 * Written rather than depended upon, for two reasons. First, the zero-dependency
 * preference. Second and more important: a conformance checker needs to report
 * *why* a field failed to parse and at which offset, and general-purpose
 * Structured Fields libraries throw away that information. "Use-As-Dictionary
 * was ignored" is not a useful thing to tell someone; "Use-As-Dictionary was
 * ignored: unexpected character at offset 23, expected DQUOTE" is.
 *
 * Parsing is strict. RFC 9842 Section 2.1 makes the consequence of a parse
 * failure total — the entire header is ignored — so being lenient here would
 * make compdict report a passing grade for a header that no browser will honour.
 */

import type { Result } from '../types/result.js';
import { err, ok } from '../types/result.js';

/**
 * Every bare item type in RFC 9651.
 *
 * All of them, including Date and Display String, which RFC 9842 itself never
 * uses. That is the point: RFC 9651 requires unknown members and parameters to
 * be **ignored**, and Structured Fields parsing is all-or-nothing, so a parser
 * that cannot represent a type it does not care about will fail the whole field
 * and make a conformant `Use-As-Dictionary` look malformed. A future extension
 * member carrying a Date would silently turn every dictionary on a site off.
 */
export type BareItemValue =
  | { readonly type: 'string'; readonly value: string }
  | { readonly type: 'token'; readonly value: string }
  | { readonly type: 'byte-sequence'; readonly value: Uint8Array }
  | { readonly type: 'integer'; readonly value: number }
  | { readonly type: 'decimal'; readonly value: number }
  | { readonly type: 'boolean'; readonly value: boolean }
  /** RFC 9651 Section 3.3.7: `@` followed by an integer, seconds since epoch. */
  | { readonly type: 'date'; readonly value: number }
  /**
   * RFC 9651 Section 3.3.8: `%"..."`, percent-encoded UTF-8. `value` is the
   * decoded string.
   */
  | { readonly type: 'display-string'; readonly value: string };

export interface SfParameters {
  readonly entries: readonly (readonly [string, BareItemValue])[];
}

export interface SfItem {
  readonly kind: 'item';
  readonly value: BareItemValue;
  readonly parameters: SfParameters;
}

export interface SfInnerList {
  readonly kind: 'inner-list';
  readonly items: readonly SfItem[];
  readonly parameters: SfParameters;
}

export type SfMember = SfItem | SfInnerList;

export interface SfDictionary {
  /** Ordered; duplicate keys resolved last-wins, per RFC 9651. */
  readonly entries: readonly (readonly [string, SfMember])[];
}

export interface SfParseError {
  /** Byte offset into the field value where parsing failed. */
  readonly offset: number;
  /** What the parser expected, phrased for a human reading a terminal. */
  readonly expected: string;
  /** What it found instead. */
  readonly found: string;
}

class ParseFailure extends Error {
  constructor(readonly detail: SfParseError) {
    super(detail.expected);
  }
}

const EMPTY_PARAMETERS: SfParameters = { entries: [] };
const KEY_START = /^[a-z*]$/;
const KEY_CHAR = /^[a-z0-9_.*-]$/;
const TOKEN_START = /^[A-Za-z*]$/;
const TOKEN_CHAR = /^[!#$%&'*+\-.^_`|~:/A-Za-z0-9]$/;
const LOWER_HEX = /^[0-9a-f]{2}$/;

class Parser {
  private offset = 0;

  constructor(private readonly input: string) {}

  parseDictionary(): SfDictionary {
    const entries: (readonly [string, SfMember])[] = [];

    while (!this.atEnd()) {
      const key = this.parseKey();
      let member: SfMember;

      if (this.peek() === '=') {
        this.offset += 1;
        member = this.parseItemOrInnerList();
      } else {
        member = {
          kind: 'item',
          value: { type: 'boolean', value: true },
          parameters: this.parseParameters(),
        };
      }

      this.setLastWins(entries, key, member);
      this.discardOws();
      if (this.atEnd()) return { entries };
      this.expectCharacter(',', 'a comma between dictionary members');
      this.discardOws();
      if (this.atEnd()) {
        this.fail('a dictionary member after the comma');
      }
    }

    return { entries };
  }

  parseItem(): SfItem {
    return {
      kind: 'item',
      value: this.parseBareItem(),
      parameters: this.parseParameters(),
    };
  }

  discardSpaces(): void {
    while (this.peek() === ' ') this.offset += 1;
  }

  ensureEnd(): void {
    if (!this.atEnd()) this.fail('the end of the field value');
  }

  private parseItemOrInnerList(): SfMember {
    return this.peek() === '(' ? this.parseInnerList() : this.parseItem();
  }

  private parseInnerList(): SfInnerList {
    this.expectCharacter('(', 'an opening parenthesis for the Inner List');
    const items: SfItem[] = [];

    while (!this.atEnd()) {
      this.discardSpaces();
      if (this.peek() === ')') {
        this.offset += 1;
        return {
          kind: 'inner-list',
          items,
          parameters: this.parseParameters(),
        };
      }

      items.push(this.parseItem());
      const next = this.peek();
      if (next !== ' ' && next !== ')') {
        this.fail('a space or closing parenthesis after an Inner List item');
      }
    }

    this.fail('a closing parenthesis for the Inner List');
  }

  private parseParameters(): SfParameters {
    const entries: (readonly [string, BareItemValue])[] = [];

    while (this.peek() === ';') {
      this.offset += 1;
      this.discardSpaces();
      const key = this.parseKey();
      let value: BareItemValue = { type: 'boolean', value: true };
      if (this.peek() === '=') {
        this.offset += 1;
        value = this.parseBareItem();
      }
      this.setLastWins(entries, key, value);
    }

    return entries.length === 0 ? EMPTY_PARAMETERS : { entries };
  }

  private parseKey(): string {
    const start = this.offset;
    const first = this.peek();
    if (first === undefined || !KEY_START.test(first)) {
      this.fail('a lowercase dictionary or parameter key');
    }

    this.offset += 1;
    while (this.peek() !== undefined && KEY_CHAR.test(this.peek()!)) {
      this.offset += 1;
    }
    return this.input.slice(start, this.offset);
  }

  private parseBareItem(): BareItemValue {
    const first = this.peek();
    if (first === '-' || (first !== undefined && this.isDigit(first))) {
      return this.parseNumber();
    }
    if (first === '"') return this.parseString();
    if (first !== undefined && TOKEN_START.test(first)) return this.parseToken();
    if (first === ':') return this.parseByteSequence();
    if (first === '?') return this.parseBoolean();
    if (first === '@') return this.parseDate();
    if (first === '%') return this.parseDisplayString();
    this.fail('a Structured Fields bare item');
  }

  private parseNumber(): BareItemValue {
    let sign = 1;
    if (this.peek() === '-') {
      sign = -1;
      this.offset += 1;
    }

    const integerStart = this.offset;
    while (this.peek() !== undefined && this.isDigit(this.peek()!)) {
      this.offset += 1;
    }
    const integerDigits = this.offset - integerStart;
    if (integerDigits === 0) this.fail('a digit after the minus sign');

    if (this.peek() !== '.') {
      if (integerDigits > 15) {
        this.fail('an Integer with at most 15 digits', integerStart + 15);
      }
      const value = Number(this.input.slice(integerStart, this.offset)) * sign;
      return { type: 'integer', value };
    }

    if (integerDigits > 12) {
      this.fail('a Decimal with at most 12 digits before the decimal point', integerStart + 12);
    }
    this.offset += 1;
    const fractionStart = this.offset;
    while (this.peek() !== undefined && this.isDigit(this.peek()!)) {
      this.offset += 1;
    }
    const fractionDigits = this.offset - fractionStart;
    if (fractionDigits === 0) this.fail('at least one digit after the decimal point');
    if (fractionDigits > 3) {
      this.fail('a Decimal with at most 3 fractional digits', fractionStart + 3);
    }

    const value = Number(this.input.slice(integerStart, this.offset)) * sign;
    return { type: 'decimal', value };
  }

  private parseString(): BareItemValue {
    this.offset += 1;
    let value = '';

    while (!this.atEnd()) {
      const character = this.consume();
      if (character === '"') return { type: 'string', value };
      if (character === '\\') {
        const escapedOffset = this.offset;
        const escaped = this.consume();
        if (escaped !== '"' && escaped !== '\\') {
          this.fail('a double quote or backslash after the escape', escapedOffset);
        }
        value += escaped;
        continue;
      }
      const code = character.charCodeAt(0);
      if (code < 0x20 || code > 0x7e) {
        this.fail('a printable ASCII character in the String', this.offset - 1);
      }
      value += character;
    }

    this.fail('a closing double quote for the String');
  }

  private parseToken(): BareItemValue {
    const start = this.offset;
    this.offset += 1;
    while (this.peek() !== undefined && TOKEN_CHAR.test(this.peek()!)) {
      this.offset += 1;
    }
    return { type: 'token', value: this.input.slice(start, this.offset) };
  }

  private parseByteSequence(): BareItemValue {
    this.offset += 1;
    const start = this.offset;
    const end = this.input.indexOf(':', start);
    if (end === -1) this.fail('a closing colon for the Byte Sequence');
    const encoded = this.input.slice(start, end);
    this.offset = end + 1;

    for (let index = 0; index < encoded.length; index += 1) {
      if (!/^[A-Za-z0-9+/=]$/.test(encoded[index]!)) {
        this.fail('a base64 character in the Byte Sequence', start + index);
      }
    }
    const firstPadding = encoded.indexOf('=');
    if (
      (firstPadding !== -1 && !/^={1,2}$/.test(encoded.slice(firstPadding))) ||
      encoded.length - (firstPadding === -1 ? encoded.length : firstPadding) > 2
    ) {
      this.fail('valid base64 padding at the end of the Byte Sequence', start);
    }

    const unpadded = firstPadding === -1 ? encoded : encoded.slice(0, firstPadding);
    if (unpadded.length % 4 === 1) {
      this.fail('a base64 value with a decodable length', start + unpadded.length);
    }
    const requiredPadding = (4 - (unpadded.length % 4)) % 4;
    const suppliedPadding = firstPadding === -1 ? 0 : encoded.length - firstPadding;
    if (suppliedPadding !== 0 && suppliedPadding !== requiredPadding) {
      this.fail('valid base64 padding at the end of the Byte Sequence', start + firstPadding);
    }

    const padded = `${unpadded}${'='.repeat(requiredPadding)}`;
    return {
      type: 'byte-sequence',
      value: new Uint8Array(Buffer.from(padded, 'base64')),
    };
  }

  private parseBoolean(): BareItemValue {
    this.offset += 1;
    const valueOffset = this.offset;
    const value = this.consume();
    if (value === '1') return { type: 'boolean', value: true };
    if (value === '0') return { type: 'boolean', value: false };
    this.fail('0 or 1 after the question mark', valueOffset);
  }

  private parseDate(): BareItemValue {
    this.offset += 1;
    const parsed = this.parseNumber();
    if (parsed.type !== 'integer') {
      this.fail('an Integer after the date marker');
    }
    return { type: 'date', value: parsed.value };
  }

  private parseDisplayString(): BareItemValue {
    const markerOffset = this.offset;
    this.offset += 1;
    if (this.peek() !== '"') {
      this.fail('a double quote after the Display String marker', markerOffset + 1);
    }
    this.offset += 1;
    const bytes: number[] = [];

    while (!this.atEnd()) {
      const characterOffset = this.offset;
      const character = this.consume();
      const code = character.charCodeAt(0);
      if (code < 0x20 || code > 0x7e) {
        this.fail('a printable ASCII character in the Display String', characterOffset);
      }
      if (character === '"') {
        try {
          return {
            type: 'display-string',
            value: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)),
          };
        } catch {
          this.fail('valid UTF-8 in the Display String', characterOffset);
        }
      }
      if (character === '%') {
        const hex = this.input.slice(this.offset, this.offset + 2);
        if (!LOWER_HEX.test(hex)) {
          this.fail('two lowercase hexadecimal digits after percent', this.offset);
        }
        bytes.push(Number.parseInt(hex, 16));
        this.offset += 2;
      } else {
        bytes.push(code);
      }
    }

    this.fail('a closing double quote for the Display String');
  }

  private setLastWins<T>(
    entries: (readonly [string, T])[],
    key: string,
    value: T,
  ): void {
    const existing = entries.findIndex(([entryKey]) => entryKey === key);
    if (existing === -1) entries.push([key, value]);
    else entries[existing] = [key, value];
  }

  private discardOws(): void {
    while (this.peek() === ' ' || this.peek() === '\t') this.offset += 1;
  }

  private expectCharacter(character: string, expected: string): void {
    if (this.peek() !== character) this.fail(expected);
    this.offset += 1;
  }

  private consume(): string {
    const character = this.peek();
    if (character === undefined) this.fail('another character');
    this.offset += 1;
    return character;
  }

  private peek(): string | undefined {
    return this.input[this.offset];
  }

  private atEnd(): boolean {
    return this.offset >= this.input.length;
  }

  private isDigit(character: string): boolean {
    return character >= '0' && character <= '9';
  }

  private fail(expected: string, offset = this.offset): never {
    const found = offset >= this.input.length ? 'end of input' : JSON.stringify(this.input[offset]);
    throw new ParseFailure({ offset, expected, found });
  }
}

function parseTopLevel<T>(
  input: string,
  parse: (parser: Parser) => T,
): Result<T, SfParseError> {
  for (let offset = 0; offset < input.length; offset += 1) {
    if (input.charCodeAt(offset) > 0x7f) {
      return err({
        offset,
        expected: 'an ASCII Structured Field value',
        found: JSON.stringify(input[offset]),
      });
    }
  }

  const parser = new Parser(input);
  try {
    parser.discardSpaces();
    const value = parse(parser);
    parser.discardSpaces();
    parser.ensureEnd();
    return ok(value);
  } catch (error) {
    if (error instanceof ParseFailure) return err(error.detail);
    throw error;
  }
}

/** Parse a field value as a Structured Fields Dictionary. */
export function parseDictionary(input: string): Result<SfDictionary, SfParseError> {
  return parseTopLevel(input, (parser) => parser.parseDictionary());
}

/** Parse a field value as a Structured Fields Item. */
export function parseItem(input: string): Result<SfItem, SfParseError> {
  return parseTopLevel(input, (parser) => parser.parseItem());
}

/** Look up a member by key. Returns undefined when absent. */
export function getMember(dict: SfDictionary, key: string): SfMember | undefined {
  return dict.entries.find(([entryKey]) => entryKey === key)?.[1];
}
