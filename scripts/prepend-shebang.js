#!/usr/bin/env node
// Prepends #!/usr/bin/env node to the compiled CLI entry point and makes it executable.

import { readFile, writeFile, chmod } from 'fs/promises';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(__dirname, '..', 'dist', 'cli', 'index.js');

const SHEBANG = '#!/usr/bin/env node\n';

const run = async () => {
  let content;
  try {
    content = await readFile(cliPath, 'utf8');
  } catch (error) {
    // dist/cli/index.js not built yet — skip silently (e.g. during test-only runs)
    if (error.code === 'ENOENT') return;
    throw error;
  }

  if (content.startsWith(SHEBANG)) return; // Already prepended

  await writeFile(cliPath, SHEBANG + content, 'utf8');
  await chmod(cliPath, 0o755);

  process.stdout.write(`Shebang prepended to ${cliPath}\n`);
};

run().catch(error => {
  process.stderr.write(`prepend-shebang failed: ${error.message}\n`);
  process.exitCode = 1;
});
