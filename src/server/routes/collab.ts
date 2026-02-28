import { Router, Request, Response } from "express";
import crypto from "crypto";
import path from "path";
import * as spotifyService from "../../services/spotify";
import {
  saveCollaborator,
  getCollaborator,
  deleteCollaborator,
} from "../../db/database";

export const collabRouter = Router();

// ─── Session keys ─────────────────────────────────────────────────────────────
// Stored only in the user's session cookie — never in the DB.
const SESSION_KEYS = {
  oauthState: "collabOauthState",
  spotifyUserId: "collabSpotifyUserId",
  spotifyDisplayName: "collabSpotifyDisplayName", // informational only
} as const;

// ─── Views / Status ───────────────────────────────────────────────────────────

// Serve the collaborator dashboard HTML
collabRouter.get("/", (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, "..", "views", "collab.html"));
});

// JSON status for the frontend to poll on load
collabRouter.get("/status", (req: Request, res: Response) => {
  const sess = req.session as any;

  const flash = sess.collabFlash;
  delete sess.collabFlash;

  const spotifyUserId: string | undefined = sess[SESSION_KEYS.spotifyUserId];
  const existing = spotifyUserId ? getCollaborator(spotifyUserId) : undefined;

  res.json({
    linked: !!spotifyUserId,
    spotifyDisplayName: sess[SESSION_KEYS.spotifyDisplayName] ?? null,
    currentDisplayName: existing?.display_name ?? null,
    flash: flash ?? null,
  });
});

// ─── OAuth flow ───────────────────────────────────────────────────────────────

// Step 1: kick off Spotify auth
collabRouter.get("/auth/spotify", (req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString("hex");
  (req.session as any)[SESSION_KEYS.oauthState] = state;
  res.redirect(spotifyService.buildCollabAuthUrl(state));
});

// Step 2: Spotify redirects here; verify state, fetch identity, stash in session
collabRouter.get(
  "/auth/spotify/callback",
  async (req: Request, res: Response): Promise<void> => {
    const { code, state, error } = req.query;
    const sess = req.session as any;

    const expectedState = sess[SESSION_KEYS.oauthState];
    delete sess[SESSION_KEYS.oauthState];

    if (error) {
      sess.collabFlash = { error: `Spotify auth error: ${error}` };
      res.redirect("/collab");
      return;
    }

    if (!state || state !== expectedState) {
      sess.collabFlash = { error: "Invalid OAuth state. Please try again." };
      res.redirect("/collab");
      return;
    }

    try {
      const identity = await spotifyService.exchangeCollabCode(code as string);

      // Identity lives only in the session — each collaborator's browser
      // holds its own session, so concurrent users never collide.
      sess[SESSION_KEYS.spotifyUserId] = identity.spotifyUserId;
      sess[SESSION_KEYS.spotifyDisplayName] = identity.spotifyDisplayName;

      sess.collabFlash = {
        success: "Spotify verified! Now choose your display name.",
      };
    } catch (err) {
      console.error("[Collab] Spotify exchange error:", err);
      sess.collabFlash = {
        error: "Failed to verify your Spotify account. Please try again.",
      };
    }

    res.redirect("/collab");
  }
);

// ─── Display name submission ──────────────────────────────────────────────────

collabRouter.post("/display-name", (req: Request, res: Response) => {
  const sess = req.session as any;
  const spotifyUserId: string | undefined = sess[SESSION_KEYS.spotifyUserId];

  if (!spotifyUserId) {
    res.status(401).json({ error: "Not linked. Please authenticate with Spotify first." });
    return;
  }

  const raw = req.body?.displayName;
  if (typeof raw !== "string") {
    res.status(400).json({ error: "displayName is required." });
    return;
  }

  const displayName = raw.trim();

  if (displayName.length < 1 || displayName.length > 32) {
    res.status(400).json({ error: "Display name must be 1–32 characters." });
    return;
  }

  // Basic sanity filter — tweak as needed
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(displayName)) {
    res.status(400).json({
      error: "Display name may only contain letters, numbers, spaces, and _ . -",
    });
    return;
  }

  saveCollaborator(spotifyUserId, displayName);

  res.json({
    success: true,
    displayName,
  });
});

// ─── Unlink (clears session + optionally DB row) ──────────────────────────────

collabRouter.post("/unlink", (req: Request, res: Response) => {
  const sess = req.session as any;
  const spotifyUserId: string | undefined = sess[SESSION_KEYS.spotifyUserId];

  if (spotifyUserId && req.body?.deleteMapping === true) {
    deleteCollaborator(spotifyUserId);
  }

  delete sess[SESSION_KEYS.spotifyUserId];
  delete sess[SESSION_KEYS.spotifyDisplayName];

  res.json({ success: true });
});