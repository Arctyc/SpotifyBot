import { Router, Request, Response } from "express";
import { getPollerStatus } from "../../services/poller";
import { getSetting, setSetting } from "../../db/database";
import { config } from "../../config";

export const dashboardRouter = Router();

dashboardRouter.get("/", (req: Request, res: Response) => {
  const session = req.session as any;
  const flash = session.flash ?? {};
  delete session.flash;

  const status = getPollerStatus();
  const settings = {
    twitchChannel: getSetting("twitch_channel") || config.twitch.channel,
  };

  res.render("index", { status, settings, flash });
});

dashboardRouter.post("/settings", (req: Request, res: Response) => {
  const { twitch_channel } = req.body as Record<string, string>;

  if (twitch_channel?.trim()) {
    setSetting(
      "twitch_channel",
      twitch_channel.trim().toLowerCase().replace(/^#/, "")
    );
  }

  (req.session as any).flash = { success: "Settings saved!" };
  res.redirect("/");
});