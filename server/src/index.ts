import { createApp } from './http/app.js';
import { migrate } from './db/index.js';
import { startSimulator } from './services/simulator.js';

const port = Number(process.env.PORT ?? 8080);
await migrate();
startSimulator();
createApp().listen(port, () => console.log(`Twiggy on :${port}  (MCP at /mcp)`));
