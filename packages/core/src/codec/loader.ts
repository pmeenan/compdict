/**
 * Shared loader and linear-memory helpers for the committed codec modules.
 */

import { readFile } from 'node:fs/promises';

export type WasmFunction = (...args: number[]) => number;

export interface CodecWasmExports {
  readonly memory: {
    readonly buffer: ArrayBuffer;
  };
  readonly cd_malloc: WasmFunction;
  readonly cd_free: WasmFunction;
  readonly [name: string]: unknown;
}

const REQUIRED_EXPORTS = ['memory', 'cd_malloc', 'cd_free'] as const;

/** Instantiate one committed codec artifact and initialise its WASI reactor. */
export async function instantiateCodecWasm(
  artifact: 'brotli-decode' | 'brotli-encode' | 'zstd-decode' | 'zstd-encode',
): Promise<CodecWasmExports> {
  const url = new URL(`../../wasm/${artifact}.wasm`, import.meta.url);
  const bytes = await readFile(url);
  const noop = (): number => 0;
  const wasm = (globalThis as unknown as {
    readonly WebAssembly: {
      instantiate(
        source: Uint8Array,
        imports: Record<string, Record<string, () => number>>,
      ): Promise<{ readonly instance: { readonly exports: Record<string, unknown> } }>;
    };
  }).WebAssembly;
  const { instance } = await wasm.instantiate(bytes, {
    env: {
      emscripten_notify_memory_growth: noop,
    },
    wasi_snapshot_preview1: {
      proc_exit: noop,
      fd_write: noop,
    },
  });
  const exports = instance.exports as unknown as CodecWasmExports;

  for (const name of REQUIRED_EXPORTS) {
    if (!(name in exports)) {
      throw new Error(`${artifact}.wasm is missing required export ${name}`);
    }
  }

  const initialise = exports['_initialize'];
  if (typeof initialise === 'function') {
    (initialise as WasmFunction)();
  }
  return exports;
}

/** Get a fresh view after any operation that may have grown wasm memory. */
export function memoryView(exports: CodecWasmExports): Uint8Array {
  return new Uint8Array(exports.memory.buffer);
}

/** Allocate and copy bytes into wasm. Empty byte strings use a null pointer. */
export function putBytes(exports: CodecWasmExports, bytes: Uint8Array): number {
  if (bytes.byteLength === 0) return 0;
  const pointer = exports.cd_malloc(bytes.byteLength);
  if (pointer === 0) throw new Error(`wasm allocation failed for ${bytes.byteLength} bytes`);
  memoryView(exports).set(bytes, pointer);
  return pointer;
}

/** Allocate a non-empty scratch region in wasm. */
export function allocate(exports: CodecWasmExports, byteLength: number): number {
  const pointer = exports.cd_malloc(byteLength);
  if (pointer === 0) throw new Error(`wasm allocation failed for ${byteLength} bytes`);
  return pointer;
}

/** Read a little-endian size_t from the wasm32 ABI. */
export function readSize(exports: CodecWasmExports, pointer: number): number {
  return new DataView(exports.memory.buffer).getUint32(pointer, true);
}

export function requireFunction(
  exports: CodecWasmExports,
  name: string,
): WasmFunction {
  const value = exports[name];
  if (typeof value !== 'function') {
    throw new Error(`wasm module is missing required export ${name}`);
  }
  return value as WasmFunction;
}
