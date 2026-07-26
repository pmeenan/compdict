#!/usr/bin/env node
/**
 * The unscoped `compdict` executable. Delegates entirely to `@compdict/cli`.
 */

import { main } from '@compdict/cli';

const code = await main(process.argv.slice(2));
process.exitCode = code;
