import { Router, Request, Response } from "express";
import { getPollerStatus } from "../../services/poller";
import { getSetting, setSetting } from "../../db/database";
import { getPlaylistName, isSpotifyAuthed } from "../../services/spotify";
import { config } from "../../config";
import path from "path";

export const dashboardRouter = Router();

dashboardRouter.get("/", (req: Request, res: Response) => {
  const session = req.session as any;
  const flash = session.flash ?? {};
  delete session.flash;

  const status = getPollerStatus();
  const settings = {
    twitchChannel: getSetting("twitch_channel") || config.twitch.channel,
    playlistId: getSetting("spotify_playlist_id") || "",
    playlistName: getSetting("spotify_playlist_name") || "",
  };

  res.render("index", { status, settings, flash });
});

dashboardRouter.post("/settings", async (req: Request, res: Response) => {
  const { twitch_channel, spotify_playlist_id } = req.body;

  // Save Twitch channel
  if (typeof twitch_channel === "string") {
    setSetting("twitch_channel", twitch_channel.trim().toLowerCase().replace(/^#/, ""));
  }

  // Save playlist ID and resolve its name
  const newPlaylistId = typeof spotify_playlist_id === "string"
    ? spotify_playlist_id.trim()
    : "";

  const oldPlaylistId = getSetting("spotify_playlist_id") || "";

  if (newPlaylistId !== oldPlaylistId) {
    setSetting("spotify_playlist_id", newPlaylistId);

    if (newPlaylistId && isSpotifyAuthed()) {
      try {
        const name = await getPlaylistName(newPlaylistId);
        setSetting("spotify_playlist_name", name || "");
        if (name) {
          (req.session as any).flash = {
            success: `Settings saved. Playlist: "${name}"`,
          };
        } else {
          (req.session as any).flash = {
            error: "Settings saved, but could not find that playlist. Check the ID.",
          };
        }
      } catch (err) {
        console.error("[Dashboard] Error resolving playlist name:", err);
        setSetting("spotify_playlist_name", "");
        (req.session as any).flash = {
          error: "Settings saved, but failed to look up playlist name.",
        };
      }
    } else if (!newPlaylistId) {
      setSetting("spotify_playlist_name", "");
      (req.session as any).flash = { success: "Settings saved." };
    } else {
      setSetting("spotify_playlist_name", "");
      (req.session as any).flash = {
        success: "Settings saved. Link Spotify to resolve the playlist name.",
      };
    }
  } else {
    (req.session as any).flash = { success: "Settings saved." };
  }

  if (twitch_channel?.trim()) {
    setSetting(
      "twitch_channel",
      twitch_channel.trim().toLowerCase().replace(/^#/, "")
    );
  }

  (req.session as any).flash = { success: "Settings saved!" };
  res.redirect("/");
});