import dotenv from "dotenv";
import path from "path";

dotenv.config();

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

export const config = {
  port: parseInt(process.env.PORT ?? "5076", 10),
  collabPort: parseInt(process.env.COLLAB_PORT ?? "50777", 10),
  baseUrl: requireEnv("BASE_URL"),

  spotify: {
    clientId: requireEnv("SPOTIFY_CLIENT_ID"),
    clientSecret: requireEnv("SPOTIFY_CLIENT_SECRET"),
    redirectUri: requireEnv("SPOTIFY_REDIRECT_URI"),
    // Separate redirect URI so the collab flow never collides with the
    // main user's callback.
    collabRedirectUri: requireEnv("SPOTIFY_COLLAB_REDIRECT_URI"),
    scopes: [
      "user-read-currently-playing",
      "user-read-playback-state",
    ],
    // Collab users only need identity — we just want their user id.
    collabScopes: [], // Does this need user-read-private?
  },

  twitch: {
    clientId: requireEnv("TWITCH_CLIENT_ID"),
    clientSecret: requireEnv("TWITCH_CLIENT_SECRET"),
    botRedirectUri: requireEnv("TWITCH_BOT_REDIRECT_URI"),
    channel: process.env.TWITCH_CHANNEL ?? "",
  },

  pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS ?? "10000", 10),
  streamCheckIntervalMs: parseInt(
    process.env.STREAM_CHECK_INTERVAL_MS ?? "60000",
    10
  ),

  dbPath: path.resolve(process.env.DB_PATH ?? "./data/spotifybot.db"),
} as const;