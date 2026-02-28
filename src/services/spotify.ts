import axios, {AxiosResponse} from "axios";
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

interface SpotifyPlaylistTrackItem {
  added_by: {
    id: string;
    type: string;
    uri: string;
  };
  item: {
    id: string;
    name: string;
  } | null;
}

interface SpotifyPlaylistTracksResponse {
  items: SpotifyPlaylistTrackItem[];
  next: string | null;
  total: number;
}

interface SpotifyPlaylistResponse {
  id: string;
  name: string;
  description: string | null;
  owner: { id: string; display_name: string | null };
  tracks: { total: number };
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

// ─── Playlist API calls ──────────────────────────────────────────────────────

/**
 * Look up who added a specific track to a playlist.
 * Returns the Spotify user ID of the person who added it, or null if not found.
 *
 * The Spotify API returns paginated results, so we walk through pages until
 * we find the track or run out of items.
 */
export async function getPlaylistTrackAddedBy(
  playlistId: string,
  trackId: string
): Promise<string | null> {
  let token = await getValidAccessToken();
  let url: string | null =
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;

  while (url) {
    let response: AxiosResponse<SpotifyPlaylistTracksResponse> = await axios.get<SpotifyPlaylistTracksResponse>(url, {
      headers: { Authorization: `Bearer ${token}` },
      validateStatus: (s) => s === 200 || s === 401,
    });

    if (response.status === 401) {
      token = await refreshAccessToken();
      response = await axios.get<SpotifyPlaylistTracksResponse>(url, {
        headers: { Authorization: `Bearer ${token}` },
        validateStatus: (s) => s === 200,
      });
    }

    for (const playlistItem of response.data.items) {
      if (playlistItem.item?.id === trackId) {
        return playlistItem.added_by?.id ?? null;
      }
    }

    url = response.data.next;
  }

  console.log("[Spotify Added By:] Returning None...");
  return null;
}

/**
 * Fetch the playlist name for display in the dashboard.
 * Returns null if the playlist can't be found or accessed.
 */
export async function getPlaylistName(
  playlistId: string
): Promise<string | null> {
  let token = await getValidAccessToken();
  const fields = "id,name";
  const url = `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}?fields=${encodeURIComponent(fields)}`;

  try {
    let response = await axios.get<SpotifyPlaylistResponse>(url, {
      headers: { Authorization: `Bearer ${token}` },
      validateStatus: (s) => s === 200 || s === 401 || s === 404,
    });

    if (response.status === 401) {
      token = await refreshAccessToken();
      response = await axios.get<SpotifyPlaylistResponse>(url, {
        headers: { Authorization: `Bearer ${token}` },
        validateStatus: (s) => s === 200 || s === 404,
      });
    }

    if (response.status === 200) {
      return response.data.name;
    }
  } catch (err) {
    console.error("[Spotify] Error fetching playlist name:", err);
  }

  return null;
}

// ─── Collaborator OAuth (ephemeral, identity only) ────────────────────────────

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
    show_dialog: "true",
  });
  return `https://accounts.spotify.com/authorize?${params}`;
}

export async function exchangeCollabCode(
  code: string
): Promise<CollabIdentity> {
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

  const meRes = await axios.get<SpotifyMeResponse>(
    "https://api.spotify.com/v1/me",
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  return {
    spotifyUserId: meRes.data.id,
    spotifyDisplayName: meRes.data.display_name,
  };
}