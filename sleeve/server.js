const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8888;
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const REDIRECT_URI =
  process.env.SPOTIFY_REDIRECT_URI || `http://127.0.0.1:${PORT}/callback`;
const SCOPES = "user-read-currently-playing user-read-playback-state";
const TOKEN_FILE = path.join(__dirname, ".token.json");

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error(
    "Missing SPOTIFY_CLIENT_ID or SPOTIFY_CLIENT_SECRET. See sleeve/README setup."
  );
  process.exit(1);
}

let tokenState = loadToken();
let cache = { fetchedAt: 0, payload: null };
const CACHE_MS = 5000;

function loadToken() {
  try {
    return JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
  } catch {
    return null;
  }
}

function saveToken(t) {
  tokenState = t;
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(t, null, 2));
}

async function exchangeCode(code) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
  });
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization:
        "Basic " +
        Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
    },
    body,
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const data = await res.json();
  saveToken({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000 - 30_000,
  });
}

async function refreshAccessToken() {
  if (!tokenState?.refresh_token) throw new Error("not authenticated");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: tokenState.refresh_token,
  });
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization:
        "Basic " +
        Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
    },
    body,
  });
  if (!res.ok) throw new Error(`refresh failed: ${res.status}`);
  const data = await res.json();
  saveToken({
    access_token: data.access_token,
    refresh_token: data.refresh_token || tokenState.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000 - 30_000,
  });
}

async function getAccessToken() {
  if (!tokenState) throw new Error("not authenticated");
  if (Date.now() >= (tokenState.expires_at || 0)) await refreshAccessToken();
  return tokenState.access_token;
}

async function fetchNowPlaying() {
  if (cache.payload && Date.now() - cache.fetchedAt < CACHE_MS) {
    return cache.payload;
  }
  const token = await getAccessToken();
  const res = await fetch(
    "https://api.spotify.com/v1/me/player/currently-playing",
    { headers: { Authorization: `Bearer ${token}` } }
  );
  let payload;
  if (res.status === 204 || res.status === 202) {
    payload = { isPlaying: false };
  } else if (!res.ok) {
    throw new Error(`spotify api: ${res.status}`);
  } else {
    const data = await res.json();
    const item = data.item;
    if (!item) {
      payload = { isPlaying: false };
    } else {
      payload = {
        isPlaying: data.is_playing,
        title: item.name,
        artist: (item.artists || []).map((a) => a.name).join(", "),
        album: item.album?.name,
        artwork:
          item.album?.images?.[0]?.url || item.album?.images?.[1]?.url || null,
        progressMs: data.progress_ms,
        durationMs: item.duration_ms,
      };
    }
  }
  cache = { fetchedAt: Date.now(), payload };
  return payload;
}

const app = express();

app.get("/login", (req, res) => {
  const state = crypto.randomBytes(8).toString("hex");
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: SCOPES,
    redirect_uri: REDIRECT_URI,
    state,
  });
  res.redirect(`https://accounts.spotify.com/authorize?${params}`);
});

app.get("/callback", async (req, res) => {
  const { code, error } = req.query;
  if (error) return res.status(400).send(`Spotify error: ${error}`);
  if (!code) return res.status(400).send("Missing code");
  try {
    await exchangeCode(code);
    res.send(
      "<h1>Connected.</h1><p>Token saved. You can close this tab and open <a href='/'>/</a>.</p>"
    );
  } catch (e) {
    res.status(500).send(`Auth failed: ${e.message}`);
  }
});

app.get("/now-playing.json", async (req, res) => {
  try {
    const data = await fetchNowPlaying();
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/", (req, res) => {
  if (!tokenState) {
    return res.send(
      `<html><body style="font-family:sans-serif;padding:2rem">
       <h1>Sleeve (e-ink)</h1>
       <p>Not connected. <a href="/login">Connect Spotify</a>.</p>
       </body></html>`
    );
  }
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use("/static", express.static(path.join(__dirname, "public")));

app.listen(PORT, () => {
  console.log(`Sleeve e-ink running on http://127.0.0.1:${PORT}`);
  if (!tokenState) {
    console.log(`Open http://127.0.0.1:${PORT}/login to connect Spotify.`);
  }
});
