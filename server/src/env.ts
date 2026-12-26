// Load the .env at the repo root (or in server/) for local runs. Real environment
// variables win, so nothing here changes a deployment. Import this before anything
// that reads process.env.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const server = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const file of [join(server, '..', '.env'), join(server, '.env')]) if (existsSync(file)) process.loadEnvFile(file);
