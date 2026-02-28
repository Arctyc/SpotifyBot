import express, { Express } from "express";
import session from "express-session";
import path from "path";
import { authRouter } from "./routes/auth";
import { collabRouter } from "./routes/collab";
import { getSetting } from "../db/database";

// ─── Shared session middleware ────────────────────────────────────────────────
// Both apps need session support, but each gets its own instance so cookies
// don't leak across surfaces. (If you WANT shared sessions, reuse one instance.)
function buildSessionMiddleware() {
  const secret = getSetting("session_secret")!;
  return session({
    secret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax" },
  });
}

// ─── Admin / main user app (private port) ─────────────────────────────────────
export function createAdminApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(buildSessionMiddleware());

  // Main dashboard
  app.get("/", (_req, res) => {
    res.sendFile(path.join(__dirname, "views", "index.html"));
  });

  // Main user's OAuth flows (Spotify + Twitch)
  app.use("/auth", authRouter);

  // …any other admin-only routes you currently have (status, settings, etc.)

  return app;
}

// ─── Collab app (public port) ─────────────────────────────────────────────────
export function createCollabApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(buildSessionMiddleware());

  // Mount the collab router at root so the public URL is just
  // https://collab.example.com/ rather than /collab
  app.use("/", collabRouter);

  // Explicit 404 for anything else — no route leakage
  app.use((_req, res) => {
    res.status(404).send("Not found");
  });

  return app;
}