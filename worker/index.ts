import { hostname } from "node:os";
import { createDb } from "@/db/client";
import { handlers, schedules } from "@/server/jobs/handlers";
import { runWorker } from "@/server/jobs/runner";
import { logger } from "@/server/logger";

const url = process.env.DATABASE_URL;
if (!url) {
  logger.fatal("DATABASE_URL is not set");
  process.exit(1);
}

const { db, sql } = createDb(url, 4);
const controller = new AbortController();
const workerId = `${hostname()}:${process.pid}`;

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    logger.info({ sig }, "worker stopping");
    controller.abort();
  });
}

logger.info({ workerId, handlers: Object.keys(handlers) }, "worker started");
await runWorker({ db, handlers, schedules, workerId }, controller.signal);
await sql.end({ timeout: 5 });
logger.info("worker stopped");
