import express from "express";
import session from "express-session";
import path from "path";
import crypto from "crypto";
import { config } from "../config";
import { getSetting, setSetting } from "../db/database";
import { authRouter } from "./routes/auth";
import { dashboardRouter } from "./routes/dashboard";
import { collabRouter } from "./routes/collab";
import ejs from "ejs";

function getOrCreateSessionSecret(): string {
  let secret = getSetting("session_secret");
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    setSetting("session_secret", secret);
    console.log("[Boot] Generated new session secret");
  }
  return secret;
}

export function createApp(): express.Application {
  const app = express();

  // Body parsing
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  // Sessions (stored in memory — fine for a single-user bot)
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

  // View engine
  app.set("view engine", "html");
  app.engine("html", ejs.renderFile);
  app.set("views", path.join(__dirname, "views"));

  // Routes
  app.use("/auth", authRouter);
  app.use("/", dashboardRouter);
  app.use("/collab", collabRouter);

  return app;
}