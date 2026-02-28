import { createAdminApp, createCollabApp } from "./server/app";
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
  getDb();
  ensureSessionSecret();
  console.log("[Boot] Database ready");

  // ─── Admin server (private) ────────────────────────────────────────────────
  // Binding to 127.0.0.1 means it's ONLY reachable from the local machine.
  // Use a reverse proxy with IP whitelisting, or an SSH tunnel, to access it.
  const adminApp = createAdminApp();
  const adminServer = adminApp.listen(config.port, "127.0.0.1", () => {
    console.log(`[Boot] Admin dashboard on ${config.baseUrl}:${config.port}`);
  });

  // ─── Collab server (public) ────────────────────────────────────────────────
  // Bind to 0.0.0.0 (or leave host unspecified) so your reverse proxy /
  // tunnel can reach it and expose it publicly.
  const collabApp = createCollabApp();
  const collabServer = collabApp.listen(config.collabPort, () => {
    console.log(`[Boot] Collab dashboard on ${config.baseUrl}:${config.collabPort}`);
  });

  startPoller();
  console.log("[Boot] Poller started");

  // ─── Graceful shutdown ─────────────────────────────────────────────────────
  const shutdown = async (signal: string): Promise<void> => {
    console.log(`\n[Shutdown] Received ${signal}`);
    stopPoller();
    adminServer.close(() => console.log("[Shutdown] Admin server closed"));
    collabServer.close(() => {
      console.log("[Shutdown] Collab server closed");
      process.exit(0);
    });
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