import axios from "axios";
import tmi from "tmi.js";
import { config } from "../config";
import { saveToken, getToken } from "../db/database";

export interface TwitchStreamInfo {
  isLive: boolean;
  title?: string;
}

interface TwitchTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string[];
  token_type: string;
}

interface TwitchUserResponse {
  data: Array<{
    id: string;
    login: string;
    display_name: string;
  }>;
}

interface TwitchStreamResponse {
  data: Array<{
    id: string;
    user_login: string;
    title: string;
    type: string;
  }>;
}

// ─── Bot OAuth ────────────────────────────────────────────────────────────────

export function buildBotAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.twitch.clientId,
    redirect_uri: config.twitch.botRedirectUri,
    response_type: "code",
    scope: "chat:read chat:edit",
    state,
    force_verify: "true",
  });
  return `https://id.twitch.tv/oauth2/authorize?${params}`;
}

export async function exchangeBotCode(code: string): Promise<string> {
  const params = new URLSearchParams({
    client_id: config.twitch.clientId,
    client_secret: config.twitch.clientSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: config.twitch.botRedirectUri,
  });

  const { data } = await axios.post<TwitchTokenResponse>(
    "https://id.twitch.tv/oauth2/token",
    params
  );

  saveToken("twitch_bot", {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope.join(" "),
    token_type: data.token_type,
  });

  return fetchLoginName(data.access_token);
}

// ─── Bot token refresh ────────────────────────────────────────────────────────

async function refreshBotToken(): Promise<string> {
  const stored = getToken("twitch_bot");
  if (!stored?.refresh_token) {
    throw new Error("No Twitch bot refresh token available");
  }

  const params = new URLSearchParams({
    client_id: config.twitch.clientId,
    client_secret: config.twitch.clientSecret,
    grant_type: "refresh_token",
    refresh_token: stored.refresh_token,
  });

  const { data } = await axios.post<TwitchTokenResponse>(
    "https://id.twitch.tv/oauth2/token",
    params
  );

  saveToken("twitch_bot", {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? stored.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope.join(" "),
    token_type: data.token_type,
  });

  return data.access_token;
}

async function getValidBotToken(): Promise<string> {
  const stored = getToken("twitch_bot");
  if (!stored) throw new Error("Bot Twitch account not linked");

  if (Date.now() >= stored.expires_at - 60_000) {
    return refreshBotToken();
  }
  return stored.access_token;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function fetchLoginName(accessToken: string): Promise<string> {
  const { data } = await axios.get<TwitchUserResponse>(
    "https://api.twitch.tv/helix/users",
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Client-Id": config.twitch.clientId,
      },
    }
  );
  return data.data[0]?.login ?? "";
}

// ─── Stream status ────────────────────────────────────────────────────────────

export async function getStreamInfo(
  channel: string
): Promise<TwitchStreamInfo> {
  try {
    const token = await getValidBotToken();
    const { data } = await axios.get<TwitchStreamResponse>(
      `https://api.twitch.tv/helix/streams?user_login=${channel}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Client-Id": config.twitch.clientId,
        },
      }
    );

    const stream = data.data[0];
    if (!stream || stream.type !== "live") return { isLive: true }; // HACK: Switch to false in production
    return { isLive: true, title: stream.title };

  } catch (err) {
    console.error("[Twitch] Failed to check stream status:", err);
    return { isLive: false };
  }
}

// ─── TMI client ───────────────────────────────────────────────────────────────

let _client: tmi.Client | null = null;
let _connected = false;

export async function getTmiClient(): Promise<tmi.Client> {
  if (_client && _connected) return _client;

  const botToken = getToken("twitch_bot");
  if (!botToken) throw new Error("Bot Twitch account not linked — go to the dashboard and link it.");

  if (_client) {
    try { await _client.disconnect(); } catch { }
  }

  const botUsername = await fetchLoginName(botToken.access_token);

  _client = new tmi.Client({
    options: { debug: false },
    identity: {
      username: botUsername,
      password: `oauth:${botToken.access_token}`,
    },
    channels: [],
  });

  _client.on("disconnected", (reason) => {
    console.warn("[TMI] Disconnected:", reason);
    _connected = false;
  });

  await _client.connect();
  _connected = true;
  console.log("[TMI] Connected as", botUsername);
  return _client;
}

export async function sendMessage(
  channel: string,
  message: string
): Promise<void> {
  const client = await getTmiClient();

  const joinedChannels = client.getChannels();
  const normalised = `#${channel.toLowerCase().replace(/^#/, "")}`;
  if (!joinedChannels.includes(normalised)) {
    await client.join(channel);
  }

  await client.say(channel, message);
}

export function isTwitchAuthed(): boolean {
  return !!getToken("twitch_bot");
}

export async function disconnectTmi(): Promise<void> {
  if (_client && _connected) {
    await _client.disconnect();
    _connected = false;
    _client = null;
  }
}