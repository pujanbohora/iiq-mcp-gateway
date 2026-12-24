import type { Express } from 'express';
import type { Logger } from './logger.js';

/** Starts an app and stops it cleanly on Ctrl+C or a stop signal. */
export function listen(app: Express, host: string, port: number, log: Logger, name: string, cleanup: () => Promise<unknown> = async () => {}) {
  const server = app.listen(port, host, (error?: Error) => {
    if (error) {
      log.error(`${name} could not start`, { detail: error.message });
      process.exit(1);
    }
    log.info(`${name} ready`, { url: `http://${host}:${port}` });
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      server.close();
      void cleanup().finally(() => process.exit(0));
    });
  }
}
