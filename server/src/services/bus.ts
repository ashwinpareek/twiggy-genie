import { EventEmitter } from 'node:events';

// In-process pub/sub for live updates (cart, guards, order status) to SSE clients.
// One server instance is enough here; with more, this becomes Postgres LISTEN/NOTIFY.
export const bus = new EventEmitter();
bus.setMaxListeners(1000);
