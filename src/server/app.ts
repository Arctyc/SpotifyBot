import express, { Express } from "express";
import session from "express-session";
import path from "path";
import crypto from "crypto";
import { config } from "../config";
import { getSetting, setSetting } from "../db/database";
import { authRouter } from "./routes/auth";
import { dashboardRouter } from "./routes/dashboard";
import { collabRouter } from "./routes/collab";
import ejs from "ejs";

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

function getOrCreateSessionSecret(): string {
  let secret = getSetting("session_secret");
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    setSetting("session_secret", secret);
    console.log("[Boot] Generated new session secret");
  }
  return secret;
}

// ─── Admin / main user app (private port) ─────────────────────────────────────
export function createAdminApp(): Express {
  const app = express();

  // View engine
  app.set("view engine", "html");
  app.engine("html", ejs.renderFile);
  app.set("views", path.join(__dirname, "views"));

  // Middleware
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(buildSessionMiddleware());

  // Main user's OAuth flows (Spotify + Twitch)
  app.use("/auth", authRouter);

  // Main user session
  app.use(
    session({
      secret: getOrCreateSessionSecret(),
      resave: false,
      saveUninitialized: false,
      cookie: {
        secure: config.baseUrl.startsWith("https"),
        httpOnly: true,
        maxAge: 1000 * 60 * 30, // 30 min session
      },
    })
  );

  // Routes
  app.use("/auth", authRouter);
  app.use("/", dashboardRouter);

  return app;
}

// ─── Collab app (public port) ─────────────────────────────────────────────────
export function createCollabApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(buildSessionMiddleware());

  // e.g. https://collab.example.com/
  app.use("/", collabRouter);

  // Explicit 404 for anything else — no route leakage
  app.use((_req, res) => {
    res.status(404).send("Not found");
  });

  return app;
}