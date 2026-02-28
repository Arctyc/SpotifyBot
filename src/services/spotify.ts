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

// ─── Collaborator OAuth (ephemeral, identity only) ────────────────────────────
//
// This flow is entirely separate from the main user's flow above. It uses a
// distinct redirect URI, exchanges the code for a short-lived access token,
// hits /v1/me once to get the user's Spotify ID, and then discards the token.
// Nothing is persisted to the tokens table.

interface SpotifyMeResponse {
  id: string;
  display_name: string | null;
}

export interface CollabIdentity {
  spotifyUserId: string;
  spotifyDisplayName: string | null;
}

export function buildCollabAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.spotify.clientId,
    response_type: "code",
    redirect_uri: config.spotify.collabRedirectUri,
    state,
    scope: config.spotify.collabScopes.join(" "),
    // show_dialog ensures a returning collaborator on the same browser can
    // confirm which Spotify account they're linking rather than being
    // silently auto-approved.
    show_dialog: "true",
  });
  return `https://accounts.spotify.com/authorize?${params}`;
}

export async function exchangeCollabCode(
  code: string
): Promise<CollabIdentity> {
  // 1. Exchange the auth code for a temporary access token
  const tokenParams = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.spotify.collabRedirectUri,
  });

  const tokenRes = await axios.post<SpotifyTokenResponse>(
    "https://accounts.spotify.com/api/token",
    tokenParams,
    {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(
          `${config.spotify.clientId}:${config.spotify.clientSecret}`
        ).toString("base64")}`,
      },
    }
  );

  const accessToken = tokenRes.data.access_token;

  // 2. Fetch the user's identity
  const meRes = await axios.get<SpotifyMeResponse>(
    "https://api.spotify.com/v1/me",
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  // 3. Return identity — caller is responsible for persisting the mapping.
  //    Token is dropped here; we never store collaborator refresh tokens.
  return {
    spotifyUserId: meRes.data.id,
    spotifyDisplayName: meRes.data.display_name,
  };
}