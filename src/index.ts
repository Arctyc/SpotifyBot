import { createApp } from "./server/app";
import { startPoller, stopPoller } from "./services/poller";
import { getDb, getSetting, setSetting } from "./db/database";
import { config } from "./config";
import crypto from "crypto";

function ensureSessionSecret(): string {
  let secret = getSetting("session_secret");
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    setSetting("session_secret", secret);
    console.log("[Boot] Generated new session secret");
  }
  return secret;
}

async function main(): Promise<void> {
  // Ensure DB is initialised on startup
  getDb();
  console.log("[Boot] Database ready");

  // Start web server
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`[Boot] Web server listening on port ${config.port}`);
    console.log(`[Boot] Dashboard: ${config.baseUrl}`);
  });

  // Start the polling orchestrator
  startPoller();
  console.log("[Boot] Poller started");

  // ─── Graceful shutdown ─────────────────────────────────────────────────────
  const shutdown = async (signal: string): Promise<void> => {
    console.log(`\n[Shutdown] Received ${signal}`);
    stopPoller();
    server.close(() => {
      console.log("[Shutdown] HTTP server closed");
      process.exit(0);
    });
    // Force-exit after 5s if something hangs
    setTimeout(() => process.exit(1), 5000);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("uncaughtException", (err) => {
    console.error("[Fatal] Uncaught exception:", err);
    shutdown("uncaughtException");
  });
}

main().catch((err) => {
  console.error("[Fatal] Startup error:", err);
  process.exit(1);
});