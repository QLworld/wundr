import { loadEnv } from "../lib/env.js";
import { logger } from "../lib/logger.js";
import { startPurchaseFinalizerWorker } from "./purchaseFinalizer.js";

loadEnv();
startPurchaseFinalizerWorker();
logger.info("purchase finalizer worker started");
