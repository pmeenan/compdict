import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['core', 'cli', 'compdict'];
const LEGAL_FILES = ['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.md'];
const SCHEMAS = ['report-1.0.0.json', 'report-1.1.0.json'];

for (const packageName of PACKAGES) {
  for (const filename of LEGAL_FILES) {
    await copyFile(
      join(ROOT, filename),
      join(ROOT, 'packages', packageName, filename),
    );
  }
}

const cliSchemaDirectory = join(ROOT, 'packages', 'cli', 'schema');
await mkdir(cliSchemaDirectory, { recursive: true });
for (const filename of SCHEMAS) {
  await copyFile(
    join(ROOT, 'schema', filename),
    join(cliSchemaDirectory, filename),
  );
}

console.log(
  `synchronised ${String(PACKAGES.length * LEGAL_FILES.length)} legal files and ` +
    `${String(SCHEMAS.length)} report schemas`,
);
