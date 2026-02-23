import { getCurrentlyPlaying, isSpotifyAuthed, SpotifyTrack } from "./spotify";
import { getToken } from "../db/database";
import {
  getStreamInfo,
  isTwitchAuthed,
  sendMessage,
  disconnectTmi,
} from "./twitch";
import { getSetting } from "../db/database";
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

// ─── Message formatting ───────────────────────────────────────────────────────

function formatAnnouncement(track: SpotifyTrack): string {
  const artists = track.artists.join(", ");
  return `🎵 Now Playing: ${artists} - ${track.name}`;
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

    const message = formatAnnouncement(track);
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
} {
  return {
    running: state.running,
    isLive: state.isLive,
    lastTrack: state.lastTrackName,
    spotifyAuthed: isSpotifyAuthed(),
    botAuthed: !!getToken("twitch_bot"),
    channel: getSetting("twitch_channel") || config.twitch.channel,
  };
}