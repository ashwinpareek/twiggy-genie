import './env.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { createApp } from './http/app.js';
import { migrate, one } from './db/index.js';
import { createUser } from './services/users.js';
import { startSimulator } from './services/simulator.js';

const port = Number(process.env.PORT ?? 8080);
await migrate();

// First boot on a fresh database: load the dataset.
const n = await one<{ n: number }>('SELECT count(*)::int AS n FROM restaurants');
if (!n?.n) {
  const here = dirname(fileURLToPath(import.meta.url));
  const ext = extname(fileURLToPath(import.meta.url));
  console.log('Empty database, seeding…');
  execFileSync(process.execPath, [...(ext === '.ts' ? ['--import', 'tsx'] : []), join(here, 'scripts', `seed${ext}`)], { stdio: 'inherit' });
}

// The shared test login listed in the README.
if (!(await one('SELECT 1 FROM users WHERE email=$1', ['demo@twiggy.test']))) {
  await createUser({ email: 'demo@twiggy.test', password: 'twiggy-demo-2026', name: 'Demo', diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 });
}

startSimulator();
createApp().listen(port, () => console.log(`Twiggy on :${port}  (MCP at /mcp)`));
