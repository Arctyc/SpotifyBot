import { Router, Request, Response } from "express";
import crypto from "crypto";
import * as spotifyService from "../../services/spotify";
import * as twitchService from "../../services/twitch";
import { clearToken } from "../../db/database";

export const authRouter = Router();

// ─── Spotify ──────────────────────────────────────────────────────────────────

authRouter.get("/spotify", (req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString("hex");
  (req.session as any).spotifyOauthState = state;
  res.redirect(spotifyService.buildAuthUrl(state));
});

authRouter.get(
  "/spotify/callback",
  async (req: Request, res: Response): Promise<void> => {
    const { code, state, error } = req.query;

    if (error) {
      (req.session as any).flash = { error: `Spotify auth error: ${error}` };
      res.redirect("/");
      return;
    }

    if (state !== (req.session as any).spotifyOauthState) {
      (req.session as any).flash = { error: "Invalid OAuth state (Spotify)" };
      res.redirect("/");
      return;
    }

    try {
      await spotifyService.exchangeCode(code as string);
      (req.session as any).flash = { success: "Spotify linked successfully!" };
    } catch (err) {
      console.error("[Auth] Spotify exchange error:", err);
      (req.session as any).flash = { error: "Failed to link Spotify. Check server logs." };
    }

    res.redirect("/");
  }
);

authRouter.get("/spotify/revoke", (req: Request, res: Response) => {
  clearToken("spotify");
  (req.session as any).flash = { success: "Spotify unlinked." };
  res.redirect("/");
});

// ─── Twitch Bot ───────────────────────────────────────────────────────────────

authRouter.get("/twitch/bot", (req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString("hex");
  (req.session as any).twitchBotOauthState = state;
  res.redirect(twitchService.buildBotAuthUrl(state));
});

authRouter.get(
  "/twitch/bot/callback",
  async (req: Request, res: Response): Promise<void> => {
    const { code, state, error } = req.query;

    if (error) {
      (req.session as any).flash = { error: `Twitch bot auth error: ${error}` };
      res.redirect("/");
      return;
    }

    if (state !== (req.session as any).twitchBotOauthState) {
      (req.session as any).flash = { error: "Invalid OAuth state (Twitch bot)" };
      res.redirect("/");
      return;
    }

    try {
      const login = await twitchService.exchangeBotCode(code as string);
      (req.session as any).flash = { success: `Bot account linked as @${login}!` };
    } catch (err) {
      console.error("[Auth] Twitch bot exchange error:", err);
      (req.session as any).flash = { error: "Failed to link bot account. Check server logs." };
    }

    res.redirect("/");
  }
);

authRouter.get("/twitch/bot/revoke", (req: Request, res: Response) => {
  clearToken("twitch_bot");
  (req.session as any).flash = { success: "Bot account unlinked." };
  res.redirect("/");
});