import { loadConfig } from '@webhook-lab/core';

const config = loadConfig();
console.info(JSON.stringify({ msg: 'worker started', level: config.LOG_LEVEL }));

// Phase C replaces this with the BullMQ consumer; keeps the process alive until signalled.
const timer = setInterval(() => undefined, 1 << 30);
const shutdown = (): void => {
  clearInterval(timer);
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
