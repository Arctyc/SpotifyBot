import axios from "axios";
import { config } from "../config";
import { saveToken, getToken } from "../db/database";

export interface SpotifyTrack {
  id: string;
  name: string;
  artists: string[];
  album: string;
  durationMs: number;
  progressMs: number;
  isPlaying: boolean;
  trackUrl: string;
}

interface SpotifyTokenResponse {
  access_token: string;
  token_type: string;
  scope: string;
  expires_in: number;
  refresh_token?: string;
}

interface SpotifyCurrentlyPlayingResponse {
  is_playing: boolean;
  progress_ms: number;
  item?: {
    id: string;
    name: string;
    duration_ms: number;
    artists: Array<{ name: string }>;
    album: { name: string };
    external_urls: { spotify: string };
  };
  currently_playing_type: string;
}

// ─── OAuth ────────────────────────────────────────────────────────────────────

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.spotify.clientId,
    response_type: "code",
    redirect_uri: config.spotify.redirectUri,
    state,
    scope: config.spotify.scopes.join(" "),
  });
  return `https://accounts.spotify.com/authorize?${params}`;
}

export async function exchangeCode(code: string): Promise<void> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.spotify.redirectUri,
  });

  const { data } = await axios.post<SpotifyTokenResponse>(
    "https://accounts.spotify.com/api/token",
    params,
    {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(
          `${config.spotify.clientId}:${config.spotify.clientSecret}`
        ).toString("base64")}`,
      },
    }
  );

  saveToken("spotify", {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? null,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope,
    token_type: data.token_type,
  });
}

// ─── Token refresh ────────────────────────────────────────────────────────────

export async function refreshAccessToken(): Promise<string> {
  const stored = getToken("spotify");
  if (!stored?.refresh_token) {
    throw new Error("No Spotify refresh token available");
  }

  const params = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: stored.refresh_token,
  });

  const { data } = await axios.post<SpotifyTokenResponse>(
    "https://accounts.spotify.com/api/token",
    params,
    {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(
          `${config.spotify.clientId}:${config.spotify.clientSecret}`
        ).toString("base64")}`,
      },
    }
  );

  saveToken("spotify", {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? stored.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope ?? stored.scope,
    token_type: data.token_type,
  });

  return data.access_token;
}

async function getValidAccessToken(): Promise<string> {
  const stored = getToken("spotify");
  if (!stored) throw new Error("Spotify not authenticated");

  if (Date.now() >= stored.expires_at - 60_000) {
    return refreshAccessToken();
  }
  return stored.access_token;
}

// ─── API calls ────────────────────────────────────────────────────────────────

export async function getCurrentlyPlaying(): Promise<SpotifyTrack | null> {
  let token = await getValidAccessToken();

  let response = await axios.get<SpotifyCurrentlyPlayingResponse>(
    "https://api.spotify.com/v1/me/player/currently-playing",
    {
      headers: { Authorization: `Bearer ${token}` },
      validateStatus: (s) => s === 200 || s === 204 || s === 401,
    }
  );

  // Token rejected — force refresh and retry once
  if (response.status === 401) {
    token = await refreshAccessToken();
    response = await axios.get<SpotifyCurrentlyPlayingResponse>(
      "https://api.spotify.com/v1/me/player/currently-playing",
      {
        headers: { Authorization: `Bearer ${token}` },
        validateStatus: (s) => s === 200 || s === 204,
      }
    );
  }

  if (response.status === 204 || !response.data?.item) return null;
  if (response.data.currently_playing_type !== "track") return null;

  return {
    id: response.data.item.id,
    name: response.data.item.name,
    artists: response.data.item.artists.map((a) => a.name),
    album: response.data.item.album.name,
    durationMs: response.data.item.duration_ms,
    progressMs: response.data.progress_ms,
    isPlaying: response.data.is_playing,
    trackUrl: response.data.item.external_urls.spotify,
  };
}

export function isSpotifyAuthed(): boolean {
  return !!getToken("spotify");
}