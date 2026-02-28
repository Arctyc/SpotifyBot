import { getCurrentlyPlaying, isSpotifyAuthed, SpotifyTrack, getPlaylistTrackAddedBy } from "./spotify";
import { getToken, getCollaborator, getSetting, seedUnlinkedCollaborator } from "../db/database";
import { getStreamInfo, isTwitchAuthed, sendMessage, disconnectTmi } from "./twitch";
import { config } from "../config";

interface PollerState {
  lastTrackId: string | null;
  lastTrackName: string | null;
  isLive: boolean;
  pollTimer: NodeJS.Timeout | null;
  streamCheckTimer: NodeJS.Timeout | null;
  running: boolean;
}

const state: PollerState = {
  lastTrackId: null,
  lastTrackName: null,
  isLive: false,
  pollTimer: null,
  streamCheckTimer: null,
  running: false,
};

// ─── "Added by" lookup ────────────────────────────────────────────────────────

async function resolveAddedBy(trackId: string): Promise<string | null> {
  const playlistId = getSetting("spotify_playlist_id");
  if (!playlistId) return null;

  try {
    const spotifyUserId = await getPlaylistTrackAddedBy(playlistId, trackId);
    if (!spotifyUserId) return null;

    const collab = getCollaborator(spotifyUserId);

    if (!collab) {
      // First time we've seen this user — seed a placeholder so they show up
      // in the DB and can be claimed via the collab page.
      seedUnlinkedCollaborator(spotifyUserId);
      console.log(`[Poller] Seeded unlinked collaborator: ${spotifyUserId}`);
      return null;
    }

    // Only announce if the user has actually set a display name
    if (!collab.linked) return null;

    return collab.display_name;
  } catch (err: any) {
    // Surface Spotify's actual error message, not just the axios wrapper
    if (err.response?.data) {
      console.error(
        "[Poller] Spotify API error resolving added_by:",
        JSON.stringify(err.response.data, null, 2)
      );
    } else {
      console.error("[Poller] Error resolving added_by:", err.message);
    }
    return null;
  }
}

// ─── Message formatting ───────────────────────────────────────────────────────

function formatAnnouncement(track: SpotifyTrack, addedBy: string | null): string {
  const artists = track.artists.join(", ");
  let message = `🎵 Now Playing: ${artists} - ${track.name}`;
  if (addedBy) {
    message += ` - Added by ${addedBy}`;
  }
  return message;
}

// ─── Core polling ─────────────────────────────────────────────────────────────

async function pollSpotify(): Promise<void> {
  if (!isSpotifyAuthed() || !isTwitchAuthed()) return;

  const channel = getSetting("twitch_channel") || config.twitch.channel;
  if (!channel) return;

  try {
    const track = await getCurrentlyPlaying();

    if (!track || !track.isPlaying) {
      state.lastTrackId = null;
      return;
    }

    if (track.id === state.lastTrackId) return;

    console.log(`[Poller] New track detected: "${track.name}" by ${track.artists.join(", ")}`);
    state.lastTrackId = track.id;
    state.lastTrackName = track.name;

    // Look up who added this track to the playlist
    const addedBy = await resolveAddedBy(track.id);
    if (addedBy) {
      console.log(`[Poller] Track added by: ${addedBy}`);
    }

    const message = formatAnnouncement(track, addedBy);
    await sendMessage(channel, message);
    console.log(`[Poller] Announced to #${channel}: ${message}`);
  } catch (err) {
    console.error("[Poller] Error during Spotify poll:", err);
  }
}

async function checkStreamStatus(): Promise<void> {
  if (!isTwitchAuthed()) return;

  const channel = getSetting("twitch_channel") || config.twitch.channel;
  if (!channel) return;

  try {
    const info = await getStreamInfo(channel);
    const wasLive = state.isLive;
    state.isLive = info.isLive;

    if (!wasLive && info.isLive) {
      console.log(`[Poller] #${channel} went live! Starting Spotify polling.`);
      startSpotifyPoll();
    } else if (wasLive && !info.isLive) {
      console.log(`[Poller] #${channel} went offline. Pausing Spotify polling.`);
      stopSpotifyPoll();
      state.lastTrackId = null;
    }
  } catch (err) {
    console.error("[Poller] Error checking stream status:", err);
  }
}

// ─── Poll lifecycle ───────────────────────────────────────────────────────────

function startSpotifyPoll(): void {
  if (state.pollTimer) return;
  pollSpotify();
  state.pollTimer = setInterval(pollSpotify, config.pollIntervalMs);
}

function stopSpotifyPoll(): void {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

export function startPoller(): void {
  if (state.running) return;
  state.running = true;
  console.log("[Poller] Starting stream status checker...");

  checkStreamStatus();

  state.streamCheckTimer = setInterval(
    checkStreamStatus,
    config.streamCheckIntervalMs
  );
}

export function stopPoller(): void {
  state.running = false;
  stopSpotifyPoll();

  if (state.streamCheckTimer) {
    clearInterval(state.streamCheckTimer);
    state.streamCheckTimer = null;
  }

  disconnectTmi().catch(console.error);
  console.log("[Poller] Stopped.");
}

export function getPollerStatus(): {
  running: boolean;
  isLive: boolean;
  lastTrack: string | null;
  spotifyAuthed: boolean;
  botAuthed: boolean;
  channel: string;
  playlistId: string;
  playlistName: string;
} {
  return {
    running: state.running,
    isLive: state.isLive,
    lastTrack: state.lastTrackName,
    spotifyAuthed: isSpotifyAuthed(),
    botAuthed: !!getToken("twitch_bot"),
    channel: getSetting("twitch_channel") || config.twitch.channel,
    playlistId: getSetting("spotify_playlist_id") || "",
    playlistName: getSetting("spotify_playlist_name") || "",
  };
}