#!/usr/bin/env node
/**
 * The `compdict` executable.
 *
 * Deliberately tiny: everything testable lives in `cli.ts`.
 */

import { main } from '../cli.js';

const code = await main(process.argv.slice(2));
process.exitCode = code;
