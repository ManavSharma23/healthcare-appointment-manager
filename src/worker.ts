import { prisma } from './db/prisma';
import { logger } from './utils/logger';
import { runWorkerTick } from './services/workerService';

async function main() {
  const once = process.argv.includes('--once');
  const intervalMs = Number(process.env.WORKER_INTERVAL_MS || 60_000);

  logger.info({ once, intervalMs }, 'PulseCare background worker started');

  const run = async () => {
    try {
      const result = await runWorkerTick();
      logger.info(result, 'Worker tick complete');
    } catch (err) {
      logger.error({ err }, 'Worker tick failed');
    }
  };

  await run();
  if (once) {
    await prisma.$disconnect();
    return;
  }

  const timer = setInterval(run, intervalMs);
  const stop = async () => {
    clearInterval(timer);
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main();
