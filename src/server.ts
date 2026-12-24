import { app } from './app';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './utils/logger';

const server = app.listen(env.PORT, '0.0.0.0', () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      demoMode: env.DEMO_MODE,
      timezone: env.CLINIC_TIMEZONE,
    },
    `PulseCare server listening on http://0.0.0.0:${env.PORT}`
  );
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Graceful shutdown initiated');

  const forceTimer = setTimeout(() => {
    logger.error('Force exiting after shutdown timeout');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    try {
      await prisma.$disconnect();
      logger.info('Database disconnected cleanly');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error disconnecting database during shutdown');
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
